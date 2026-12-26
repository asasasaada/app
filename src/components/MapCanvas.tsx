import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map,
  Marker,
  type PressEvent,
  type PressEventWithFeatures,
  type ViewPadding,
  type ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { Ionicons } from '@expo/vector-icons';
import type {
  FillExtrusionLayerSpecification,
  FilterSpecification,
  LineLayerSpecification,
  SymbolLayerSpecification,
} from '@maplibre/maplibre-gl-style-spec';
import React, {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import badgeDarkActive from '../../assets/route-badge-dark-active.png';
import badgeDarkIdle from '../../assets/route-badge-dark.png';
import badgeLightActive from '../../assets/route-badge-light-active.png';
import badgeLightIdle from '../../assets/route-badge-light.png';
import {
  CAMERA,
  DEFAULT_CENTER,
  BADGE_DEOVERAP_MIN_M,
  DEFAULT_ZOOM,
  MAP_STYLE_DARK_URL,
  MAP_STYLE_URL,
  ROUTE_BADGE_RATIOS,
  ROUTE_COLORS,
  STALE_POSITION_THRESHOLD_M,
} from '../config';
import { useActiveRoutePlan, useSelectedRoute } from '../hooks/useActiveRoute';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import { useIsPipWindow } from '../hooks/usePictureInPicture';
import { useRideTracksOverlay } from '../hooks/useRideTracksOverlay';
import {
  useSnappedCoordinate,
  useSnappedPosition,
} from '../hooks/useSnappedPosition';
import { loadTunedMapStyle, type MapStyleTheme } from '../services/mapStyle';
import { TerrainLayers } from './TerrainLayers';
import { lookupPlaceAt } from '../services/placeLookup';
import { useAppStore } from '../store/useAppStore';
import { useCoursePlannerStore } from '../store/useCoursePlannerStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useLocationStore } from '../store/useLocationStore';
import type { PositionSource } from '../store/useLocationStore';
import { useToastStore } from '../store/useToastStore';
import type { Coordinate, SearchResult } from '../types';
import {
  resetCameraHeading,
  setCameraHeading,
} from '../utils/cameraHeading';
import {
  resetNavCameraBearing,
  updateNavCameraBearing,
} from '../utils/navCameraBearing';
import {
  cyclingCruiseSpeedKmh,
  displayDurationFor,
} from '../utils/cyclingDuration';
import { formatRouteDuration, formatRouteDurationDiff } from '../utils/format';
import {
  DROP_PIN_COLORS,
  DropPin,
  DropPinGround,
  DropPinNumber,
} from './DropPin';
import { boundsOf, coordinateAtRatio, haversine, validMapCoordinates } from '../utils/geo';
import { routeOptionsOf } from '../utils/routes';
import { setSmoothTarget } from '../utils/smoothPosition';
import { absoluteFill, radius, shadow } from '../theme';
import {
  SmoothedCurrentLocationMarker,
  type CurrentLocationMarkerVariant,
} from './CurrentLocationMarker';

export interface MapControls {
  /** 現在の位置へカメラを移動する。 */
  focusCurrentLocation: () => void;
  /** ルート全体 (現在地〜目的地) が収まる俯瞰表示へ切り替える。 */
  showRouteOverview: () => void;
  /** カメラが現在地に追従しているかどうか。 */
  isCameraFollowing: boolean;
  /**
   * いま地図の中心にある座標を返す。
   *
   * 「自宅」「職場」を地図の中心から登録するときに使う。
   * 地図がまだ用意できていないときは null。
   */
  getMapCenter: () => Promise<Coordinate | null>;
  /**
   * 指定した座標へカメラを滑らかに移動する。
   *
   * スポットミニカードのスワイプに合わせて、選択中の
   * スポットへ地図を寄せるときに使う。
   *
   * `padding` を指定すると MapLibre 公式のビューポートパディングが
   * 効き、**スポットの座標を中心に渡したまま**、ピンがボトムシート
   * より上の見えている領域の中央に収まる (自前の座標ずらしは不要)。
   */
  focusCoordinate: (
    coordinate: Coordinate,
    options?: { padding?: ViewPadding },
  ) => void;
  /**
   * 地図の向きを真北 (heading 0)・水平 (pitch 0) へ滑らかにリセットする。
   * コンパスボタン (Apple Maps 風) から呼ぶ。
   */
  resetNorth: () => void;
}

const MapControlsContext = createContext<MapControls | null>(null);

/** MapCanvas が公開するカメラ操作を利用するフック。 */
export function useMapControls(): MapControls {
  const controls = useContext(MapControlsContext);
  if (!controls) {
    throw new Error('useMapControls must be used inside <MapCanvas>');
  }
  return controls;
}

/** バッジの土台画像 (テーマ × 選択状態)。 */
const BADGE_IMAGES = {
  light: { idle: badgeLightIdle, active: badgeLightActive },
  dark: { idle: badgeDarkIdle, active: badgeDarkActive },
} as const;

/** スタイル側で参照する画像名。 */
const BADGE_IMAGE_NAMES = {
  light: { idle: 'route-badge-light', active: 'route-badge-light-active' },
  dark: { idle: 'route-badge-dark', active: 'route-badge-dark-active' },
} as const;

/**
 * バッジの文字に使うフォント。
 *
 * MapLibre の RN バインディングは「配列の先頭が文字列なら式」と判定するため、
 * `['Noto Sans Bold']` ではなく `['literal', ['Noto Sans Bold']]` とする必要がある。
 * グリフは OpenFreeMap の Noto Sans Bold を参照する。
 */
const BADGE_TEXT_FONT: ['literal', unknown] = ['literal', ['Noto Sans Bold']];

/** バッジの文字を地板画像の幅に収めるための余白 (上・右・下・左)。 */
const BADGE_TEXT_FIT_PADDING: [number, number, number, number] = [5, 6, 5, 6];

/**
 * バッジをルート線の上へ浮かせるためのオフセット。
 *
 * `text-offset` の単位は em で、実際のピクセル値は
 * `text-offset × text-size` になる (maplibre-native の ONE_EM = 24)。
 * つまり -1.2em × 12px = -14.4px だけ上へ移動する。
 *
 * `icon-offset` は 0 のままにしておく。`icon-text-fit` を有効にすると
 * ネイティブは「アイコンの箱を文字の箱から求める」ため、
 * `icon-offset` に縦の値を与えると文字が台地の外へ飛び出す。
 * (ネイティブ側 `PositionedIcon::fitIconToText` のコメント参照)
 */
const BADGE_TEXT_OFFSET: [number, number] = [0, -1.2];

/** ルート線レイヤーの layout。テーマ・状態に依存しないのでモジュール定数。 */
const ROUTE_LINE_LAYOUT = { 'line-cap': 'round', 'line-join': 'round' } as const;

/**
 * ルート方針が「安心 (safe)」のときの選択ルートの色。
 *
 * 通常時は `ROUTE_COLORS[themeName].main` (青系) を使う。
 */
const SAFE_ROUTE_MAIN_COLOR = { light: '#10B981', dark: '#34D399' } as const;

/**
 * 歩道・自転車道・河川敷遊歩道を抽出するフィルタ (openmaptiles スキーマ)。
 *
 * - `class` が `path` / `track` / `pedestrian`
 * - または `subclass` が `footway` / `cycleway` / `path`
 *
 * MapTiler / OpenFreeMap ともに同じ openmaptiles スキーマの
 * `transportation` ソースレイヤーに入っている。
 */
/**
 * 歩道・自転車道の抽出条件。
 *
 * `transportation` には鉄道 (`rail` / `transit`) と未舗装農道 (`track`) も
 * 入っているため、まず除外してから純粋な歩道系だけを拾う。
 * (クラス `track` は鉄道の線路とは別物だが、野ima農道も含まれるため
 *  歩道強調の対象からは外す)
 */
const SIDEWALK_FILTER: FilterSpecification = [
  'all',
  ['!=', ['get', 'class'], 'rail'],
  ['!=', ['get', 'class'], 'transit'],
  ['!=', ['get', 'class'], 'track'],
  [
    'any',
    [
      'in',
      ['get', 'subclass'],
      ['literal', ['footway', 'cycleway', 'pedestrian', 'path']],
    ],
    ['==', ['get', 'class'], 'pedestrian'],
  ],
];

/** 強調線の両端・角を丸くする (細い道でも途切れて見えないように)。 */
const SIDEWALK_LAYOUT = { 'line-cap': 'round', 'line-join': 'round' } as const;

/** 出発地マーカー (リング)。ダーク地図では白の輪郭 + 暗い中心。 */
const OriginMarker = memo(function OriginMarker({
  longitude,
  latitude,
  dark: isDark,
}: {
  longitude: number;
  latitude: number;
  dark: boolean;
}) {
  return (
    <Marker lngLat={[longitude, latitude]} anchor="center">
      <View
        style={[styles.originMarker, isDark && styles.originMarkerDark]}
        pointerEvents="none"
      />
    </Marker>
  );
});

/** 出発地スタートピンの色 (現在地以外のときの青いドロップピン)。 */
const START_PIN_COLOR = '#007AFF';

/**
 * 出発地スタートピン (出発地を現在地以外に設定したとき)。
 *
 * Apple Maps 風の青いドロップピン + 白い丸バッジに太字の「S」、
 * 先端の接地ドット、必要なら出発地名の名札を表示する。
 */
const StartPinMarker = memo(function StartPinMarker({
  longitude,
  latitude,
  name,
}: {
  longitude: number;
  latitude: number;
  name?: string;
}) {
  return (
    <>
      {/* 先端の接地ドット (座標そのものに中心を合わせる)。 */}
      <Marker lngLat={[longitude, latitude]} anchor="center">
        <DropPinGround color={START_PIN_COLOR} />
      </Marker>
      {/* ピン本体。SVG の下端中央 = 先端 = 指定座標 (anchor="bottom")。 */}
      <Marker lngLat={[longitude, latitude]} anchor="bottom">
        <View style={styles.dropPinColumn} pointerEvents="none">
          {name ? (
            <View style={styles.labelChip}>
              <Text style={styles.labelChipText} numberOfLines={1} ellipsizeMode="tail">
                {name}
              </Text>
            </View>
          ) : null}
          <DropPin
            color={START_PIN_COLOR}
            width={34}
            badge={<Text style={styles.startPinBadgeText}>S</Text>}
          />
        </View>
      </Marker>
    </>
  );
});

/** 目的地マーカー (Apple Maps 風の赤いドロップピン + 名札)。 */
const DestinationMarker = memo(function DestinationMarker({
  longitude,
  latitude,
  name,
}: {
  longitude: number;
  latitude: number;
  name?: string;
}) {
  return (
    <>
      {/* 先端の接地ドット (座標そのものに中心を合わせる)。 */}
      <Marker lngLat={[longitude, latitude]} anchor="center">
        <DropPinGround color={DROP_PIN_COLORS.destination} />
      </Marker>
      {/* ピン本体。SVG の下端中央 = 先端 = 指定座標 (anchor="bottom")。 */}
      <Marker lngLat={[longitude, latitude]} anchor="bottom">
        <View style={styles.dropPinColumn} pointerEvents="none">
          {name ? (
            <View style={styles.labelChip}>
              <Text
                style={styles.labelChipText}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {name}
              </Text>
            </View>
          ) : null}
          <DropPin
            color={DROP_PIN_COLORS.destination}
            width={38}
            badge={<Ionicons name="flag" size={13} color={DROP_PIN_COLORS.destination} />}
          />
        </View>
      </Marker>
    </>
  );
});

/**
 * 代替ルートの中間バッジ (所要時間 + 選択中ルートとの差分)。
 *
 * ルート選択画面で代替ルートの中間点に浮かべる小さなピル。
 * タップするとそのルートへ選択を切り替える。
 *
 * タップ処理はストアの最新状態 (`getState`) を読んで行うため、
 * 呼び出し側で `onPress` を作らず `memo` が効く。
 * Marker 自体にも no-op の `onPress` を渡している。これは Web の
 * shim が「Marker に onPress がないときは子を pointerEvents="none" で
 * 包む」ためで、中の Pressable をタップ可能に保つためのもの。
 */
const AlternateRouteBadge = memo(function AlternateRouteBadge({
  routeIndex,
  label,
  longitude,
  latitude,
}: {
  /** タップで選択するルートの index。 */
  routeIndex: number;
  /** 表示する文字列 (例: 「18分 (+2分)」)。 */
  label: string;
  longitude: number;
  latitude: number;
}) {
  const palette = useAppTheme();
  const badgeThemeName = useThemeName();

  return (
    <Marker
      lngLat={[longitude, latitude]}
      anchor="center"
      onPress={() => {
        // Web shim が子をタップ可能にするための no-op。
        // 実際の切り替えは中の Pressable が担当する。
      }}
    >
      <Pressable
        accessibilityLabel={`このルートに切り替える (${label})`}
        hitSlop={6}
        onPress={() => {
          useAppStore.getState().selectRoute(routeIndex);
        }}
        style={({ pressed }) => [
          styles.alternateRouteBadge,
          badgeThemeName === 'dark' && styles.alternateRouteBadgeDark,
          { borderColor: palette.border },
          pressed && styles.alternateRouteBadgePressed,
        ]}
      >
        <Text
          style={[styles.alternateRouteBadgeText, { color: palette.text }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
    </Marker>
  );
});

/**
 * 経由地の番号付きドロップピン (v2.1.3: オレンジ + 名前ラベルつき)。
 *
 * 経路選択画面 (`route_select`) ではタップで削除できる。
 * ナビ中 (`navigating`) は残りの経由地を **編集不可の案内ピン** として
 * 常に表示する (名前ラベルつき)。到着判定 (25m / ほぼ停止) は
 * `useWaypointArrival` が行うため、ピンは視認用。
 */
const WaypointPin = memo(function WaypointPin({
  waypoint,
  order,
  editable,
}: {
  waypoint: SearchResult;
  /** 表示する番号 (1 始まり)。 */
  order: number;
  /** タップで削除できるか (経路選択画面のとき true)。 */
  editable: boolean;
}) {
  return (
    <>
      {/* 先端の接地ドット。 */}
      <Marker lngLat={[waypoint.longitude, waypoint.latitude]} anchor="center">
        <DropPinGround color={DROP_PIN_COLORS.waypoint} />
      </Marker>
      <Marker
        lngLat={[waypoint.longitude, waypoint.latitude]}
        anchor="bottom"
        onPress={() => {
          // Web shim が子をタップ可能にするための no-op。
          // 実際の削除は中の Pressable が担当する。
        }}
      >
        <Pressable
          accessibilityLabel={
            editable ? `経由地 ${order} ${waypoint.name} を削除` : `経由地 ${order} ${waypoint.name}`
          }
          hitSlop={6}
          disabled={!editable}
          onPress={() => {
            useAppStore.getState().removeWaypoint(waypoint.id);
          }}
          style={({ pressed }) => [
            styles.dropPinColumn,
            pressed && styles.waypointPinPressed,
          ]}
        >
          {/* 経由地名ラベル (白いピル)。ピンの上に置き、anchor="bottom"
              の基準 (ピン先端 = 座標) を崩さない。 */}
          <View style={styles.waypointLabelBox} pointerEvents="none">
            <Text style={styles.waypointLabelText} numberOfLines={1}>
              {waypoint.name}
            </Text>
          </View>
          <DropPin
            color={DROP_PIN_COLORS.waypoint}
            width={34}
            badge={<DropPinNumber number={order} color={DROP_PIN_COLORS.waypoint} size={34} />}
          />
        </Pressable>
      </Marker>
    </>
  );
});

/**
 * 検索結果のスポットドロップピン (Apple Blue)。
 *
 * 未選択は控えめなサイズ + 半透明、選択中は約 1.25 倍 + パルス
 * リングつきで最前面に描画する。タップでそのスポットを選択
 * (ミニカードの選択と連動)。
 */
const SpotDropPin = memo(function SpotDropPin({
  longitude,
  latitude,
  order,
  selected,
  onPress,
}: {
  longitude: number;
  latitude: number;
  /** カードと共通の連番 (1 始まり)。 */
  order: number;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <>
      {/* 接地ドット。選択中は淡いブルーのパルスリングになる。 */}
      <Marker lngLat={[longitude, latitude]} anchor="center">
        <DropPinGround color={DROP_PIN_COLORS.spot} selected={selected} />
      </Marker>
      <Marker lngLat={[longitude, latitude]} anchor="bottom" onPress={onPress}>
        <View
          style={[
            styles.dropPinColumn,
            styles.dropPinSpotWrap,
            selected && styles.dropPinSpotSelected,
          ]}
        >
          <DropPin
            color={DROP_PIN_COLORS.spot}
            width={selected ? 40 : 30}
            opacity={selected ? 1 : 0.88}
            badge={
              <DropPinNumber
                number={order}
                color={DROP_PIN_COLORS.spot}
                size={selected ? 40 : 30}
              />
            }
          />
        </View>
      </Marker>
    </>
  );
});

/** バッジのジオメトリ 1 件。 */
interface RouteBadge {
  /** 表示する文字列 (所要時間)。 */
  label: string;
  /** バッジを置いてよい座標。 */
  coordinate: Coordinate;
}

/** バッジの集合を GeoJSON の FeatureCollection にする。 */
function badgeFeatureCollection(list: RouteBadge[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: list.map((badge) => ({
      type: 'Feature',
      properties: { label: badge.label },
      geometry: {
        type: 'Point',
        coordinates: [badge.coordinate.longitude, badge.coordinate.latitude],
      },
    })),
  };
}

/**
 * 長押しイベントの座標を取り出す。
 *
 * MapLibre の RN バインディングは `[経度, 緯度]` の配列で渡す。
 * 念のため `{ longitude, latitude }` のオブジェクト形式も受け付ける。
 */
function readLngLat(lngLat: unknown): Coordinate | null {
  if (Array.isArray(lngLat)) {
    const longitude = Number(lngLat[0]);
    const latitude = Number(lngLat[1]);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
    return { latitude, longitude };
  }

  if (lngLat && typeof lngLat === 'object') {
    const value = lngLat as { longitude?: unknown; latitude?: unknown };
    const longitude = Number(value.longitude);
    const latitude = Number(value.latitude);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
    return { latitude, longitude };
  }

  return null;
}

/**
 * 押下イベントのピクセル座標を取り出す。
 *
 * ネイティブは `PixelPoint` (`{ x, y }`)、Web shim は `[x, y]` の配列で
 * 渡るため、両方を受け付ける。
 */
function readPixelPoint(point: unknown): { x: number; y: number } | null {
  if (Array.isArray(point) && point.length >= 2) {
    const x = Number(point[0]);
    const y = Number(point[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    return null;
  }
  if (point && typeof point === 'object') {
    const value = point as { x?: unknown; y?: unknown };
    const x = Number(value.x);
    const y = Number(value.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  return null;
}

/** タップ位置周辺で POI 名を探す半径 (px)。 */
const POI_NAME_QUERY_RADIUS_PX = 20;

/**
 * タイル地物から「施設名・建物名」を取り出す。
 *
 * `name` / `name:ja` プロパティを持つ地物のうち、**道路・川・
 * 町名 (行政境界ラベル) は除外**し、POI ラベル → 建物ラベルの
 * 優先順で 1 件返す。見つからなければ null。
 */
function extractPoiNameFromFeatures(features: readonly unknown[]): string | null {
  let best: { name: string; rank: number } | null = null;
  for (const feature of features) {
    const props = (feature as { properties?: Record<string, unknown> | null })
      ?.properties;
    if (!props) continue;
    const rawName = props['name:ja'] ?? props['name'];
    if (typeof rawName !== 'string' || rawName.trim().length === 0) continue;
    const name = rawName.trim();

    // レイヤー / ソースレイヤー / class から道路・水部・境界・地名ラベルを
    // 除外する (MapTiler / OpenFreeMap どちらのスタイルでも効くように)。
    const layer = (feature as { layer?: { id?: unknown; sourceLayer?: unknown } })
      ?.layer;
    const layerText = `${layer?.id ?? ''} ${layer?.sourceLayer ?? ''}`;
    const classText = `${props['class'] ?? ''} ${props['type'] ?? ''} ${props['subclass'] ?? ''}`;
    const text = `${layerText} ${classText}`.toLowerCase();
    if (/(transportation|road|bridge|tunnel|street|water|river|stream|canal|boundary|admin|\bplace\b)/.test(text)) {
      continue;
    }

    // POI ラベルを最優先、建物ラベルを次に。
    const rank = /poi|transit|airport|aeroway|shop|amenity|military/.test(text)
      ? 0
      : /building/.test(text)
        ? 1
        : 2;
    if (best == null || rank < best.rank) {
      best = { name, rank };
      if (rank === 0) break;
    }
  }
  return best?.name ?? null;
}

/**
 * 現在地 (吸着後の座標) と進行方向を補間エンジンへ流し込むリーフ。
 *
 * 自車マーカーはここから 60fps で補間されて動く。
 * カメラはネイティブ側で等速に動かすので、ここでは目標だけを渡す。
 *
 * **何も描画しない** (`null`) ので、このコンポーネントが
 * コンパス (最大 10fps) や GPS (1fps) の更新で再レンダリングされても
 * コストはほぼゼロ。かつてこの処理を全画面地図 (`MapCanvas`) 本体が
 * 行っていたため、コンパスの更新のたびに地図全体が
 * 再レンダリングされて重かった。
 *
 * 進行方向は `markerBearingRef` へも書き込む
 * (ナビのカメラ追従 effect が最新値を読むために使う)。
 *
 * デモ走行中は疑似位置と疑似方位をそのまま渡す。
 * 補間エンジンは 30fps で更新される目標にも追従できるように
 * なっているので、デモ走行の間もマーカーは動き続ける。
 */
const SmoothPositionFeeder = memo(function SmoothPositionFeeder({
  isDemoMode,
  isNavigating,
  markerBearingRef,
}: {
  isDemoMode: boolean;
  /** ルート案内中かどうか (カメラ方位フィルタの切り替えに使う)。 */
  isNavigating: boolean;
  /** ナビのカメラ追従が読む最新の進行方向 (degrees, 0 = 北)。 */
  markerBearingRef: React.MutableRefObject<number>;
}): null {
  /** デモ走行中の疑似位置。 */
  const demoPosition = useLocationStore((state) => state.demoPosition);
  /** 進行方向 (実測のコンパス、またはデモ走行の疑似方位)。 */
  const heading = useLocationStore((state) => state.heading);
  /** 実測の移動速度 (m/s)。ナビ中カメラの向き更新 (5km/h 以上) の判定に使う。 */
  const speed = useLocationStore((state) => state.speed);
  // 進行方向 (bearing) を含む表示位置。コンパス更新のたびに
  // このリーフだけが再レンダリングされる。
  // (v2.1.3: 車道スナップ廃止により生の GPS 座標をそのまま使う)
  const snapped = useSnappedPosition();

  // ナビ開始の瞬間にカメラ方位フィルタをリセットする
  // (前回走行の方位・座標履歴を引き継がない)。
  const wasNavigatingRef = useRef(false);
  useEffect(() => {
    const was = wasNavigatingRef.current;
    wasNavigatingRef.current = isNavigating;
    if (isNavigating && !was) resetNavCameraBearing();
  }, [isNavigating]);

  useEffect(() => {
    const position = isDemoMode && demoPosition ? demoPosition : snapped.position;

    /**
     * 現在地マーカーへ渡す進行方向。
     *
     * - ルート案内中: **カメラ方位フィルタの単一出力** (v2.1.4)。
     *   GPS 移動差分方位のみを追従し、5.0km/h 未満では直前の向きを
     *   ロックする。磁気コンパスはカメラの目標に使わない
     *   (地磁気センサーと GPS heading の競合で地図が振れるため)。
     * - デモ走行中: 疑似方位 (デモドライバーが書き込む値) をそのまま使う。
     * - 通常時: 端末のコンパス (deviceHeading) を渡す。
     */
    let bearing: number;
    if (isDemoMode) {
      bearing = heading ?? snapped.bearing;
    } else if (isNavigating) {
      bearing = updateNavCameraBearing(snapped.position, speed, heading);
    } else {
      bearing = snapped.bearing;
    }
    markerBearingRef.current = bearing;
    setSmoothTarget(position, bearing);
  }, [isDemoMode, isNavigating, demoPosition, heading, speed, snapped, markerBearingRef]);

  return null;
});

/**
 * 全画面地図。ルート描画・ピン表示・カメラ制御をここで行う。
 *
 * MapLibre v11 の API:
 * - source は `GeoJSONSource` (`data` プロパティ)
 * - レイヤーは `Layer` コンポーネント (`type` + `paint` / `layout`)
 * - カメラ操作は `Camera` の ref (`easeTo` / `fitBounds` / `jumpTo`)
 *
 * `children` には地図の上に重ねる UI (検索バー・現在地ボタンなど) を渡す。
 * これらのコンポーネントは `useMapControls()` を利用するため、必ずこの
 * コンポーネントの内側 (Provider の下) に置く必要がある。
 */
export function MapCanvas({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const cameraRef = useRef<import('@maplibre/maplibre-react-native').CameraRef | null>(null);
  const mapRef = useRef<import('@maplibre/maplibre-react-native').MapRef | null>(null);

  const themeName = useThemeName();
  const palette = useAppTheme();
  const routeColors = ROUTE_COLORS[themeName];

  /** 画面の大きさ。ナビ中の現在地マーカー位置の計算に使う。 */
  const { height: screenHeight } = useWindowDimensions();

  /**
   * ナビ中の現在地マーカーを画面下へ寄せるための余白。
   *
   * MapLibre の `padding` はカメラの注視点をずらすもので、
   * `top` に画面高の 42% を入れると注視点は画面高さ 71% の位置に来る。
   * Google マップのように前方の道路が見える位置になる。
   */
  // PiP (小窓) 中かどうか。小窓では画面が小さいため、
  // 現在地を中央寄りに置き、ズームも少し引きで見せる。
  const isPipWindow = useIsPipWindow();

  const navigationPadding = useMemo(() => {
    // PiP 中はバナーとボトムバーが小さいので、注視点はほぼ中央でよい。
    if (isPipWindow) {
      return { top: Math.round(screenHeight * 0.18), right: 0, bottom: 0, left: 0 };
    }
    const top = Math.round(screenHeight * CAMERA.navigationFollowTopPaddingRatio);
    return { top, right: 0, bottom: 0, left: 0 };
  }, [screenHeight, isPipWindow]);

  const mode = useAppStore((state) => state.mode);
  const origin = useAppStore((state) => state.origin);
  const destination = useAppStore((state) => state.destination);
  const spotResults = useAppStore((state) => state.spotResults);
  const selectedSpotIndex = useAppStore((state) => state.selectedSpotIndex);
  const isCameraFollowing = useAppStore((state) => state.isCameraFollowing);
  /** ナビ中カメラを進行方向アップにするか (コンパスボタンで切替、v2.1.4)。 */
  const navHeadingUp = useAppStore((state) => state.navHeadingUp);
  const isDemoMode = useAppStore((state) => state.isDemoMode);
  /** 長押しして場所を探している最中かどうか。 */
  const placeLookupLoading = useAppStore((state) => state.placeLookupLoading);
  /**
   * 走破マップ (過去のライドログ軌跡) のオーバーレイ。
   *
   * トグル ON で地図が見えているあいだだけ出す。ナビ中・到着画面では
   * 案内の邪魔になるので自動で隠す (設定は保持される)。
   * データはトグル ON 時 / ライド更新時にだけ読み込まれる
   * (`useRideTracksOverlay` 内で useMemo)。
   */
  const showRideTracks = useAppStore((state) => state.showRideTracks);
  const rideTracksData = useRideTracksOverlay();
  const rideTracksVisible =
    showRideTracks &&
    rideTracksData != null &&
    mode !== 'navigating' &&
    mode !== 'arrived';
  /** 実測の GPS 位置。 */
  const position = useLocationStore((state) => state.position);
  /**
   * いま地図へ出す現在地。
   *
   * デモ走行中は疑似位置、ナビ中も生の GPS 座標のまま
   * (v2.1.3: 車道スナップ廃止。滑らかさは smoothPosition の補間に任せる)。
   * **進行方向 (bearing) を含まない**軽量フックを使う
   * (`useSnappedCoordinate`)。bearing はコンパスに依存するため、
   * 通常の `useSnappedPosition` をここで購読すると地図全体が
   * コンパス更新 (最大 10fps) のたびに再レンダリングされてしまう。
   * 進行方向はリーフの `SmoothPositionFeeder` がストアへ流し込む。
   */
  const currentPosition = useSnappedCoordinate();
  /**
   * 検索スポットピンを出す画面かどうか。
   *
   * ルート候補表示中 (経路確認シート) とナビ中は、出発地・経由地・目的地
   * 以外の検索ピンが案内の邪魔になるため隠す。検索や地図閲覧に戻ると
   * 再び表示される (spotResults 自体は保持したまま)。
   */
  const spotPinsVisible = mode !== 'route_select' && mode !== 'navigating';
  /** デモ走行中の疑似位置。 */
  const demoPosition = useLocationStore((state) => state.demoPosition);
  const positionSource = useLocationStore((state) => state.positionSource);
  const permission = useLocationStore((state) => state.permission);
  const locationPhase = useLocationStore((state) => state.phase);

  /**
   * 現在地マーカーへ渡す座標。
   *
   * デモ走行中は疑似位置をそのまま使う。
   * (実測の GPS 座標やルートへ吸着した結果と混ぜると、
   *  マーカーがデモの位置とずれて地図の上に見えなくなるため)
   */
  const markerPosition = isDemoMode && demoPosition ? demoPosition : currentPosition;

  /**
   * 現在地アイコンの見た目。
   *
   * ルート案内中 (実走行・デモ走行) は矢じり型のシェブロン、
   * それ以外は淡い外周 + 丸 + ナビ矢印。
   */
  const markerVariant: CurrentLocationMarkerVariant =
    mode === 'navigating' || mode === 'arrived' ? 'navigating' : 'normal';

  const routePlan = useActiveRoutePlan();
  const selectedRoute = useSelectedRoute();
  /**
   * ルート線を出す画面かどうか。
   *
   * 目的地詳細画面では所要時間の計算だけ行い、
   * 「どの道で行くか」はルート選択画面に任せる。
   */
  const showsRoute =
    mode === 'route_select' || mode === 'navigating' || mode === 'arrived';
  const routeOptions = useMemo(
    () => (showsRoute ? routeOptionsOf(routePlan) : []),
    [routePlan, showsRoute],
  );
  const travelMode = useAppStore((state) => state.travelMode);
  const selectedRouteIndexes = useAppStore((state) => state.selectedRouteIndexes);
  /** ルート方針。「安心」のときは選択ルートを緑で描く。 */
  const routePolicy = useAppStore((state) => state.routePolicy);
  /** 経由地。ルート選択画面で番号ピンを置く。 */
  const waypoints = useAppStore((state) => state.waypoints);
  const selectedIndex = useMemo(() => {
    if (routeOptions.length === 0) return 0;
    const index = selectedRouteIndexes[travelMode] ?? 0;
    return Math.max(0, Math.min(index, routeOptions.length - 1));
  }, [routeOptions, selectedRouteIndexes, travelMode]);

  /**
   * ルート系ソースのデータ版。ルート取得が完了した瞬間に変わる値で、
   * 「ソース追加 → レイヤー追加」の順序を JS 側で保証するために使う。
   *
   * ネイティブ (Android) では GeoJSONSource がスタイル取得のコールバック
   * 経由で非同期に追加されるのに対し、Layer は同期的に追加されるため、
   * **ルート取得直後の初回マウントでレイヤーがソース無しで先に追加され、
   * ルート線が描画されないことがある** (タブ操作で再取得 → 一度アンマウント
   * されて再マウントすると直る — 実機で観測された症状)。
   * そこでデータ版が変わったら一度レイヤーを外し、ネイティブのソース追加が
   * 収まった後に改めてマウントし直す (Web の shim は pending 機構で解決済み)。
   */
  const routeDataVersion = useMemo(() => {
    const line = routeOptions[selectedIndex]?.geometry;
    if (line == null || line.type !== 'LineString') return 'none';
    const coords = line.coordinates;
    const head = coords[0];
    const tail = coords[coords.length - 1];
    return `${coords.length}:${head?.[0]},${head?.[1]}:${tail?.[0]},${tail?.[1]}:${selectedIndex}`;
  }, [routeOptions, selectedIndex]);

  /** ルート系レイヤーをマウントしてよいか (上のデータ版が落ち着いてから)。 */
  const [routeLayersReady, setRouteLayersReady] = useState(false);

  useEffect(() => {
    // 同期 setState 回避のため、どちらの分岐もタイマー越しに更新する。
    if (routeDataVersion === 'none') {
      const timer = setTimeout(() => {
        setRouteLayersReady(false);
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    }
    // ソースのネイティブ追加が完了してからレイヤーを載せる。
    const timer = setTimeout(() => {
      setRouteLayersReady(true);
    }, 60);
    return () => {
      clearTimeout(timer);
    };
  }, [routeDataVersion]);

  /**
   * 地図の見た目は OS の配色設定に完全に追従させる。
   *
   * ライトは `liberty`、ダークは `dark` のスタイルを使う。
   */
  const mapTheme: MapStyleTheme = themeName;

  /**
   * 日本語名を表示するように調整した地図スタイル。
   *
   * MapLibre v11 には実行時のスタイル変更 API がないため、
   * スタイル JSON を取得して書き換え、JSON 文字列として渡す。
   */
  const [mapStyle, setMapStyle] = useState<string | null>(null);
  /**
   * 道路 (transportation) のベクタータイルソース ID。
   *
   * 歩道・自転車道の強調レイヤーがスタイル内のソースを参照するのに使う。
   * スタイルの取得に失敗した (URL を直接使う) ときは null になり、
   * 強調レイヤーは出ない (落ちない)。
   */
  const [vectorSourceId, setVectorSourceId] = useState<string | null>(null);
  /** ヒルシェードの差し込み位置 (最初の道路系レイヤーの ID)。 */
  const [hillshadeBeforeLayerId, setHillshadeBeforeLayerId] = useState<string | null>(null);
  /** 最初のラベル (symbol) レイヤー ID (3D 建物の beforeId)。 */
  const [firstLabelLayerId, setFirstLabelLayerId] = useState<string | null>(null);
  /** 取得済みのスタイルがどのテーマのものか。 */
  const [loadedTheme, setLoadedTheme] = useState<MapStyleTheme | null>(null);
  /** 現在のテーマのスタイルが揃っているか。 */
  const styleReady = loadedTheme === mapTheme;

  /**
   * 地図の回転角 (degrees, 0 = 北)。
   *
   * ヘディングアップ (ナビ中は地図が進行方向へ回転する) のとき、
   * 現在地マーカーの矢印は「画面上の向き」= `bearing - mapHeading` へ
   * 回転させないと、地図の回転と二重に回ってずれてしまう。
   *
   * `onRegionIsChanging` の `bearing` から取得する
   * (ネイティブの `ViewStateChangeEvent` が `bearing` を返す)。
   *
   * かつてはこの state (`useState`) で持っていたが、それだと地図を
   * 回しているあいだ毎フレームで全画面地図が再レンダリングされ、
   * ドラッグ操作に引っかかっていた。そこで回転角は
   * `utils/cameraHeading` の外部ストアへ移し、**このコンポーネントは
   * 再レンダリングされない**。購読するのは現在地マーカーだけ。
   */
  const [mapHeadingTheme, setMapHeadingTheme] = useState(mapTheme);
  if (mapHeadingTheme !== mapTheme) {
    // テーマが変わると地図を作り直す (north-up で始まる) ため、
    // 回転角も 0 へ戻す。React の「props が変わったら state を
    // 調整する」パターンで、レンダー中に前のテーマを検出してリセットする。
    setMapHeadingTheme(mapTheme);
    resetCameraHeading();
  }

  /**
   * カメラを現在地へ寄せたときの位置と、その由来。
   * キャッシュ位置 (lastKnown) から実測位置へ更新されたときに限り、
   * 大きくずれていた場合だけ一度だけ追従し直す。
   */
  const centeredHomeRef = useRef<{ coordinate: Coordinate; source: PositionSource } | null>(null);
  /**
   * 現在地マーカーの最新の進行方向 (degrees, 0 = 北)。
   *
   * `<SmoothPositionFeeder />` が随時更新する。カメラの effect は
   * 位置が変わったときにこの最新値を読む (依存に入れないので、
   * コンパス更新で effect を再実行しない)。
   */
  const markerBearingRef = useRef(0);
  const fittedRouteKeyRef = useRef<string | null>(null);
  /** 直前にカメラへ適用した位置・方位。差分が小さい更新を間引くために使う。 */
  const lastCameraTargetRef = useRef<{ latitude: number; longitude: number; bearing: number } | null>(
    null,
  );

  // テーマに対応するスタイルを取得する。
  //
  // MapLibre v11 は実行時にスタイルを切り替えるとソースだけが読み直され、
  // レイヤーが消える。そのため <Map> の key をテーマを変えて作り直す。
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const bundle = await loadTunedMapStyle(mapTheme);
        if (cancelled) return;
        setMapStyle(bundle.style);
        setVectorSourceId(bundle.vectorSourceId);
        setHillshadeBeforeLayerId(bundle.hillshadeBeforeLayerId);
        setFirstLabelLayerId(bundle.firstLabelLayerId);
      } catch (error) {
        if (cancelled) return;
        console.warn('[MapStyle] 調整済みスタイルを取得できませんでした。既知の URL を使います。', error);
        setMapStyle(null);
        setVectorSourceId(null);
      } finally {
        if (!cancelled) setLoadedTheme(mapTheme);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mapTheme]);

  const focusCurrentLocation = useCallback(() => {
    const state = useLocationStore.getState();
    // デモ走行中なら疑似位置へ戻す。
    const raw = state.demoPosition ?? state.position;
    if (!raw) return;

    // 追従を再開してからカメラを動かさないと、ナビ中の自動追従に
    // すぐ戻ってしまい、自分でスクロールした意味がなくなる。
    useAppStore.getState().setCameraFollowing(true);

    const isNavigating = useAppStore.getState().mode === 'navigating';
    // ナビ中はルートへ吸着した座標へ寄せる。
    // (生の GPS 座標だと道路から少しずれるため)
    const current = isNavigating ? currentPosition : raw;

    cameraRef.current?.easeTo({
      center: [current.longitude, current.latitude],
      zoom: isNavigating
        ? isPipWindow
          ? CAMERA.navigationZoomPip
          : CAMERA.navigationZoom
        : CAMERA.homeZoom,
      pitch: isNavigating ? (isPipWindow ? 0 : CAMERA.navigationPitch) : 0,
      // 進行方向はスムーザー (SmoothPositionFeeder) が更新している最新値。
      // 北固定 (navHeadingUp = false) のときは真北を保つ (v2.1.4)。
      bearing:
        isNavigating && useAppStore.getState().navHeadingUp
          ? markerBearingRef.current
          : 0,
      // ナビ中は現在地マーカーを画面下寄りに置く。
      ...(isNavigating ? { padding: navigationPadding } : {}),
      duration: 600,
      easing: CAMERA.followEasing,
    });
  }, [navigationPadding, isPipWindow, currentPosition, markerBearingRef]);

  /**
   * ナビ開始 (実走行・デモ走行) の瞬間にカメラ追従を ON にする。
   *
   * ルート全体俯瞰やスポットフォーカスで追従が切れていても、
   * 「ナビ開始」「デモ走行」を押したら必ず追従から始める。
   * `focusCurrentLocation()` は追従 ON + ナビ用ズーム / 傾きで
   * 現在地 (デモ走行中は開始地点) へ寄せる。位置がまだ無いときは
   * 何もしない (安全) ので、位置が来たあとの通常の追従 effect に任せる。
   * ユーザーがドラッグしたときだけ追従が解除され、
   * 右側の「現在地に戻る」ボタンで再開する (既存の挙動)。
   */
  const wasNavigatingRef = useRef(false);
  useEffect(() => {
    const isNavigatingNow = mode === 'navigating';
    const was = wasNavigatingRef.current;
    wasNavigatingRef.current = isNavigatingNow;
    if (!isNavigatingNow || was) return;
    focusCurrentLocation();
  }, [mode, focusCurrentLocation]);

  /**
   * いま地図の中心座標を返す。
   *
   * MapLibre の `getCenter()` は Promise を返すので、
   * 呼び出し側は await する。
   */
  const getMapCenter = useCallback(async (): Promise<Coordinate | null> => {
    if (!mapRef.current) return null;
    try {
      // [経度, 緯度] の順で返ってくる。
      const center = await mapRef.current.getCenter();
      return { longitude: center[0], latitude: center[1] };
    } catch {
      return null;
    }
  }, []);

  /**
   * ナビ中の「ルート全体俯瞰」。
   *
   * スタート〜ゴール (+ 現在地) がすべて画面に収まるように
   * ズームアウトする。追従をいったん止めておかないと、
   * 次の位置更新 (1 秒後) で自動追従に戻ってしまうため、
   * まず `isCameraFollowing` を切ってから動かす。
   * 追従へ戻すときは `focusCurrentLocation()` を呼ぶ。
   */
  const showRouteOverview = useCallback(() => {
    useAppStore.getState().setCameraFollowing(false);

    // ルート座標 (+ 現在地) から有効な緯度経度だけを抽出する。
    // 無効座標 ([0, 0] / NaN) が混ざると bbox が崩れて地球規模の
    // ズームアウトになるため、boundsOf 側でも除外済みだが
    // ここでも確実に落とす。
    const coordinates: [number, number][] = [
      ...(selectedRoute?.geometry.coordinates ?? []),
    ];
    if (currentPosition) {
      coordinates.push([currentPosition.longitude, currentPosition.latitude]);
    }
    const valid = validMapCoordinates(coordinates);
    if (valid.length === 0) return;

    cameraRef.current?.fitBounds(boundsOf(valid), {
      // 上パネル + 下ステータスカードの高さぶんを空けて
      // ルート全体が画面中央に収まるようにする。
      padding: CAMERA.routeOverviewPadding,
      // 全体表示では必ず真北・水平へリセットする (向きズレ防止)。
      bearing: 0,
      pitch: 0,
      duration: 900,
    });
  }, [selectedRoute, currentPosition]);

  /**
   * 地図の回転が変わったら状態を更新する。
   *
   * 実際の回転角はネイティブ側のであり、
   * `easeTo` のアニメーション中も `onRegionIsChanging` が届くため
   * カメラが回っているあいだもマーカーが追従する。
   *
   * `onRegionDidChange` ではなく `onRegionIsChanging` を使う理由:
   * `did` はアニメーションが終わった後にしか呼ばれないため、
   * ヘディングアップの回転中はマーカーが一周前の地図の向きを
   * 向き続けてしまう。`is` は回転の途中でも通知くれるため
   * 矢印と地図の回転が常に同期する。
   *
   * 1 度未満の変化は無視する (無駄な再描画を避けるため)。
   */
  // --- 「地図上で場所を選ぶ」モード (出発地指定) ---------------------------
  const originMapPickMode = useAppStore((state) => state.originMapPickMode);
  const [pickTarget, setPickTarget] = useState<SearchResult | null>(null);
  const [pickLoading, setPickLoading] = useState(false);
  const pickDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pickAbortRef = useRef<AbortController | null>(null);

  /**
   * 画面中央 (地図の中心) の場所を引く。
   *
   * 既存の POI・逆ジオコーディング (`lookupPlaceAt` — 地図タイルの
   * POI 名 → Foursquare → Overpass → 住所) をそのまま再利用する。
   */
  const resolvePickTarget = useCallback(async () => {
    const controller = new AbortController();
    try {
      const center = await mapRef.current?.getCenter();
      if (!center) return;
      const coordinate: Coordinate = { latitude: center[1], longitude: center[0] };
      pickAbortRef.current?.abort();
      pickAbortRef.current = controller;
      setPickLoading(true);
      const place = await lookupPlaceAt(coordinate, controller.signal);
      if (controller.signal.aborted) return;
      setPickTarget(place);
      setPickLoading(false);
    } catch {
      if (controller.signal.aborted) return;
      setPickLoading(false);
    }
  }, []);

  // モードに入ったらすぐ 1 回引く (地図を動かさなくても候補が出る)。
  // 逆引きは setTimeout のコールバックで走らせる (effect 本体内の
  // 同期 setState による cascading render を避けるため)。
  // モードを抜けたら状態を全部片付ける (cleanup で実行)。
  useEffect(() => {
    if (!originMapPickMode) return;
    const initialTimer = setTimeout(() => {
      void resolvePickTarget();
    }, 0);
    return () => {
      clearTimeout(initialTimer);
      if (pickDebounceRef.current != null) {
        clearTimeout(pickDebounceRef.current);
        pickDebounceRef.current = null;
      }
      pickAbortRef.current?.abort();
      // setState を effect の同期実行内で呼ぶと cascading render に
      // なるため、マイクロタスクへ逃がす (画面上の差は無い)。
      queueMicrotask(() => {
        setPickTarget(null);
        setPickLoading(false);
      });
    };
  }, [originMapPickMode, resolvePickTarget]);

  const handleRegionIsChanging = useCallback((event: { nativeEvent: ViewStateChangeEvent }) => {
    // 「地図上で場所を選ぶ」モード: 地図の移動が止まったら
    // 画面中央の場所を逆引きする (最後の変化から 700ms 後)。
    if (useAppStore.getState().originMapPickMode) {
      if (pickDebounceRef.current != null) clearTimeout(pickDebounceRef.current);
      pickDebounceRef.current = setTimeout(() => {
        pickDebounceRef.current = null;
        void resolvePickTarget();
      }, 700);
    }

    const bearing = event?.nativeEvent?.bearing;
    if (typeof bearing !== 'number' || !Number.isFinite(bearing)) return;

    // React state ではなく外部ストアへ書き込む。
    // これならこのコンポーネント (全画面地図) は再レンダリングされず、
    // 購読している現在地マーカーだけが動く。
    // setCameraHeading 内で 1 度未満の変化は間引かれる。
    setCameraHeading(bearing);
  }, [resolvePickTarget]);

  /**
   * 指定座標へカメラを滑らかに移動する。
   *
   * スポット検索 (クイックカテゴリ / ルート沿い) で
   * ミニカードをスワイプしたときに、選択中のスポットへ地図を寄せる。
   * 追従中のときは一度追従を切る (すぐ戻されないように)。
   *
   * `padding` には MapLibre 公式のビューポートパディングをそのまま
   * 渡す (例: ボトムシートの高さぶん bottom を確保)。**center には
   * スポットの緯度経度をそのまま**渡し、自前の座標ずらし計算は
   * 行わない — パディングによって実効中心がずれ、ズームレベルに
   * 関係なくピンが「見えている地図領域の中央」に収まる。
   */
  const focusCoordinate = useCallback(
    (coordinate: Coordinate, options?: { padding?: ViewPadding }) => {
      useAppStore.getState().setCameraFollowing(false);
      cameraRef.current?.easeTo({
        center: [coordinate.longitude, coordinate.latitude],
        zoom: Math.max(CAMERA.homeZoom, 15.5),
        pitch: 0,
        bearing: 0,
        padding: options?.padding,
        duration: 600,
        easing: CAMERA.followEasing,
      });
    },
    [],
  );

  /**
   * コンパスボタン用: 地図の向きを真北・水平へ滑らかに戻す。
   * (Apple Maps のコンパスボタンと同じ挙動)
   *
   * ネイティブの `easeTo` は center 必須のため、現在の地図中心を
   * 取ってから回転・傾きだけを変える (位置は動かさない)。
   */
  const resetNorth = useCallback(() => {
    const camera = cameraRef.current;
    if (!camera) return;
    void (mapRef.current
      ?.getCenter()
      .then(([lng, lat]) => {
        camera.easeTo({
          center: [lng, lat],
          bearing: 0,
          pitch: 0,
          duration: 450,
          easing: CAMERA.followEasing,
        });
      })
      .catch(() => {
        // 中心が取れないときは Web shim の easeTo (center 不要) を試す。
        (camera as unknown as { easeTo?: (options: Record<string, unknown>) => void }).easeTo?.({
          bearing: 0,
          pitch: 0,
          duration: 450,
        });
      }));
  }, []);

  const controls = useMemo<MapControls>(
    () => ({
      focusCurrentLocation,
      showRouteOverview,
      isCameraFollowing,
      getMapCenter,
      focusCoordinate,
      resetNorth,
    }),
    [focusCurrentLocation, showRouteOverview, isCameraFollowing, getMapCenter, focusCoordinate, resetNorth],
  );

  /**
   * ユーザーが地図を手動でスクロールしたときの処理。
   *
   * `userInteraction` が true かつ `animated` が false のときだけが
   * ネイティブの `USER_GESTURE` (reason = 1) で、
   * 自分たちの `easeTo` / `fitBounds` は reason = 2 (DEVELOPER_ANIMATION) なので
   * `animated` が true になる。タイミングの推測なしで判別できる。
   */
  const handleRegionWillChange = useCallback((event: { nativeEvent: ViewStateChangeEvent }) => {
    const { userInteraction, animated } = event.nativeEvent;
    if (!userInteraction || animated) return;
    useAppStore.getState().setCameraFollowing(false);
  }, []);

  /**
   * 進行中の長押し検索を打ち切るためのコントローラ。
   */
  const longPressAbortRef = useRef<AbortController | null>(null);

  /**
   * 地図を長押ししたときの処理。
   *
   * ルート選択画面では、長押しした地点を経由地として追加する
   * (場所の照会は行わない)。
   *
   * ホーム画面では Foursquare Places API で半径 35m の最も近い施設を探し、
   * 無ければ Overpass (半径 30m) の建物名 → 逆ジオコーディングの住所で
   * 「建物名または住所」を特定して、目的地詳細シートへ開く。
   *
   * それ以外の画面では行わない (ナビ中などにルート状態を持ち越さないため)。
   */
  /**
   * タップ位置の周辺 (半径 20px) から、地図タイルに描画されている
   * 施設名・建物名 (POI) を直接引き抜く。
   *
   * MapLibre の `queryRenderedFeatures` をネイティブ / Web ともに
   * 使用する。失敗しても長押し処理を止めない (null を返す)。
   */
  const queryPoiNameAt = useCallback(
    async (pixel: { x: number; y: number }): Promise<string | null> => {
      try {
        const map = mapRef.current;
        if (!map) return null;
        const r = POI_NAME_QUERY_RADIUS_PX;
        const features = await map.queryRenderedFeatures(
          [
            [pixel.x - r, pixel.y - r],
            [pixel.x + r, pixel.y + r],
          ],
          {},
        );
        if (!Array.isArray(features)) return null;
        return extractPoiNameFromFeatures(features);
      } catch {
        return null;
      }
    },
    [],
  );

  const handleLongPress = useCallback((event: { nativeEvent: PressEvent }) => {
    // ルート選択画面: 長押し地点を経由地に追加する。
    if (useAppStore.getState().mode === 'route_select') {
      const coordinate = readLngLat(event?.nativeEvent?.lngLat);
      if (!coordinate) return;

      const store = useAppStore.getState();
      const number = store.waypoints.length + 1;
      store.addWaypoint({
        id: `waypoint-${Date.now()}`,
        name: `経由地 ${number}`,
        address: '',
        latitude: coordinate.latitude,
        longitude: coordinate.longitude,
      });
      useToastStore.getState().show(`経由地 ${number} を追加しました`);
      return;
    }

    // ホーム画面以外では何もしない。
    if (useAppStore.getState().mode !== 'home') return;

    const coordinate = readLngLat(event?.nativeEvent?.lngLat);
    if (!coordinate) return;

    // すでに調べている最中なら、新しい調べ直しはしない。
    if (useAppStore.getState().placeLookupLoading) return;

    // 前の調べが残っていたら打ち切る。
    longPressAbortRef.current?.abort();

    const controller = new AbortController();
    longPressAbortRef.current = controller;

    useAppStore.getState().setPlaceLookupLoading(true);

    void (async () => {
      try {
        // 1. 地図タイルに描画中の POI 名を直接引く (最優先・オフラインでも可)。
        const pixel = readPixelPoint(event?.nativeEvent?.point);
        const tileName = pixel ? await queryPoiNameAt(pixel) : null;

        // 2. Foursquare / Overpass (半径 30m) / 逆ジオコーディングで補完。
        const place = await lookupPlaceAt(
          coordinate,
          controller.signal,
          tileName ?? undefined,
        );
        if (controller.signal.aborted) return;

        // 長押しした地点を目的地詳細シートへ開く。
        useAppStore.getState().openPlaceDetail(place);
      } catch {
        if (!controller.signal.aborted) {
          useToastStore.getState().show('場所を見つけられませんでした');
        }
      } finally {
        if (!controller.signal.aborted) {
          useAppStore.getState().setPlaceLookupLoading(false);
        }
      }
    })();
  }, [queryPoiNameAt]);

  /**
   * 地図の押下 (タップ): 代替ルートのラインをタップしたら選択を切り替える。
   *
   * 押下位置に重なった地物 (`features`) から代替ルートのライン
   * (`route-N-line`) を探す。バッジのタップと同じ `selectRoute` を
   * 使うので、シートの所要時間・高低差グラフも一緒に切り替わる。
   */
  // コースプランナー (v2.0.0) の状態 (モードが course_planner のときだけ使う)。
  const courseWaypoints = useCoursePlannerStore((state) => state.waypoints);
  const courseRoute = useCoursePlannerStore((state) => state.route);

  /** コース線の塗り (アクセント色・太め)。 */
  const courseRouteLinePaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': palette.accent,
      'line-width': 5,
      'line-opacity': 0.9,
    }),
    [palette],
  );

  const handleMapPress = useCallback(
    (event: { nativeEvent: PressEvent | PressEventWithFeatures }) => {
      // コースプランナー (v2.0.0): 地図タップでウェイポイントを追加する。
      // (ルート候補のタップ選択より優先 — コース作成中はルート線を出さない)
      if (useAppStore.getState().mode === 'course_planner') {
        const coordinate = readLngLat(
          (event.nativeEvent as { lngLat?: unknown }).lngLat,
        );
        if (coordinate != null) {
          void useCoursePlannerStore.getState().addWaypoint(coordinate);
        }
        return;
      }
      const features =
        'features' in event.nativeEvent ? event.nativeEvent.features : [];
      if (!Array.isArray(features) || features.length === 0) return;
      for (const feature of features) {
        const layerId = String(
          (feature as { layer?: { id?: unknown } })?.layer?.id ?? '',
        );
        const match = /^route-(\d+)-line$/.exec(layerId);
        if (!match) continue;
        const index = Number(match[1]);
        const state = useAppStore.getState();
        if (index === state.selectedRouteIndexes[state.travelMode]) continue;
        state.selectRoute(index);
        return;
      }
    },
    [],
  );

  // 地図から離れたら、進行中の長押し検索を打ち切る。
  useEffect(() => {
    return () => {
      longPressAbortRef.current?.abort();
    };
  }, []);

  // ホーム画面: 現在地取得後に一度だけカメラを現在地へ寄せる。
  //
  // 最初に得られるのはキャッシュ位置 (lastKnown) のことがあるため、実測位置が
  // 届いた時点で大きくずれていた場合のみ、一度だけ追従し直す。
  useEffect(() => {
    if (mode !== 'home' || !position) return;
    // 地図がまだマウントされていない間はカメラを操作できない。
    if (!cameraRef.current) return;

    const centered = centeredHomeRef.current;

    if (!centered) {
      centeredHomeRef.current = { coordinate: position, source: positionSource };
      cameraRef.current?.easeTo({
        center: [position.longitude, position.latitude],
        zoom: CAMERA.homeZoom,
        duration: 700,
      });
      return;
    }

    if (centered.source === 'lastKnown' && positionSource !== 'lastKnown') {
      const moved = haversine(centered.coordinate, position);
      if (moved > STALE_POSITION_THRESHOLD_M) {
        centeredHomeRef.current = { coordinate: position, source: positionSource };
        cameraRef.current?.easeTo({
          center: [position.longitude, position.latitude],
          zoom: CAMERA.homeZoom,
          duration: 700,
        });
      }
    }
  }, [mode, position, positionSource, styleReady]);

  // ルート未設定の通常画面 (ホーム・検索) でも現在地を追従する。
  //
  // 起動直後から追従が有効で、位置更新のたびにカメラが動く。
  // ユーザーが指で地図をパンしたときは `isCameraFollowing` が false になり、
  // 右下の現在地ボタンで追従へ戻る。
  useEffect(() => {
    if (mode !== 'home' && mode !== 'searching') return;
    if (!isCameraFollowing) return;
    if (!currentPosition) return;
    if (!cameraRef.current) return;

    cameraRef.current.easeTo({
      center: [currentPosition.longitude, currentPosition.latitude],
      zoom: CAMERA.homeZoom,
      duration: CAMERA.navigationFollowDuration,
      easing: CAMERA.followEasing,
    });
  }, [mode, currentPosition, isCameraFollowing, styleReady]);

  // ルート選択画面: ルート全体 (+ ピン) が収まるようにカメラを調整する。
  useEffect(() => {
    if (mode !== 'route_select' || !selectedRoute) return;
    if (!cameraRef.current) return;

    const coordinates = selectedRoute.geometry.coordinates;
    if (validMapCoordinates(coordinates).length === 0) return;

    const key = `${mapTheme}-${travelMode}-${selectedIndex}-${selectedRoute.distance.toFixed(1)}-${coordinates.length}`;
    if (fittedRouteKeyRef.current === key) return;
    fittedRouteKeyRef.current = key;

    cameraRef.current?.fitBounds(boundsOf(coordinates), {
      padding: CAMERA.routeOverviewPadding,
      // ルート表示の初期フィットも必ず真北・水平 (向きズレ防止)。
      bearing: 0,
      pitch: 0,
      duration: 900,
    });
  }, [mode, selectedRoute, selectedIndex, travelMode, mapTheme, styleReady]);

  // ルートが変わったら fit のキーをリセットする。
  useEffect(() => {
    if (!selectedRoute) {
      fittedRouteKeyRef.current = null;
    }
  }, [selectedRoute]);

  // 目的地詳細画面: 目的地のピンへカメラを寄せる。
  //
  // 下部シートに隠れないように、下側へ余白を取って表示する。
  useEffect(() => {
    if (mode !== 'place_detail' || !destination) return;
    if (!cameraRef.current) return;

    cameraRef.current.easeTo({
      center: [destination.longitude, destination.latitude],
      zoom: CAMERA.placeDetailZoom,
      padding: CAMERA.placeDetailPadding,
      duration: 700,
    });
  }, [mode, destination, styleReady]);

  // 到着画面: 目的地のピンとルート線を下部シートの上に残す。
  useEffect(() => {
    if (mode !== 'arrived' || !destination) return;
    if (!cameraRef.current) return;

    cameraRef.current.easeTo({
      center: [destination.longitude, destination.latitude],
      zoom: CAMERA.placeDetailZoom,
      padding: CAMERA.arrivedPadding,
      duration: 800,
    });
  }, [mode, destination, styleReady]);

  // ナビ中: 現在地に追従し、進行方向に合わせて回転 + 傾ける。
  //
  // 位置更新 (1 秒ごと) のたびに等速 (linear) で 950ms かけて動かすので、
  // GPS の更新間隔がそのままカメラの動きの切れ目にならず、
  // 途切れなく滑らかに追従する。
  //
  // 回転の目標は **SmoothPositionFeeder が流し込む単一の方位**
  // (v2.1.4: 5.0km/h 以上のときだけ平滑化した GPS 移動方位に追従し、
  //  低速・停止中は直前の向きをロック。磁気コンパスは使わない)。
  // コンパスボタンで「北固定」に切り替えたときは bearing 0 を保つ。
  //
  // ユーザーが地図を手動でスクロールしたときは追従を止め、
  // 勝手に現在地へ戻らないようにする。
  useEffect(() => {
    if (mode !== 'navigating' || !currentPosition) return;
    if (!isCameraFollowing) return;

    // 進行方向は SmoothPositionFeeder が随時更新している最新値
    // (ref なので effect の依存に入れない = コンパス更新で
    //  この effect を再実行しない。次の位置更新のときに読めば十分)。
    const bearing = navHeadingUp ? markerBearingRef.current : 0;
    const last = lastCameraTargetRef.current;

    if (last) {
      const moved = haversine(
        { latitude: last.latitude, longitude: last.longitude },
        { latitude: currentPosition.latitude, longitude: currentPosition.longitude },
      );
      const rotated = Math.abs(((bearing - last.bearing + 540) % 360) - 180);
      if (moved < 2 && rotated < 3) return;
    }

    lastCameraTargetRef.current = {
      latitude: currentPosition.latitude,
      longitude: currentPosition.longitude,
      bearing,
    };

    cameraRef.current?.easeTo({
      center: [currentPosition.longitude, currentPosition.latitude],
      // 小窓では少し引きで見せる (小さい画面にズームしすぎると
      // 道路の全体像が見えず、曲がり角を逃しやすい)。
      zoom: isPipWindow ? CAMERA.navigationZoomPip : CAMERA.navigationZoom,
      bearing,
      // 小窓ではチルトを外す (縦長の小さな窓では 3D の意味が薄い)。
      pitch: isPipWindow ? 0 : CAMERA.navigationPitch,
      // 現在地マーカーは画面下寄りに置く (前方の道路が広く見える位置)。
      padding: navigationPadding,
      // 等速で 950ms かけて動かす。位置更新 (1 秒) とほぼ同じ長さなので、
      // 前の補間が終わる前に次の目標へ向かい、動きは途切れない。
      duration: CAMERA.navigationFollowDuration,
      easing: CAMERA.followEasing,
    });
  }, [
    mode,
    currentPosition,
    styleReady,
    isCameraFollowing,
    navHeadingUp,
    navigationPadding,
    isPipWindow,
    markerBearingRef,
  ]);

  /**
   * 現在地の目標位置・進行方向はリーフの `<SmoothPositionFeeder />`
   * (JSX の最後尾) が補間エンジンへ流し込む。
   *
   * 以前はここで `heading` (コンパス) と `useSnappedPosition` (bearing を
   * 含む) を購読していたため、コンパスが更新されるたび (最大 10fps) に
   * **全画面地図が再レンダリング**されていた。位置だけを購読する
   * このコンポーネントからは切り離し、高頻度の値は
   * 何も描画しない小さなリーフに閉じ込めている。
   */

  /**
   * デモ走行を終了したときは、実測の GPS 位置へカメラを戻す。
   *
   * 疑似位置のまま地図が最後の走行地点に残ると、

  /**
   * デモ走行を終了したときは、実測の GPS 位置へカメラを戻す。
   *
   * 疑似位置のまま地図が最後の走行地点に残ると、
   * 「現在地へ戻った」ように見えないため。
   */
  const wasDemoRef = useRef(false);
  useEffect(() => {
    const wasDemo = wasDemoRef.current;
    wasDemoRef.current = isDemoMode;
    if (!wasDemo || isDemoMode) return;
    // ナビ中はナビ用カメラが実測位置へ追従するのでここでは動かさない。
    if (mode === 'navigating') return;

    const real = useLocationStore.getState().position;
    if (!real || !cameraRef.current) return;

    lastCameraTargetRef.current = null;
    cameraRef.current.easeTo({
      center: [real.longitude, real.latitude],
      zoom: CAMERA.homeZoom,
      // ナビ中の傾きと方位も戻す (地図が斜めのまま残らないようにする)。
      pitch: 0,
      bearing: 0,
      duration: 400,
    });
  }, [isDemoMode, mode]);

  const originCoordinate = origin
    ? { longitude: origin.longitude, latitude: origin.latitude }
    : position;

  /** 目的地のピンを表示する画面かどうか。 */
  const showsDestination =
    mode === 'place_detail' ||
    mode === 'route_select' ||
    mode === 'navigating' ||
    mode === 'arrived';

  /**
   * 目的地ピンを立てる座標。
   *
   * ルートがあるときは「選択中ルートの終点」に刺す。検索で選んだ
   * 座標は道路から数十メートルずれることがあり、そのまま置くと
   * ルート線の終点からピンが浮いて見えるため。
   * ルートがまだない画面 (検索・場所詳細) では選択した場所の座標。
   */
  const destinationPin = useMemo(() => {
    const routeCoords = routeOptions[selectedIndex]?.geometry.coordinates;
    const endPoint = routeCoords?.[routeCoords.length - 1];
    if (endPoint) {
      return { longitude: endPoint[0], latitude: endPoint[1] };
    }
    return destination
      ? { longitude: destination.longitude, latitude: destination.latitude }
      : null;
  }, [routeOptions, selectedIndex, destination]);

  /**
   * 選択中ルートの所要時間バッジ (SymbolLayer 用)。
   *
   * 代替ルート側の所要時間は下の `alternateRouteBadges` (React マーカー、
   * 差分付きラベル) が担うため、SymbolLayer は選択中ルートの 1 枚だけを
   * 描く。以前は非選択ルートにも SymbolLayer バッジを出しており、
   * 代替ミニバッジ (例: 「19分 (+1分)」) と SymbolLayer バッジ
   * (例: 「18分」) が同じあたりに二重に表示されて重なる原因になっていた。
   *
   * **ルート選択画面 (プレビュー) だけ**で表示する。
   * ナビ中・到着画面では所要時間は上部バナーとステータスカードが
   * 担当するため、プレビュー用の「4分」バッジは出さない。
   */
  const badges = useMemo<RouteBadge[]>(() => {
    if (mode !== 'route_select') return [];
    // 自転車モードはリアル計算モデル (坂・曲がり角・信号待ち) の所要時間。
    const cruiseSpeedKmh = cyclingCruiseSpeedKmh(
      useSettingsStore.getState().settings.cyclingPace,
    );
    return routeOptions.flatMap((route, index) => {
      const ratio = ROUTE_BADGE_RATIOS[index % ROUTE_BADGE_RATIOS.length];
      const coordinate = coordinateAtRatio(route.geometry.coordinates, ratio);
      if (!coordinate) return [];
      // 選択中のメインルートは所要時間だけをくっきり表示する。
      const seconds = displayDurationFor(route, travelMode, cruiseSpeedKmh);
      return [{ label: formatRouteDuration(seconds), coordinate }];
    });
  }, [routeOptions, mode, travelMode]);

  /**
   * バッジを 2 つのレイヤーに分ける。
   *
   * - 選択中ではないバッジ (下のレイヤー)
   * - 選択中のバッジ (上のレイヤー)
   *
   * MapLibre の配置は上のレイヤーから行われ、上に配置されたものが
   * 衝突で優先される。したがって選択中のバッジは上のレイヤーに置き、
   * 重なっても消えないようにする。
   *
   * `icon-allow-overlap` / `text-allow-overlap` を false にしているため、
   * 同じレイヤーのバッジ同士が重なって表示されることはない。
   */
  const activeBadge = useMemo(() => {
    const badge = badges[selectedIndex];
    return badge ? [badge] : [];
  }, [badges, selectedIndex]);

  const activeBadgeData = useMemo(() => badgeFeatureCollection(activeBadge), [activeBadge]);

  const badgeImageNames = BADGE_IMAGE_NAMES[themeName];

  /** バッジの土台画像をスタイルに登録する。 */
  const badgeImages = useMemo(
    () => ({
      [badgeImageNames.idle]: BADGE_IMAGES[themeName].idle,
      [badgeImageNames.active]: BADGE_IMAGES[themeName].active,
    }),
    [badgeImageNames, themeName],
  );

  /**
   * 代替ルートのミニバッジ (所要時間 + 選択中ルートとの差分)。
   *
   * バッジを置く位置は **ルートインデックス共通の比率表**
   * (ROUTE_BADGE_RATIOS: 50% / 30% / 70% / …) で決める。選択中ルートの
   * バッジも同じ表を使うため、並走区間でもルート間で位置がずれる。
   *
   * さらに、すでに置いたバッジ (選択中バッジ含む) と一定距離
   * (BADGE_DEOVERAP_MIN_M) 未満しか離れないときは、自分のルート上で
   * 割合を ±0.1 刻みでずらして空いている場所を探す (自動オフセット)。
   * これで似た経路の吹き出しが同じ地点に固まって重なるのを防ぐ。
   * 候補が 2 本以上あるときだけ出し、ナビ中など (ルート選択画面以外)
   * では隠す。選択中のルートには置かない。
   */
  const alternateRouteBadges = useMemo(() => {
    if (mode !== 'route_select') return [];
    if (routeOptions.length < 2) return [];
    const selected = routeOptions[selectedIndex];
    if (!selected) return [];
    // 自転車モードはリアル計算モデル (坂・曲がり角・信号待ち) の所要時間。
    const cruiseSpeedKmh = cyclingCruiseSpeedKmh(
      useSettingsStore.getState().settings.cyclingPace,
    );

    /** 基準の割合から、ずらし候補 (0 / +0.1 / -0.1 / +0.2 / …) を作る。 */
    const ratioCandidates = (base: number): number[] => {
      const candidates = [base];
      for (let step = 1; step <= 4; step += 1) {
        const up = base + step * 0.1;
        const down = base - step * 0.1;
        if (up <= 0.88) candidates.push(up);
        if (down >= 0.12) candidates.push(down);
      }
      return candidates;
    };

    /** すでにバッジを置いた座標 (選択中バッジ + 置いた代替バッジ)。 */
    const placed: Coordinate[] = [];
    const activeRatio = ROUTE_BADGE_RATIOS[selectedIndex % ROUTE_BADGE_RATIOS.length];
    const activeCoordinate = coordinateAtRatio(selected.geometry.coordinates, activeRatio);
    if (activeCoordinate) placed.push(activeCoordinate);

    const badges: {
      routeIndex: number;
      label: string;
      longitude: number;
      latitude: number;
    }[] = [];

    routeOptions.forEach((route, index) => {
      if (index === selectedIndex) return;
      const base = ROUTE_BADGE_RATIOS[index % ROUTE_BADGE_RATIOS.length];

      // 基準位置から順に試し、置済みのバッジと十分離れた最初の位置を採用する。
      let coordinate: Coordinate | null = null;
      for (const ratio of ratioCandidates(base)) {
        const candidate = coordinateAtRatio(route.geometry.coordinates, ratio);
        if (!candidate) continue;
        const clear = placed.every(
          (point) => haversine(point, candidate) > BADGE_DEOVERAP_MIN_M,
        );
        if (clear) {
          coordinate = candidate;
          break;
        }
      }
      // どこにずらしても離れない (極端に短いルートなど) ときは基準位置に置く。
      coordinate = coordinate ?? coordinateAtRatio(route.geometry.coordinates, base);
      if (!coordinate) return;
      placed.push(coordinate);

      const seconds = displayDurationFor(route, travelMode, cruiseSpeedKmh);
      const selectedSeconds = displayDurationFor(
        selected,
        travelMode,
        cruiseSpeedKmh,
      );
      const diffSeconds = seconds - selectedSeconds;
      // 例: 「22分 (+4分)」「15分 (-3分)」 — 所要時間と差分を
      // コンパクトなカプセルバッジにまとめる。
      badges.push({
        routeIndex: index,
        label: `${formatRouteDuration(seconds)} (${formatRouteDurationDiff(diffSeconds)})`,
        longitude: coordinate.longitude,
        latitude: coordinate.latitude,
      });
    });
    return badges;
  }, [routeOptions, selectedIndex, mode, travelMode]);

  // --- 地図レイヤーの style オブジェクト ---------------------------------
  // 毎レンダリングで新しいオブジェクトを渡すと MapLibre 側で
  // スタイル更新 (ネイティブへの一連の set 呼び出し) が走ってしまうため、
  // 依存が変わらないかぎり同じオブジェクトを渡し続ける (useMemo)。
  /** 選択中ルートのバッジレイヤーの layout。 */
  const badgeActiveLayout = useMemo<SymbolLayerSpecification['layout']>(
    () => ({
      'icon-image': badgeImageNames.active,
      'icon-text-fit': 'width',
      'icon-text-fit-padding': BADGE_TEXT_FIT_PADDING,
      'icon-allow-overlap': false,
      'icon-ignore-placement': false,
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'text-field': ['get', 'label'],
      'text-font': BADGE_TEXT_FONT,
      'text-size': 12,
      'text-anchor': 'bottom',
      'text-offset': BADGE_TEXT_OFFSET,
      'icon-anchor': 'bottom',
      'icon-offset': [0, 0],
    }),
    [badgeImageNames],
  );
  const badgeActivePaint = useMemo<SymbolLayerSpecification['paint']>(
    () => ({ 'text-color': themeName === 'dark' ? '#EFF6FF' : palette.accentDark }),
    [themeName, palette],
  );
  // --- 検索結果の番号ピン (CircleLayer + SymbolLayer) ----------------------
  //
  /**
   * ルート線の paint (選択中 / 非選択の 2 種類を先に作って使い回す)。
   *
   * - 選択中: 方針が「安心 (safe)」なら緑、それ以外はテーマの main 色。幅 6。
   * - 非選択 (代替): 淡いグレー。幅 4.5・透過 0.75。
   *
   * 重なり順 (代替線 → 選択ルートの白ケーシング → 本線) は JSX 側で制御する。
   */
  const routeLinePaints = useMemo<LineLayerSpecification['paint'][]>(
    () =>
      routeOptions.map((_, index) =>
        index === selectedIndex
          ? {
              'line-color':
                routePolicy === 'safe'
                  ? SAFE_ROUTE_MAIN_COLOR[themeName]
                  : routeColors.main,
              'line-width': 6,
            }
          : {
              'line-color': '#94A3B8',
              'line-width': 4.5,
              'line-opacity': 0.75,
            },
      ),
    [routeOptions, selectedIndex, routePolicy, themeName, routeColors],
  );

  /** 選択中ルートの白い外枠 (ケーシング)。代替線の上・本線の下に重ねる。 */
  const selectedRouteCasingPaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': '#FFFFFF',
      'line-width': 8.5,
      'line-opacity': 0.9,
    }),
    [],
  );

  /** 走破マップの発光 (下地) ラインの paint。シアン/エメラルドの淡いネオン。 */
  const rideTrackGlowPaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': '#2DD4BF',
      'line-width': 10,
      'line-opacity': 0.18,
      'line-blur': 4,
    }),
    [],
  );

  /** 走破マップの本線の paint。細めのシアンでルート線の下に重ねる。 */
  const rideTrackLinePaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': themeName === 'dark' ? '#22D3EE' : '#0891B2',
      'line-width': 3.5,
      'line-opacity': 0.55,
    }),
    [themeName],
  );

  /**
   * 歩道・自転車道・河川敷遊歩道の強調表示。
   *
   * MapTiler / OpenFreeMap のベクタータイル (`transportation` レイヤー) から
   * 該当する道を抽出して描く実行時レイヤー。ズーム 14.5 以上で出す。
   *
   * - `class` が `pedestrian` (rail / transit / track は除外)
   * - または `subclass` が `footway` / `cycleway` / `pedestrian` / `path`
   *
   * 幹線道路のどちら側に歩道が通っているか、河川敷の道がどこへ
   * 繋がっているかを一目で分かるようにする。エメラルドグリーンの本線 +
   * 薄い白のアウトライン (下地) の 2 枚構成で、地図の文字を邪魔しない。
   * 自転車ルートが裏道・歩道を優先するようになったため、z14.5 から
   * 出してルート線の下でも歩道・自転車道の筋が読めるようにしている
   * (鉄道の線路は除外フィルタで緑に染まらない)。
   */
  const showSidewalks = useSettingsStore((state) => state.settings.showSidewalks);

  const sidewalkCasingPaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': '#FFFFFF',
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        // 自転車ルートが歩道・自転車道・裏道を積極的に通るようになったため、
        // z14.5 から早めに強調を出し、ルート線の下でも筋が読めるようにする。
        14.5,
        3.0,
        19,
        4.0,
      ],
      'line-opacity': 0.65,
    }),
    [],
  );

  const sidewalkLinePaint = useMemo<LineLayerSpecification['paint']>(
    () => ({
      'line-color': '#10B981',
      'line-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        14.5,
        2.2,
        19,
        3.0,
      ],
      'line-opacity': 0.9,
    }),
    [],
  );

  // ---------------------------------------------------------------------------
  // 3D 建物表示 (設定画面の「3D建物表示」スイッチ)
  // ---------------------------------------------------------------------------
  const showBuildings3D = useSettingsStore(
    (state) => state.settings.showBuildings3D,
  );
  // 3D 地形起伏・太陽影 (ヒルシェード + Web では立体隆起)。
  const showTerrain3D = useSettingsStore(
    (state) => state.settings.showTerrain3D,
  );

  /** 3D 建物の見た目 (テーマ別)。ライト = 半透明ライトグレー / ダーク = ダークグレー。 */
  const building3DPaint = useMemo<FillExtrusionLayerSpecification['paint']>(
    () => ({
      'fill-extrusion-color': themeName === 'dark' ? '#3A4353' : '#DCD7CE',
      // 高さは OSM タグの render_height (無ければ height、それも無ければ 6m)。
      'fill-extrusion-height': [
        'coalesce',
        ['get', 'render_height'],
        ['get', 'height'],
        6,
      ],
      'fill-extrusion-base': 0,
      // 自然な陰影: 垂直グラデーションで上ほど明るくする (下地の 2D 家枠と
      // 輪郭線が影と縁の役割を担う)。
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-opacity': 0.82,
    }),
    [themeName],
  );

  // 3D を OFF にした瞬間、意図しないチルトが残らないようピッチを 0 へ戻す。
  // (easeTo は center 必須なので現在の中心を取り直して渡す —
  //  既にピッチ 0 なら同じ値への移動なので何も起きない)
  useEffect(() => {
    if (showBuildings3D) return;
    let cancelled = false;
    void Promise.resolve()
      .then(async () => {
        const center = await mapRef.current?.getCenter();
        if (cancelled || center == null) return;
        cameraRef.current?.easeTo({
          center: [center[0], center[1]],
          pitch: 0,
          duration: 300,
        });
      })
      .catch(() => {
        // 中心取得の失敗は無視 (次に地図を動かせば自然に解消される)。
      });
    return () => {
      cancelled = true;
    };
  }, [showBuildings3D]);

  /**
   * 地図の初期位置。
   *
   * 現在地が取れたらその座標で地図を起動する (東京駅へ飛べない)。
   * 位置情報を取得できないときだけ東京駅をフォールバックに使う。
   */
  const canMountMap =
    position != null || permission === 'denied' || locationPhase === 'error';

  const initialCenter: [number, number] = position
    ? [position.longitude, position.latitude]
    : [DEFAULT_CENTER.longitude, DEFAULT_CENTER.latitude];
  const initialZoom = position ? CAMERA.homeZoom : DEFAULT_ZOOM;

  return (
    <MapControlsContext.Provider value={controls}>
      <View style={[styles.container, { backgroundColor: palette.mapBackdrop }]}>
        {styleReady && canMountMap ? (
          <>
          <Map
            // テーマが変わったら地図を作り直す (レイヤーが消えるのを防ぐため)。
            key={mapTheme}
            ref={mapRef}
            style={StyleSheet.absoluteFill}
            mapStyle={mapStyle ?? (mapTheme === 'dark' ? MAP_STYLE_DARK_URL : MAP_STYLE_URL)}
            attribution={false}
            logo={false}
            compass={false}
            scaleBar={false}
            // 3D 建物表示中だけ 2 本指チルト (ピッチ操作) を許可する。
            // 最大ピッチ 60° は MapLibre の既定値 (setMaxPitch の初期値)。
            touchPitch={showBuildings3D}
            onRegionWillChange={handleRegionWillChange}
            onRegionIsChanging={handleRegionIsChanging}
            onLongPress={handleLongPress}
            onPress={handleMapPress}
          >
            <Camera
              ref={cameraRef}
              initialViewState={{
                center: initialCenter,
                zoom: initialZoom,
              }}
              minZoom={3}
              maxZoom={19}
            />

            {/*
              バッジの土台画像。レイヤーが参照する前にスタイルへ登録する。
            */}
            <Images images={badgeImages} />

            {/*
              3D 地形起伏・太陽影 (設定「3D地形起伏・太陽影」が ON のときだけ)。
              標高 DEM から陰影起伏 (ヒルシェード) を描き、Web 版では地図自体を
              立体隆起させる。光の方向は現在地と現在時刻から計算した太陽の
              方位角 (1 分ごとに更新)。beforeId でラベルの下に差し込む。
            */}
            <TerrainLayers
              enabled={showTerrain3D}
              beforeId={hillshadeBeforeLayerId}
              isDark={mapTheme === 'dark'}
            />

            {/*
              3D 建物 (設定「3D建物表示」が ON のときだけ)。
              openmaptiles の `building` ソースレイヤーを fill-extrusion で
              立体化する。走破マップ・ルート線より下 (地図の下地側) に置き、
              案内の線は常に 3D 建物の上に見えるようにする。
              ピッチは最大 60° (MapLibre 既定) まで 2 本指で傾けられる。
            */}
            {showBuildings3D && vectorSourceId != null && (
              <Layer
                id="buildings-3d"
                type="fill-extrusion"
                source={vectorSourceId}
                source-layer="building"
                minzoom={14.5}
                // スタイル内の最初のラベル (symbol) レイヤーの直前に差し込み、
                // 3D 建物が地名・施設ラベル (およびピン) に被らないようにする。
                beforeId={firstLabelLayerId ?? undefined}
                paint={building3DPaint}
              />
            )}

            {/*
              歩道・自転車道・河川敷遊歩道の強調表示。
              スタイル内の道路ベクタータイル (`transportation`) を参照する
              実行時レイヤー。ズーム 14.5 以上で出る (minzoom)。
              一番下の実行時レイヤーとして置き、走破マップやルート線が
              上に重なるようにする (強調は地図の下地側)。
            */}
            {showSidewalks && vectorSourceId != null && (
              <>
                <Layer
                  id="sidewalk-highlight-casing"
                  type="line"
                  source={vectorSourceId}
                  source-layer="transportation"
                  minzoom={14.5}
                  filter={SIDEWALK_FILTER}
                  layout={SIDEWALK_LAYOUT}
                  paint={sidewalkCasingPaint}
                />
                <Layer
                  id="sidewalk-highlight-line"
                  type="line"
                  source={vectorSourceId}
                  source-layer="transportation"
                  minzoom={14.5}
                  filter={SIDEWALK_FILTER}
                  layout={SIDEWALK_LAYOUT}
                  paint={sidewalkLinePaint}
                />
              </>
            )}

            {/*
              走破マップ (過去のライドログの軌跡)。
              ルート線より先に描くことで、ナビのルート線が手前に来る。
              発光の下地ライン + 細めの本線の 2 枚構成。
            */}
            {rideTracksVisible && (
              <GeoJSONSource id="ride-tracks-overlay" data={rideTracksData}>
                <Layer
                  id="ride-tracks-glow"
                  type="line"
                  source="ride-tracks-overlay"
                  layout={ROUTE_LINE_LAYOUT}
                  paint={rideTrackGlowPaint}
                />
                <Layer
                  id="ride-tracks-line"
                  type="line"
                  source="ride-tracks-overlay"
                  layout={ROUTE_LINE_LAYOUT}
                  paint={rideTrackLinePaint}
                />
              </GeoJSONSource>
            )}

            {/*
              ルート線。まず代替 (非選択) ルートを淡いグレーで描き、
              その上に選択ルートの白い外枠 (ケーシング)、さらにその上に
              本線を重ねる。MapLibre のレイヤーは JSX の並び順で下から積まれる。
            */}
            {routeOptions.map((route, index) => {
              if (index === selectedIndex) return null;
              if (!routeLayersReady) return null;
              return (
                <GeoJSONSource key={`route-${index}`} id={`route-${index}`} data={route.geometry}>
                  <Layer
                    id={`route-${index}-line`}
                    type="line"
                    source={`route-${index}`}
                    layout={ROUTE_LINE_LAYOUT}
                    paint={routeLinePaints[index]}
                  />
                </GeoJSONSource>
              );
            })}

            {/*
              選択中ルート: 白い外枠 (ケーシング) + 本線の 2 枚構成。
              方針が「安心」のときは緑、それ以外はテーマの青で描く。
              ルート取得完了と同時に (タブを触らなくても) 即描画される
              (routeLayersReady がソース追加後にレイヤーを載せる)。
            */}
            {routeOptions[selectedIndex] && (
              <GeoJSONSource
                id="route-selected"
                data={routeOptions[selectedIndex].geometry}
              >
                {/* Fragment で囲まない: ネイティブ側が子に source prop を
                    注入するため、Fragment への注入で React の警告が出る
                    (Invalid prop 'source' supplied to 'React.Fragment')。
                    各 Layer を source の直接の子にする (v2.1.2)。 */}
                {routeLayersReady ? (
                  <Layer
                    id="route-selected-casing"
                    type="line"
                    source="route-selected"
                    layout={ROUTE_LINE_LAYOUT}
                    paint={selectedRouteCasingPaint}
                  />
                ) : null}
                {routeLayersReady ? (
                  <Layer
                    id="route-selected-line"
                    type="line"
                    source="route-selected"
                    layout={ROUTE_LINE_LAYOUT}
                    paint={routeLinePaints[selectedIndex]}
                  />
                ) : null}
              </GeoJSONSource>
            )}

            {/*
              コースプランナー (v2.0.0): カスタムコースのルート線 +
              番号つきウェイポイントピン。コース作成モードのときだけ
              出す (通常のルート候補・スポットピンとは排他)。
            */}
            {mode === 'course_planner' && courseRoute != null ? (
              <GeoJSONSource id="course-route" data={courseRoute.geometry}>
                <Layer
                  id="course-route-casing"
                  type="line"
                  source="course-route"
                  layout={ROUTE_LINE_LAYOUT}
                  paint={selectedRouteCasingPaint}
                />
                <Layer
                  id="course-route-line"
                  type="line"
                  source="course-route"
                  layout={ROUTE_LINE_LAYOUT}
                  paint={courseRouteLinePaint}
                />
              </GeoJSONSource>
            ) : null}
            {mode === 'course_planner' &&
              courseWaypoints.map((waypoint, index) => (
                <Marker
                  key={`course-wp-${index}`}
                  lngLat={[waypoint.longitude, waypoint.latitude]}
                  anchor="center"
                >
                  <View
                    style={[
                      styles.courseWaypointPin,
                      {
                        backgroundColor: index === 0 ? palette.accent : palette.sheet,
                        borderColor: palette.accent,
                      },
                    ]}
                    pointerEvents="none"
                  >
                    <Text
                      style={[
                        styles.courseWaypointText,
                        {
                          color: index === 0 ? palette.onAccent : palette.accent,
                        },
                      ]}
                    >
                      {index === 0 ? 'S' : index}
                    </Text>
                  </View>
                </Marker>
              ))}

            {/*
              検索結果のスポットピン (テキスト検索・カテゴリ検索の共通 UI)。
              ルート候補表示中 (経路確認シート) とナビ中は出発地・経由地・
              目的地以外のピンがノイズになるため **非表示** にする。
              検索・地図閲覧に戻ったら再び表示される。
              Apple Maps 風のドロップピン (DropPin) で統一し、未選択は
              控えめサイズ + 半透明、選択中は拡大 + パルスリングつきで
              **最後に描画して最前面**に出す。タップでミニカードと連動
              して選択が切り替わる。
            */}
            {spotPinsVisible &&
              spotResults.map((spot, index) =>
                index === selectedSpotIndex ? null : (
                  <SpotDropPin
                    key={`spot-pin-${spot.id}`}
                    longitude={spot.longitude}
                    latitude={spot.latitude}
                    order={index + 1}
                    selected={false}
                    onPress={() => {
                      // キーボードが出ているとミニカード帯が隠れるため、
                      // ピンをタップしたら必ず閉じる (v2.1.4)。
                      Keyboard.dismiss();
                      // 選択 → ミニカード帯が該当カードへ自動スクロールし、
                      // カメラもそのスポットへ寄る (SpotMiniCards 側の effect)。
                      useAppStore.getState().selectSpot(index);
                    }}
                  />
                ),
              )}
            {spotPinsVisible &&
            selectedSpotIndex != null &&
            spotResults[selectedSpotIndex] != null ? (
              <SpotDropPin
                key="spot-pin-selected"
                longitude={spotResults[selectedSpotIndex].longitude}
                latitude={spotResults[selectedSpotIndex].latitude}
                order={selectedSpotIndex + 1}
                selected
                onPress={() => {
                  // 選択中ピンのタップは選択解除ではなく何もしない
                  // (誤タップで結果が消えないようにする)。
                }}
              />
            ) : null}

            {/*
              出発地点のマーカーはルート選択画面 (プレビュー) だけ。
              ナビ中・到着画面では新しい PNG の現在地アイコンと重なって
              「古いアイコンの残骸」に見えるため出さない。
              出発地を現在地以外に設定しているときは青いスタートピン、
              現在地出発のときは従来の青いドットを出す。
            */}
            {originCoordinate && mode === 'route_select' && origin ? (
              <StartPinMarker
                longitude={originCoordinate.longitude}
                latitude={originCoordinate.latitude}
                name={origin.name !== '現在地' ? origin.name : undefined}
              />
            ) : originCoordinate && mode === 'route_select' ? (
              <OriginMarker
                longitude={originCoordinate.longitude}
                latitude={originCoordinate.latitude}
                dark={mapTheme === 'dark'}
              />
            ) : null}

            {/*
              目的地のピンは「目的地点が決まっている画面」だけで表示する。
              検索画面では候補の赤いピンを並べるだけにする。
            */}
            {destination && showsDestination && destinationPin && (
              <DestinationMarker
                longitude={destinationPin.longitude}
                latitude={destinationPin.latitude}
                name={destination.name}
              />
            )}

            {/*
              代替ルートのミニバッジ (所要時間 + 差分)。
              タップするとそのルートへ選択を切り替える。
            */}
            {alternateRouteBadges.map((badge) => (
              <AlternateRouteBadge
                key={`alternate-route-badge-${badge.routeIndex}`}
                routeIndex={badge.routeIndex}
                label={badge.label}
                longitude={badge.longitude}
                latitude={badge.latitude}
              />
            ))}

            {/*
              経由地の番号ピン (オレンジ + 名前ラベル)。
              ルート選択画面ではタップで削除できる編集ピン、
              ナビ中では残りの経由地を見失わないための案内ピン
              (編集不可) として常時表示する (v2.1.3)。
            */}
            {(mode === 'route_select' || mode === 'navigating') &&
              waypoints.map((item, index) => (
                <WaypointPin
                  key={`waypoint-${item.id}`}
                  waypoint={item}
                  order={index + 1}
                  editable={mode === 'route_select'}
                />
              ))}

            {/*
              所要時間バッジ (選択中ルートの 1 枚のみ)。
              代替ルートの所要時間は上の AlternateRouteBadge (React マーカー、
              差分付き) が担う。二重表示をなくすため、非選択ルートの
              SymbolLayer バッジは廃止した。
            */}
            <GeoJSONSource id="route-badge-active" data={activeBadgeData}>
              <Layer
                id="route-badge-active-layer"
                type="symbol"
                source="route-badge-active"
                layout={badgeActiveLayout}
                paint={badgeActivePaint}
              />
            </GeoJSONSource>

            {/*
              現在地マーカー。最も最後に描画し、`zIndex` も明示して、
              ルート線・バッジ・他のピンより必ず前面に出す。
              位置は 60fps で補間されるので、GPS の更新ごとに飛ばない。
              見た目はルート案内の有無で自動的に切り替わる。
              矢印は地図の回転角 (`mapHeading`) を差し引いて、
              画面上で常に正しい進行方向を向く。
            */}
            {markerPosition && (
              <SmoothedCurrentLocationMarker variant={markerVariant} />
            )}
          </Map>

          {/*
            現在地 (吸着後の座標) と進行方向を 60fps 補間エンジンへ流し込む
            リーフ。何も描画しないので、コンパス (最大 10fps) や GPS の
            更新でここだけが再レンダリングされ、全画面地図は再レンダリング
            されない。
          */}
          <SmoothPositionFeeder
            isDemoMode={isDemoMode}
            isNavigating={mode === 'navigating'}
            markerBearingRef={markerBearingRef}
          />
          </>
        ) : (
          // スタイルを取得する間・現在地を取得する間は地図の背景だけしておく。
          <View style={[styles.mapPlaceholder, { backgroundColor: palette.mapBackdrop }]} />
        )}

        {/*
          地図の操作 UI は <Map> の兄弟要素として描画する。
          ツリー上は <Map> より後に来るので、地図の上に重なる。
        */}
        {children}

        {/*
          地図を長押しして場所を探している間の表示。
          Foursquare → Overpass → 逆ジオコーディングの順で調べる。
        */}
        {placeLookupLoading && (
          <View style={styles.lookupBanner} pointerEvents="none">
            <ActivityIndicator size="small" color={palette.accent} />
            <Text style={[styles.lookupText, { color: palette.textSecondary }]}>
              場所を探しています…
            </Text>
          </View>
        )}

        {/*
          「地図上で場所を選ぶ」モード (出発地指定)。
          画面中央に固定の照準ピンを重ね、地図をドラッグして合わせる。
          移動が止まったら画面中央の場所を逆引きして下のカードへ出す。
        */}
        {originMapPickMode && (
          <>
            {/* 画面中央の照準 (十字 + ドロップピン)。 */}
            <View style={styles.pickCrosshairWrap} pointerEvents="none">
              <View style={[styles.pickCrosshairH, { backgroundColor: palette.accent }]} />
              <View style={[styles.pickCrosshairV, { backgroundColor: palette.accent }]} />
              <DropPin
                color={DROP_PIN_COLORS.waypoint}
                width={30}
                opacity={0.95}
                badge={<Ionicons name="locate" size={11} color={DROP_PIN_COLORS.waypoint} />}
              />
            </View>

            {/* 確定カード: 逆引きした場所名・住所 + 確定 / キャンセル。 */}
            <View
              style={[styles.pickCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <View style={styles.pickCardBody}>
                {pickLoading && !pickTarget ? (
                  <ActivityIndicator size="small" color={palette.accent} />
                ) : (
                  <>
                    <Text style={[styles.pickCardName, { color: palette.text }]} numberOfLines={1}>
                      {pickTarget?.name ?? '地図上の地点'}
                    </Text>
                    <Text
                      style={[styles.pickCardAddress, { color: palette.textMuted }]}
                      numberOfLines={1}
                    >
                      {pickTarget?.address || 'この地点を出発地として設定できます'}
                    </Text>
                  </>
                )}
              </View>
              <View style={styles.pickCardButtons}>
                <Pressable
                  style={[styles.pickCardCancel, { borderColor: palette.border }]}
                  onPress={() => {
                    useAppStore.getState().setOriginMapPickMode(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="地図上の指定をやめる"
                >
                  <Text style={[styles.pickCardCancelText, { color: palette.textSecondary }]}>
                    キャンセル
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.pickCardConfirm,
                    { backgroundColor: palette.accent },
                    (!pickTarget || pickLoading) && styles.pickCardConfirmDisabled,
                  ]}
                  disabled={!pickTarget || pickLoading}
                  onPress={() => {
                    if (!pickTarget) return;
                    useAppStore.getState().setOrigin(pickTarget);
                    useToastStore.getState().show(
                      `${pickTarget.name} を出発地に設定しました`,
                    );
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="この場所を出発地にする"
                >
                  <Ionicons name="play" size={15} color={palette.onAccent} />
                  <Text style={[styles.pickCardConfirmText, { color: palette.onAccent }]}>
                    この場所を出発地にする
                  </Text>
                </Pressable>
              </View>
            </View>
          </>
        )}
      </View>
    </MapControlsContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: {
    ...absoluteFill,
  },
  mapPlaceholder: {
    ...absoluteFill,
  },
  lookupBanner: {
    position: 'absolute',
    alignSelf: 'center',
    top: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15, 23, 42, 0.08)',
  },
  lookupText: {
    fontSize: 13,
    fontWeight: '600',
  },
  /** スタートピン (出発地を現在地以外にしたとき) の「S」バッジ文字。 */
  startPinBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: START_PIN_COLOR,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  /** 「地図上で場所を選ぶ」モードの照準 (画面中央に固定)。 */
  pickCrosshairWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickCrosshairH: {
    position: 'absolute',
    height: 2,
    width: 46,
    borderRadius: 1,
    opacity: 0.85,
  },
  pickCrosshairV: {
    position: 'absolute',
    width: 2,
    height: 46,
    borderRadius: 1,
    opacity: 0.85,
  },
  /** 出発地確定カード (画面下部)。 */
  pickCard: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 22,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 11,
    ...shadow(2),
  },
  pickCardBody: {
    gap: 2,
    minHeight: 34,
    justifyContent: 'center',
  },
  pickCardName: {
    fontSize: 15,
    fontWeight: '700',
  },
  pickCardAddress: {
    fontSize: 12,
  },
  pickCardButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  pickCardCancel: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  pickCardCancelText: {
    fontSize: 13,
    fontWeight: '600',
  },
  pickCardConfirm: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.md,
    paddingVertical: 10,
  },
  pickCardConfirmDisabled: {
    opacity: 0.5,
  },
  pickCardConfirmText: {
    fontSize: 13,
    fontWeight: '700',
  },
  originMarker: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#007AFF',
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  originMarkerDark: {
    backgroundColor: '#0F172A',
  },
  labeledPin: {
    alignItems: 'center',
  },
  labeledPinHead: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  /** スポットピンの丸本体 (番号バッジ付き)。選択中は拡大する。 */
  labelChip: {
    maxWidth: 176,
    marginBottom: 2,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15, 23, 42, 0.08)',
  },
  labelChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#0F172A',
  },
  /** 代替ルートの中間バッジ (白いピル)。枠色・文字色はテーマで差し替える。 */
  alternateRouteBadge: {
    borderRadius: 999,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderWidth: 1,
    backgroundColor: '#FFFFFF',
    ...shadow(1),
  },
  alternateRouteBadgeDark: {
    backgroundColor: '#1E293B',
  },
  alternateRouteBadgePressed: {
    opacity: 0.7,
  },
  alternateRouteBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  /** 経由地ピンの押下フィードバック (少し沈む)。 */
  waypointPinPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.94 }],
  },
  /** 経由地ピンの名前ラベル (白いピル)。ピンの上に添える。 */
  waypointLabelBox: {
    marginBottom: 2,
    maxWidth: 148,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15, 23, 42, 0.08)',
  },
  waypointLabelText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#0F172A',
  },
  /** ドロップピンの縦積み (名札 → ピン本体。下端 = 先端 = 座標)。 */
  dropPinColumn: {
    alignItems: 'center',
  },
  /** 未選択スポットピンの重なり順 (選択中が必ず上)。 */
  dropPinSpotWrap: {
    zIndex: 0,
    elevation: 0,
  },
  /** 選択中スポットピンは最前面。 */
  dropPinSpotSelected: {
    zIndex: 10,
    elevation: 10,
  },
  /** コースプランナーのウェイポイントピン (番号バッジ)。 */
  courseWaypointPin: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** ウェイポイントピンの番号。 */
  courseWaypointText: {
    fontSize: 10,
    fontWeight: '800',
  },
});
