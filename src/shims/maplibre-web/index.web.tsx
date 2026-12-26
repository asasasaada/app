// 最初に環境ポリフィルを適用する (非 HTTPS での crypto.randomUUID 欠落など)。
// ES モジュールの import は記述順に評価されるため、maplibre-gl より先に動く。
import './polyfills';
import {
  GeoJSONSource as MapLibreGeoJSONSource,
  Map as MapLibreMap,
  setWorkerUrl,
  type LayerSpecification,
  type LngLatBoundsLike,
  type LngLatLike,
  type MapMouseEvent,
  type PaddingOptions,
  type StyleSpecification,
  type TerrainSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import React, {
  createContext,
  forwardRef,
  memo,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/**
 * `@maplibre/maplibre-react-native` の Web 版実装。
 *
 * ネイティブ (Android) では本物の MapLibre RN を使うが、Web では
 * ブラウザ版 `maplibre-gl` で同じコンポーネントを再現する。
 * 対応しているのは本アプリが使っている範囲だけ:
 *
 * - `<Map>`           : 地図の生成と操作 (getCenter / リージョンイベント / 長押し)
 * - `<Camera>`        : easeTo / fitBounds / jumpTo (initialViewState 対応)
 * - `<GeoJSONSource>` : GeoJSON ソースの追加・更新
 * - `<Layer>`         : line / symbol レイヤー (layout / paint)
 * - `<Images>`        : スタイルへの画像登録 (ルートバッジ)
 * - `<Marker>`        : 地図上の RN ビュー (ピン・現在地マーカー)
 * - `OfflineManager`  : Web ではスタブ (パック無し / 即完了)
 *
 * Android のビルドには影響しない (`metro.config.js` の resolveRequest が
 * Web プラットフォームのときだけこのファイルへ差し替える)。
 */

/**
 * このモジュール内で `Map` という名前はコンポーネント (下の export) が
 * 使っているため、ビルトインの Map は別名で使う。
 */
const JSMap = globalThis.Map;

/**
 * Web Worker の読み込み (タイル描画に必須)。
 *
 * maplibre-gl は既定で `import.meta.url` から worker の URL を組み立てるが、
 * Metro バンドル下ではそこから正しい URL が得られず
 * `Worker failed to load. Check that the worker URL is correct.`
 * になってタイルが描画されない。
 *
 * そこで worker の実体 (maplibre-gl@6.22.0 の dist/maplibre-gl-worker.mjs)
 * を `public/` に置き (エクスポート時に dist へコピーされ、
 * 開発サーバーでも配信される)、ページ URL からの相対で明示する。
 * maplibre-gl を更新するときは public/maplibre-gl-worker.mjs も
 * 同じバージョンのものへ差し替える。
 */
setWorkerUrl('maplibre-gl-worker.mjs');

/** 地図と共有する可変データ (ref の入れ子。effect / イベントからのみ触る)。 */
interface MapShared {
  /** プログラム的カメラ移動中かどうか。 */
  animating: { current: boolean };
  /**
   * まだ source が追加されておらず、追加を待っているレイヤー。
   * (React は子の effect を先に走らせるため、Layer は source の
   *  追加を待つ必要がある。sourceId → 追加処理の待ち行列)
   */
  pending: { current: globalThis.Map<string, (() => void)[]> };
}

/** 子コンポーネントへ渡す地図の状態。 */
interface MapContextValue {
  /** 生成済みの地図 (起動直後は null)。用意できたら子が再描画される。 */
  map: MapLibreMap | null;
  /** 可変データ (effect / イベントハンドラからのみ触る)。 */
  shared: MapShared;
}

const MapContext = createContext<MapContextValue | null>(null);

function useMapContext(): MapContextValue {
  const value = useContext(MapContext);
  if (!value) {
    throw new Error('MapLibre web components must be used inside <Map>');
  }
  return value;
}

/** 緯度経度の配列 (経度, 緯度)。 */
type LngLatTuple = [number, number];

/** ネイティブ形式の padding (全項目任意) を maplibre 形式へ整える。 */
function toPadding(region?: RegionPadding): PaddingOptions | undefined {
  if (!region) return undefined;
  return {
    top: region.top ?? 0,
    bottom: region.bottom ?? 0,
    right: region.right ?? 0,
    left: region.left ?? 0,
  };
}

/** カメラオプションの padding (ネイティブと同じ形)。 */
interface RegionPadding {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

/** Camera.easeTo / jumpTo に渡せるオプション。 */
interface CameraOptions {
  center?: LngLatTuple;
  zoom?: number;
  bearing?: number;
  pitch?: number;
  padding?: RegionPadding;
  duration?: number;
  easing?: (t: number) => number;
}

/** MapTiler / OpenFreeMap のスタイル (JSON 文字列 or URL)。 */
function resolveStyleSpec(
  mapStyle: string | undefined,
): string | StyleSpecification | undefined {
  if (!mapStyle) return undefined;
  const trimmed = mapStyle.trim();
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as StyleSpecification;
    } catch (error) {
      console.warn('[MapWeb] スタイル JSON を解析できませんでした', error);
      return undefined;
    }
  }
  return mapStyle;
}

/** リージョンイベントの内容 (ネイティブの ViewStateChangeEvent 相当)。 */
interface WebViewStateChangeEvent {
  /** 画面中心 (ネイティブの ViewState.center 相当、[経度, 緯度])。 */
  center: LngLatTuple;
  bearing: number;
  zoom: number;
  pitch: number;
  /** ユーザーのジェスチャによる移動かどうか。 */
  userInteraction: boolean;
  /** プログラム的なカメラ移動 (アニメーション) かどうか。 */
  animated: boolean;
}

/** 長押しイベントの内容 (ネイティブの PressEvent 相当)。 */
interface WebPressEvent {
  lngLat: LngLatTuple;
  location: { latitude: number; longitude: number };
  /** 押した位置のピクセル座標 (ネイティブの `point` 相当・長押しでも渡す)。 */
  point?: [number, number];
}

/**
 * 地図押下イベントの内容 (ネイティブの PressEventWithFeatures 相当)。
 *
 * `features` は押した位置に重なるレイヤーの地物
 * (代替ルートラインのタップ判定などに使う)。
 */
interface WebMapPressEvent {
  nativeEvent: WebPressEvent & {
    /** 押した位置のピクセル座標 (ネイティブの `point` 相当)。 */
    point?: [number, number];
    features: ReturnType<MapLibreMap['queryRenderedFeatures']>;
  };
}

/** Map コンポーネントの props (本アプリが使う範囲)。 */
interface WebMapProps {
  style?: StyleProp<ViewStyle>;
  mapStyle?: string;
  children?: React.ReactNode;
  attribution?: boolean;
  logo?: boolean;
  compass?: boolean;
  scaleBar?: boolean;
  minZoom?: number;
  maxZoom?: number;
  /** パン (ドラッグ移動) を許可するか。ネイティブの `dragPan` 相当。 */
  dragPan?: boolean;
  /** ピンチ・ホイールズームを許可するか。ネイティブの `touchZoom` 相当。 */
  touchZoom?: boolean;
  /** ダブルタップズームを許可するか。ネイティブの `doubleTapZoom` 相当。 */
  doubleTapZoom?: boolean;
  /** 長押しズームを許可するか。ネイティブの `doubleTapHoldZoom` 相当 (Web はボックスズームに対応)。 */
  doubleTapHoldZoom?: boolean;
  /** 回転を許可するか。ネイティブの `touchRotate` 相当。 */
  touchRotate?: boolean;
  /** ピッチ変更を許可するか。ネイティブの `touchPitch` 相当。 */
  touchPitch?: boolean;
  onRegionWillChange?: (event: { nativeEvent: WebViewStateChangeEvent }) => void;
  onRegionIsChanging?: (event: { nativeEvent: WebViewStateChangeEvent }) => void;
  /** 地図の移動 (ジェスチャ・アニメーション) が止まったとき。 */
  onRegionDidChange?: (event: { nativeEvent: WebViewStateChangeEvent }) => void;
  onLongPress?: (event: { nativeEvent: WebPressEvent }) => void;
  /** 地図の押下 (タップ)。ネイティブの `onPress` 相当。 */
  onPress?: (event: WebMapPressEvent) => void;
}

/** MapRef (本アプリは getCenter / queryRenderedFeatures を使用)。 */
interface WebMapRef {
  getCenter: () => Promise<LngLatTuple>;
  getZoom: () => Promise<number>;
  getBounds: () => Promise<[[number, number], [number, number]]>;
  /**
   * 画面ピクセル範囲に重なる地物を返す (ネイティブの
   * `MapRef.queryRenderedFeatures` 相当)。`bounds` は
   * `[[x1, y1], [x2, y2]]` のピクセル bounding box。
   */
  queryRenderedFeatures: (bounds?: [[number, number], [number, number]]) => ReturnType<MapLibreMap['queryRenderedFeatures']>;
}

/**
 * 地図の本体。ブラウザ版 maplibre-gl を生成して、
 * ネイティブ版と同じイベント (リージョン変化・長押し) を出す。
 */
export const Map = forwardRef<WebMapRef, WebMapProps>(function Map(
  {
    style,
    mapStyle,
    children,
    attribution = true,
    minZoom,
    maxZoom,
    dragPan = true,
    touchZoom = true,
    doubleTapZoom = true,
    doubleTapHoldZoom = true,
    touchRotate = true,
    touchPitch = true,
    onRegionWillChange,
    onRegionIsChanging,
    onRegionDidChange,
    onLongPress,
    onPress,
  },
  ref,
) {
  /** maplibre-gl を差し込む DOM。 */
  const mapDivRef = useRef<HTMLDivElement | null>(null);
  /** 地図インスタンス (ref は imperative handle から、state は子への通知に使う)。 */
  const mapInstanceRef = useRef<MapLibreMap | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  /** プログラム的カメラ移動のフラグ (カメラ操作とイベント配信で共有)。 */
  const animatingRef = useRef(false);
  /** source を待っているレイヤーの待ち行列。 */
  const pendingRef = useRef<globalThis.Map<string, (() => void)[]>>(new JSMap());

  /** 子コンポーネントへ渡す値。地図の用意ができたときに変わる。 */
  const contextValue = useMemo<MapContextValue>(
    () => ({
      map,
      shared: { animating: animatingRef, pending: pendingRef },
    }),
    [map],
  );

  // ジェスチャーハンドラの有効 / 無効を props に追従させる。
  // ネイティブ (maplibre-react-native) の dragPan / touchZoom /
  // doubleTapZoom / doubleTapHoldZoom / touchRotate / touchPitch と
  // 同名・同義の props。無効化時は canvas の touch-action も pan-y に
  // 戻し、親 (ScrollView) のスクロールが地図に奪われないようにする。
  useEffect(() => {
    if (!map) return;

    const toggle = (
      handler: { enable: () => void; disable: () => void } | undefined,
      enabled: boolean,
    ): void => {
      if (!handler) return;
      if (enabled) {
        handler.enable();
      } else {
        handler.disable();
      }
    };

    const panOn = dragPan;
    const zoomOn = touchZoom;
    const rotateOn = touchRotate && touchPitch;
    // マウスのドラッグ回転・ピッチは dragRotate が担う。
    toggle(map.dragRotate, rotateOn);
    // タッチの回転は touchZoomRotate の回転サブハンドラが担う。
    if (touchRotate) {
      map.touchZoomRotate?.enableRotation?.();
    } else {
      map.touchZoomRotate?.disableRotation?.();
    }
    toggle(map.dragPan, panOn);
    toggle(map.scrollZoom, zoomOn);
    toggle(map.touchZoomRotate, zoomOn);
    toggle(map.boxZoom, doubleTapHoldZoom);
    toggle(map.doubleClickZoom, doubleTapZoom);
    toggle(map.keyboard, panOn && zoomOn);

    const canvas = map.getCanvas();
    if (canvas) {
      canvas.style.touchAction = panOn || zoomOn ? 'none' : 'pan-y';
    }
  }, [map, dragPan, touchZoom, doubleTapZoom, doubleTapHoldZoom, touchRotate, touchPitch]);

  // ブラウザ版地図を生成する (テーマが変わると <Map> は key ごと作り直される)。
  useEffect(() => {
    const div = mapDivRef.current;
    const pending = pendingRef.current;
    if (!div) return;

    let mapInstance: MapLibreMap;
    try {
      mapInstance = new MapLibreMap({
        container: div,
        style: resolveStyleSpec(mapStyle) ?? {
          version: 8,
          sources: {},
          layers: [],
        },
        attributionControl: attribution ? {} : false,
        minZoom,
        maxZoom,
      });
    } catch (error) {
      console.warn('[MapWeb] 地図を初期化できませんでした', error);
      return;
    }

    mapInstanceRef.current = mapInstance;

    // プログラム的カメラ移動の終了でフラグを戻す。
    mapInstance.on('moveend', () => {
      animatingRef.current = false;
    });

    // スタイルに定義済みのソース (openmaptiles など) を待っていたレイヤーを
    // ロード完了時に登録する。コンポーネントのソース (GeoJSONSource) は
    // addSource のときに待ち行列が流れるが、スタイルのソースは
    // スタイルのロードまで getSource できないため、ここで流す。
    mapInstance.on('load', () => {
      for (const [sourceId, waiters] of pending) {
        if (!mapInstance.getSource(sourceId)) continue;
        waiters.splice(0).forEach((fn) => fn());
        pending.delete(sourceId);
      }
    });

    // 子コンポーネントへは次のフレームで通知する
    // (effect 内の同時刻 setState は連鎖レンダリングの元になるため)。
    const notifyTimer = setTimeout(() => setMap(mapInstance), 0);

    return () => {
      clearTimeout(notifyTimer);
      mapInstanceRef.current = null;
      pending.clear();
      try {
        mapInstance.remove();
      } catch {
        // すでに破棄されている場合は無視する。
      }
    };
    // mapStyle は <Map> の key (テーマ) 単位で固定してあるので初期化時にのみ使う。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // リージョンイベント (ネイティブの onRegionWillChange / onRegionIsChanging 相当)。
  useEffect(() => {
    if (!map) return;

    const eventOf = (): { nativeEvent: WebViewStateChangeEvent } => ({
      nativeEvent: {
        center: [map.getCenter().lng, map.getCenter().lat],
        bearing: map.getBearing(),
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        userInteraction: !animatingRef.current,
        animated: animatingRef.current,
      },
    });

    const handleWillChange = (): void => onRegionWillChange?.(eventOf());
    const handleIsChanging = (): void => onRegionIsChanging?.(eventOf());
    // 移動が止まったタイミング (ネイティブの onRegionDidChange 相当)。
    // 「動きが収まってから」の再判定に使う。
    const handleDidChange = (): void => onRegionDidChange?.(eventOf());

    // ユーザーのドラッグ・回転・ズーム、そしてプログラム的な移動の
    // どちらでも movestart / move は発火する。
    map.on('movestart', handleWillChange);
    map.on('zoomstart', handleWillChange);
    map.on('rotatestart', handleWillChange);
    map.on('move', handleIsChanging);
    map.on('zoom', handleIsChanging);
    map.on('rotate', handleIsChanging);
    map.on('moveend', handleDidChange);

    return () => {
      map.off('movestart', handleWillChange);
      map.off('zoomstart', handleWillChange);
      map.off('rotatestart', handleWillChange);
      map.off('move', handleIsChanging);
      map.off('zoom', handleIsChanging);
      map.off('rotate', handleIsChanging);
      map.off('moveend', handleDidChange);
    };
  }, [map, onRegionWillChange, onRegionIsChanging, onRegionDidChange]);

  // 長押し (ネイティブの onLongPress 相当)。生の DOM イベントで検出する。
  useEffect(() => {
    const div = mapDivRef.current;
    if (!div || !onLongPress) return;

    const LONG_PRESS_MS = 550;
    const MOVE_TOLERANCE_PX = 10;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;
    let cancelled = false;

    const clear = (): void => {
      if (timer != null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (!event.isPrimary) return;
      cancelled = false;
      startX = event.clientX;
      startY = event.clientY;
      clear();
      timer = setTimeout(() => {
        if (cancelled) return;
        timer = null;
        const mapInstance = mapInstanceRef.current;
        if (!mapInstance) return;
        const rect = div.getBoundingClientRect();
        const point = mapInstance.unproject([
          event.clientX - rect.left,
          event.clientY - rect.top,
        ]);
        onLongPress({
          nativeEvent: {
            lngLat: [point.lng, point.lat],
            location: { latitude: point.lat, longitude: point.lng },
            // ピクセル座標も渡す (タップ位置周辺の POI 名を
            // queryRenderedFeatures で引くため)。
            point: [
              event.clientX - rect.left,
              event.clientY - rect.top,
            ],
          },
        });
      }, LONG_PRESS_MS);
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (timer == null) return;
      const moved = Math.hypot(event.clientX - startX, event.clientY - startY);
      if (moved > MOVE_TOLERANCE_PX) {
        cancelled = true;
        clear();
      }
    };

    div.addEventListener('pointerdown', onPointerDown);
    div.addEventListener('pointermove', onPointerMove);
    div.addEventListener('pointerup', clear);
    div.addEventListener('pointercancel', clear);
    div.addEventListener('pointerleave', clear);
    // 長押しで OS のコンテキストメニュー (右クリック相当) を出さない。
    const onContextMenu = (event: MouseEvent): void => event.preventDefault();
    div.addEventListener('contextmenu', onContextMenu);

    return () => {
      clear();
      div.removeEventListener('pointerdown', onPointerDown);
      div.removeEventListener('pointermove', onPointerMove);
      div.removeEventListener('pointerup', clear);
      div.removeEventListener('pointercancel', clear);
      div.removeEventListener('pointerleave', clear);
      div.removeEventListener('contextmenu', onContextMenu);
    };
  }, [onLongPress]);

  // 地図の押下 (タップ)。ネイティブの onPress 相当。
  // 押した位置に重なる地物 (features) も一緒に渡すので、
  // ルート線のタップ判定などに使える。
  useEffect(() => {
    if (!map || !onPress) return;

    const handleClick = (event: MapMouseEvent): void => {
      // マーカーなどオーバーレイ上のクリックは地図の押下にしない
      // (バッジの Pressable と二重に反応するのを防ぐ)。
      const target = event.originalEvent?.target;
      if (
        target instanceof globalThis.HTMLElement &&
        !target.classList.contains('maplibregl-canvas')
      ) {
        return;
      }
      const features = map.queryRenderedFeatures(event.point);
      onPress({
        nativeEvent: {
          lngLat: [event.lngLat.lng, event.lngLat.lat],
          location: { latitude: event.lngLat.lat, longitude: event.lngLat.lng },
          point: [event.point.x, event.point.y],
          features,
        },
      });
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [map, onPress]);

  // MapRef (MapCanvas は getCenter を使う)。
  useImperativeHandle(
    ref,
    (): WebMapRef => ({
      getCenter: async () => {
        const mapInstance = mapInstanceRef.current;
        if (!mapInstance) return [0, 0];
        const center = mapInstance.getCenter();
        return [center.lng, center.lat];
      },
      getZoom: async () => mapInstanceRef.current?.getZoom() ?? 0,
      getBounds: async () => {
        const mapInstance = mapInstanceRef.current;
        if (!mapInstance) {
          return [
            [0, 0],
            [0, 0],
          ];
        }
        const bounds = mapInstance.getBounds();
        return [
          [bounds.getWest(), bounds.getSouth()],
          [bounds.getEast(), bounds.getNorth()],
        ];
      },
      // ピクセル範囲に重なる地物 (POI・建物ラベルなど) を引く。
      // タップ位置周辺 (±20px) から施設名を直接取得するときに使う。
      queryRenderedFeatures: (bounds) => {
        const mapInstance = mapInstanceRef.current;
        if (!mapInstance) return [];
        try {
          return mapInstance.queryRenderedFeatures(bounds ?? undefined);
        } catch {
          return [];
        }
      },
    }),
    [],
  );

  return (
    <View style={[styles.container, style]}>
      <View style={StyleSheet.absoluteFill}>
        <div
          ref={mapDivRef}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        />
      </View>
      {/* 地図の上に重なるソース・レイヤー・マーカー。 */}
      <MapContext.Provider value={contextValue}>{children}</MapContext.Provider>
    </View>
  );
});

/** Camera コンポーネントの props (本アプリが使う範囲)。 */
interface WebCameraProps {
  initialViewState?: {
    center?: LngLatTuple;
    zoom?: number;
    bearing?: number;
    pitch?: number;
  };
  children?: React.ReactNode;
}

/** CameraRef (本アプリは easeTo / fitBounds を使用)。 */
interface WebCameraRef {
  easeTo: (options: CameraOptions) => void;
  fitBounds: (
    bounds: BoundsLike,
    options?: {
      padding?: RegionPadding;
      duration?: number;
      /** 全体表示時の向き (真北 = 0)。 */
      bearing?: number;
      /** 全体表示時の傾き (水平 = 0)。 */
      pitch?: number;
    },
  ) => void;
  jumpTo: (options: CameraOptions) => void;
}

/** fitBounds に渡せる範囲 (フラット / 2 点形式)。 */
type BoundsLike = [number, number, number, number] | [LngLatTuple, LngLatTuple];

/**
 * カメラ操作。ネイティブ版と同じく ref 経由で動かす。
 *
 * プログラム的な移動のあいだは `shared.animating` を立てるので、
 * リージョンイベントは `animated: true` として届く
 * (MapCanvas はこれで「自分で動かしたカメラ」を追従解除の対象から外す)。
 */
export const Camera = forwardRef<WebCameraRef, WebCameraProps>(function Camera(
  { initialViewState },
  ref,
) {
  const { map, shared } = useMapContext();

  // 初期表示 (ネイティブの initialViewState 相当)。
  useEffect(() => {
    if (!map || !initialViewState) return;
    map.jumpTo({
      center: initialViewState.center as LngLatLike | undefined,
      zoom: initialViewState.zoom,
      bearing: initialViewState.bearing,
      pitch: initialViewState.pitch,
    });
    // 地図が用意できた直後に一度だけ適用する (props は毎レンダリング新しいため)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useImperativeHandle(
    ref,
    (): WebCameraRef => ({
      easeTo: (options) => {
        if (!map) return;
        shared.animating.current = true;
        map.easeTo({
          center: options.center as LngLatLike | undefined,
          zoom: options.zoom,
          bearing: options.bearing,
          pitch: options.pitch,
          padding: toPadding(options.padding),
          duration: options.duration,
          // ネイティブは 'linear' / 'ease' / 'fly' の文字列を受け取るが
          // maplibre-gl の easing は関数のみ。文字列は無視して
          // ライブラリ既定のイージングへ任せる (呼び出しエラー防止)。
          ...(typeof options.easing === 'function' ? { easing: options.easing } : {}),
        });
      },
      fitBounds: (bounds, options) => {
        if (!map) return;
        shared.animating.current = true;
        map.fitBounds(bounds as LngLatBoundsLike, {
          padding: toPadding(options?.padding),
          duration: options?.duration,
          // 「ルート全表示」では必ず真北・水平へ戻す (向きズレ防止)。
          bearing: options?.bearing,
          pitch: options?.pitch,
        });
      },
      jumpTo: (options) => {
        if (!map) return;
        shared.animating.current = true;
        map.jumpTo({
          center: options.center as LngLatLike | undefined,
          zoom: options.zoom,
          bearing: options.bearing,
          pitch: options.pitch,
          padding: toPadding(options.padding),
        });
      },
    }),
    [map, shared],
  );

  return null;
});

/** レイヤーに渡せる props (line / symbol の layout / paint)。 */
interface LayerProps {
  id: string;
  source: string;
  type: string;
  /**
   * ベクタータイルのソースレイヤー名 (`source-layer`)。
   * スタイルに定義済みのベクターソースを参照するときに使う。
   */
  'source-layer'?: string;
  /** フィルタ式 (MapLibre の式配列)。 */
  filter?: unknown;
  /** 表示を始めるズーム。 */
  minzoom?: number;
  /**
   * このレイヤーの直前に差し込む既存レイヤーの ID。
   * (ネイティブの `beforeId` 相当。ヒルシェードをラベルの下に入れる等に使う)
   */
  beforeId?: string;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

/**
 * スタイルレイヤー。source が追加されるのを待ってから登録する。
 * (React は子の effect を先に走らせるため、source 無しで
 *  addLayer するとエラーになる)
 */
export const Layer = memo(function Layer({
  id,
  source,
  type,
  'source-layer': sourceLayer,
  filter,
  minzoom,
  beforeId,
  layout,
  paint,
}: LayerProps): null {
  const { map, shared } = useMapContext();

  // 追加と更新。paint / layout のオブジェクトは呼び出し側で
  // useMemo されているので、変わったときだけ登録し直しの対象になる。
  useEffect(() => {
    if (!map) return;

    const spec = {
      id,
      type,
      source,
      ...(sourceLayer != null ? { 'source-layer': sourceLayer } : {}),
      ...(minzoom != null ? { minzoom } : {}),
      ...(filter != null ? { filter } : {}),
      // `layout` / `paint` が省略された Layer は空オブジェクトへ
      // フォールバックする (undefined のままだと maplibre-gl の
      // スタイル検証で `layers.<id>.layout: expected object` になる)。
      layout: layout ?? {},
      paint: paint ?? {},
    };

    /** 登録処理 (source が揃ってから呼ぶ)。 */
    const add = (): void => {
      if (map.getLayer(id) || !map.getSource(source)) return;
      // beforeId が指定されていればそのレイヤーの直前に差し込む。
      // 指定レイヤーがまだ無い (スタイル未反映・削除済み) 場合は
      // maplibre-gl が例外を出すため、末尾追加へ安全にフォールバックする。
      const resolvedBeforeId =
        beforeId != null && map.getLayer(beforeId) ? beforeId : undefined;
      map.addLayer(spec as LayerSpecification, resolvedBeforeId);
    };

    if (map.getSource(source)) {
      add();
    } else {
      // source の追加を待つ。
      const waiting = shared.pending.current.get(source) ?? [];
      waiting.push(add);
      shared.pending.current.set(source, waiting);
    }

    return () => {
      // 待ち行列に残っている場合は取り除く。
      const waiting = shared.pending.current.get(source);
      if (waiting) {
        const index = waiting.indexOf(add);
        if (index >= 0) waiting.splice(index, 1);
      }
      // 登録済みなら取り除く (source より先に子が片付く)。
      try {
        if (map.getLayer(id)) map.removeLayer(id);
      } catch {
        // すでに地図ごと破棄されている場合は無視する。
      }
    };
  }, [map, shared, id, source, type, sourceLayer, filter, minzoom, beforeId, layout, paint]);

  return null;
});

/** GeoJSONSource の props。 */
interface GeoJSONSourceProps {
  id: string;
  data: GeoJSON.FeatureCollection | GeoJSON.Feature | GeoJSON.Geometry;
  /**
   * 座標の自動間引き (Douglas-Peucker) の許容誤差。
   * ネイティブと同じ既定 (0.375) だが、軌跡線などは
   * `tolerance={0}` で間引き無効にするとズームアウトでも消えない。
   */
  tolerance?: number;
  children?: React.ReactNode;
}

/** GeoJSON ソース。データの更新は setData で反映する。 */
export const GeoJSONSource = memo(function GeoJSONSource({
  id,
  data,
  tolerance,
  children,
}: GeoJSONSourceProps): React.JSX.Element {
  const { map, shared } = useMapContext();

  useEffect(() => {
    if (!map) return;

    const existing = map.getSource(id) as MapLibreGeoJSONSource | undefined;
    if (existing) {
      existing.setData(data);
      return;
    }

    map.addSource(id, {
      type: 'geojson',
      data,
      ...(tolerance != null ? { tolerance } : {}),
    });

    // この source を待っていたレイヤーを登録する。
    const waiting = shared.pending.current.get(id);
    if (waiting) {
      shared.pending.current.delete(id);
      for (const add of waiting) add();
    }
  }, [map, shared, id, data, tolerance]);

  useEffect(() => {
    if (!map) return;
    return () => {
      // レイヤーは子 (Layer) の cleanup で先に外れている。
      try {
        if (map.getSource(id)) map.removeSource(id);
      } catch {
        // すでに地図ごと破棄されている場合は無視する。
      }
    };
  }, [map, id]);

  return <>{children}</>;
});

/** RasterDEMSource の props (標高 DEM タイルソース)。 */
interface RasterDEMSourceProps {
  id: string;
  /** タイル URL テンプレート (例: Terrarium 形式の AWS 公開タイル)。 */
  tiles?: string[];
  /** タイル 1 枚のピクセルサイズ (Terrarium は 256)。 */
  tileSize?: number;
  /** 標高の符号化方式 (Terrarium 公開タイルは `terrarium`)。 */
  encoding?: 'terrarium' | 'mapbox';
  /** タイルの最大ズーム (元タイルは 15 まで)。 */
  maxzoom?: number;
  /**
   * 3D 立体隆起 (Web のみ対応)。
   * 指定すると `map.setTerrain` で地図自体を起伏させる。
   * null / 未指定なら平坦のまま (陰影だけ)。
   */
  terrain?: { exaggeration?: number } | null;
  children?: React.ReactNode;
}

/**
 * 標高 DEM (raster-dem) ソース。
 *
 * Terrarium 形式の公開標高タイルを参照し、ヒルシェード (陰影起伏) や
 * 3D 立体隆起 (`map.setTerrain`) の下地にする。
 * `terrain` prop は maplibre-gl のみが持つ機能で、ネイティブ版
 * (maplibre-react-native) には存在しないため Web 専用の拡張。
 */
export const RasterDEMSource = memo(function RasterDEMSource({
  id,
  tiles,
  tileSize = 256,
  encoding = 'terrarium',
  maxzoom,
  terrain,
  children,
}: RasterDEMSourceProps): React.JSX.Element {
  const { map, shared } = useMapContext();

  // ソースの追加。tiles は不変 (タイル URL が変わることはない)。
  useEffect(() => {
    if (!map) return;
    if (map.getSource(id)) return;

    map.addSource(id, {
      type: 'raster-dem',
      ...(tiles != null ? { tiles } : {}),
      tileSize,
      encoding,
      ...(maxzoom != null ? { maxzoom } : {}),
    } as Parameters<MapLibreMap['addSource']>[1]);

    // この source を待っていたレイヤーを登録する。
    const waiting = shared.pending.current.get(id);
    if (waiting) {
      shared.pending.current.delete(id);
      for (const add of waiting) add();
    }
  }, [map, shared, id, tiles, tileSize, encoding, maxzoom]);

  // 3D 立体隆起 (Web のみ)。ソースが確実に存在するこのタイミングで有効化。
  useEffect(() => {
    if (!map) return;
    if (terrain != null) {
      try {
        const spec: TerrainSpecification = {
          source: id,
          ...(terrain.exaggeration != null ? { exaggeration: terrain.exaggeration } : {}),
        };
        map.setTerrain(spec);
      } catch (error) {
        // setTerrain に失敗しても陰影 (ヒルシェード) は生きるので握りつぶす。
        console.warn('[MapWeb] 3D 地形 (terrain) を有効化できませんでした', error);
      }
    } else {
      try {
        // 自分のソースが地形に使われているときだけ解除 (他を壊さない)。
        const current = map.getTerrain();
        if (current && 'source' in current && current.source === id) {
          map.setTerrain(null);
        }
      } catch {
        // getTerrain の無い古いバージョンは無視。
      }
    }
  }, [map, id, terrain]);

  // アンマウント時の後始末 (terrain 解除 → ソース削除)。
  useEffect(() => {
    if (!map) return;
    return () => {
      try {
        const current = map.getTerrain();
        if (current && 'source' in current && current.source === id) {
          map.setTerrain(null);
        }
        if (map.getSource(id)) map.removeSource(id);
      } catch {
        // すでに地図ごと破棄されている場合は無視する。
      }
    };
  }, [map, id]);

  return <>{children}</>;
});

/** Images の props (画像名 → require() の結果 or URL)。 */
interface ImagesProps {
  images: Record<string, number | { uri?: string } | string>;
}

/** require() の結果 (数値 / アセットオブジェクト / URL 文字列) から URI を取り出す。 */
function resolveImageUri(source: number | { uri?: string } | string): string | null {
  if (typeof source === 'string') return source;
  if (typeof source === 'number') {
    const resolved = Image.resolveAssetSource(source);
    return resolved?.uri ?? null;
  }
  return source?.uri ?? null;
}

/** スタイルへ画像を登録する (ルートバッジの台地画像など)。 */
export const Images = memo(function Images({ images }: ImagesProps): null {
  const { map } = useMapContext();

  useEffect(() => {
    if (!map) return;

    let cancelled = false;

    for (const [name, source] of Object.entries(images)) {
      if (map.hasImage(name)) continue;
      const uri = resolveImageUri(source);
      if (!uri) continue;

      const element = new window.Image();
      element.onload = () => {
        if (cancelled || map.hasImage(name)) return;
        try {
          // createImageBitmap なら maplibre-gl v6 がそのまま受け付ける。
          void createImageBitmap(element).then((bitmap) => {
            if (cancelled || map.hasImage(name)) return;
            map.addImage(name, bitmap);
          });
        } catch (error) {
          console.warn(`[MapWeb] 画像 ${name} を登録できませんでした`, error);
        }
      };
      element.onerror = () => {
        console.warn(`[MapWeb] 画像 ${name} を読み込めませんでした: ${uri}`);
      };
      element.src = uri;
    }

    return () => {
      cancelled = true;
    };
  }, [map, images]);

  return null;
});

/** Marker の props。 */
interface MarkerProps {
  lngLat: LngLatTuple;
  anchor?: 'center' | 'top' | 'bottom' | 'left' | 'right';
  onPress?: () => void;
  children?: React.ReactNode;
}

/**
 * 地図上の RN ビュー (ピン・現在地マーカー)。
 *
 * maplibre-gl の `project()` で画面上のピクセル位置を求め、
 * 絶対配置の View として重ねる。地図が動くたびに位置を計算し直す
 * (描画位置は state に持つので、描画中に地図を読まない)。
 */
export const Marker = memo(function Marker({
  lngLat,
  anchor = 'center',
  onPress,
  children,
}: MarkerProps): React.JSX.Element | null {
  const { map } = useMapContext();
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);

  // 地図が動いたら位置を計算し直す。
  useEffect(() => {
    if (!map) return;

    const update = (): void => {
      const projected = map.project(lngLat);
      setPoint({ x: projected.x, y: projected.y });
    };

    // 初回位置は effect の同時刻 setState を避けて次のフレームで置く。
    const initialTimer = setTimeout(update, 0);
    map.on('move', update);
    map.on('zoom', update);
    map.on('rotate', update);
    map.on('pitch', update);
    map.on('resize', update);

    return () => {
      clearTimeout(initialTimer);
      map.off('move', update);
      map.off('zoom', update);
      map.off('rotate', update);
      map.off('pitch', update);
      map.off('resize', update);
    };
  }, [map, lngLat]);

  if (!point) return null;

  /** アンカーに応じてピボットをずらす (ネイティブの anchor と同じ)。 */
  const translateX = anchor === 'left' ? '0%' : anchor === 'right' ? '-100%' : '-50%';
  const translateY =
    anchor === 'top' ? '0%' : anchor === 'bottom' ? '-100%' : '-50%';

  const markerStyle: StyleProp<ViewStyle> = [
    styles.marker,
    {
      left: point.x,
      top: point.y,
      transform: [{ translateX }, { translateY }],
    },
  ];

  if (onPress) {
    return (
      <Pressable style={markerStyle} onPress={onPress} accessibilityRole="button">
        {children}
      </Pressable>
    );
  }

  return (
    <View style={markerStyle} pointerEvents="none">
      {children}
    </View>
  );
});

// --- オフラインマップ (Web はスタブ) ---------------------------------------

/** ダミーのオフラインパック (Web は保存しない)。 */
interface WebOfflinePack {
  id: string;
  bounds: [number, number, number, number];
  metadata: Record<string, unknown> | null;
  status: () => Promise<{
    state: string;
    percentage: number;
    completedTileCount: number;
    completedTileSize: number;
  }>;
}

/** createPack の進捗コールバックに渡すステータス。 */
interface WebOfflineStatus {
  state: string;
  percentage: number;
  completedTileCount: number;
  completedTileSize: number;
}

/**
 * オフラインマップ管理のスタブ。
 *
 * Web ではタイルの永続化ができないため、「パック無し」として振る舞う。
 * ダウンロード操作は即座に 100% 完了したものとして返すが、
 * 一覧には出てこない (保存はされない)。
 */
export const OfflineManager = {
  getPacks: async (): Promise<WebOfflinePack[]> => [],

  createPack: async (
    options: {
      bounds: [number, number, number, number];
      metadata?: Record<string, unknown>;
    },
    onProgress?: (pack: WebOfflinePack, status: WebOfflineStatus) => void,
  ): Promise<WebOfflinePack> => {
    const status: WebOfflineStatus = {
      state: 'complete',
      percentage: 100,
      completedTileCount: 0,
      completedTileSize: 0,
    };
    const pack: WebOfflinePack = {
      id: `web-pack-${Date.now()}`,
      bounds: options.bounds,
      metadata: options.metadata ?? null,
      status: async () => status,
    };
    onProgress?.(pack, status);
    return pack;
  },

  deletePack: async (): Promise<void> => undefined,
};

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    overflow: 'hidden',
  },
  marker: {
    position: 'absolute',
  },
});
