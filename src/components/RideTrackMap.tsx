import { Camera, GeoJSONSource, Layer, Map } from '@maplibre/maplibre-react-native';
import type { LineLayerSpecification } from '@maplibre/maplibre-gl-style-spec';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MAP_STYLE_DARK_URL, MAP_STYLE_URL } from '../config';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import { loadTunedMapStyle, type MapStyleTheme } from '../services/mapStyle';
import { radius, shadow, spacing, absoluteFill } from '../theme';
import type { RideTrackPoint, TravelMode } from '../types';
import { SPEED_BANDS_BY_MODE } from '../utils/rideTravelMode';
import { boundsOf } from '../utils/geo';

/**
 * 速度帯の定義 (スピードヒートライン)。
 *
 * 低速 → スプリントの 4 段階。色はモバイル / Web 共通の固定色で、
 * 凡例・グラフ・地図で同じものを使う。
 */
export const SPEED_BANDS = SPEED_BANDS_BY_MODE.cycling;

/**
 * 速度 (km/h) を速度帯へ振り分ける。
 *
 * 移動手段に合わせて帯域が変わる (徒歩 0〜10 / 自転車 0〜35 / 車 0〜80)。
 * mode を省略したときは自転車 (従来表示)。
 */
export function speedBandColor(
  speedKmh: number | null,
  travelMode: TravelMode = 'cycling',
): string {
  const speed = speedKmh == null || !Number.isFinite(speedKmh) ? 0 : speedKmh;
  const bands = SPEED_BANDS_BY_MODE[travelMode] ?? SPEED_BANDS_BY_MODE.cycling;
  let color: string = bands[0].color;
  for (const band of bands) {
    if (speed >= band.minKmh) color = band.color;
  }
  return color;
}

interface RideTrackMapProps {
  /** 描画する座標トラック。 */
  track: RideTrackPoint[];
  /** 地図の高さ (px)。 */
  height?: number;
  /** 速度帯の色分けを有効にする (既定 true)。false は単色線。 */
  colorBySpeed?: boolean;
  /**
   * 速度カラーマップの帯域を決める移動手段
   * (徒歩 0〜10 / 自転車 0〜35 / 車 0〜80 km/h)。既定は自転車。
   */
  travelMode?: TravelMode;
  /**
   * 軌跡の色分けモード。
   *
   * - `'speed'` (既定): 速度帯 4 色のスピードヒートライン
   * - `'surface'`: 路面コンディション (緑 = 滑らか / 黄 = やや荒れ /
   *   赤 = ガタガタ悪路 / グレー = 記録なし)。センサー融合エンジンの
   *   路面荒れスコア (`roughness`) を区間で色分けする。
   */
  colorMode?: 'speed' | 'surface';
  /**
   * 地図操作ロック (パン・ズーム・回転の初期無効化 + トグルボタン) を
   * 有効にする。スクロール可能な画面 (走行詳細など) で
   * ミニマップがスクロールを奪うのを防ぐ。
   */
  lockable?: boolean;
}

/** 路面コンディションの色分け (荒れスコア 0.0〜1.0)。 */
export const SURFACE_BANDS = [
  { label: '滑らかな舗装', max: 0.35, color: '#10B981' },
  { label: 'やや荒れ', max: 0.65, color: '#F59E0B' },
  { label: 'ガタガタ悪路', max: Infinity, color: '#EF4444' },
] as const;

/** 路面スコアが記録されていない区間の色。 */
export const SURFACE_UNKNOWN_COLOR = '#9CA3AF';

/**
 * 路面荒れスコアを色へ変換する。
 *
 * センサー無しの古い記録 (`roughness` なし) はグレーで
 * 「測定値なし」を表す。
 */
export function surfaceBandColor(roughness: number | null | undefined): string {
  if (roughness == null || !Number.isFinite(roughness)) {
    return SURFACE_UNKNOWN_COLOR;
  }
  for (const band of SURFACE_BANDS) {
    if (roughness < band.max) return band.color;
  }
  return SURFACE_BANDS[SURFACE_BANDS.length - 1].color;
}

/**
 * 走行記録の軌跡を表示する小さな地図。
 *
 * 全画面地図とは独立した `<Map>` を 1 枚だけ載せる。
 * スタイルは全画面地図と同じものを読み込み、
 * 日本語の地名が出るように調整したものを渡す。
 *
 * `colorBySpeed` が true のときは隣接する記録点ごとの区間を
 * 速度帯の色で塗り分ける (スピードヒートライン)。
 * 最高速度を出した地点には MAX 速度ピンを重ねる。
 *
 * `lockable` が true のときは初期状態で地図操作をロックし、
 * 右上の「地図を動かす / ロック中」トグルでのみ解除できる。
 * GeoJSON ソースは tolerance 0 (間引き無効) + ズームに応じた
 * 最小線幅で、ズームアウトしても軌跡が消えない。
 */
export function RideTrackMap({
  track,
  height = 220,
  colorBySpeed = true,
  colorMode = 'speed',
  travelMode = 'cycling',
  lockable = false,
}: RideTrackMapProps): React.JSX.Element {
  const palette = useAppTheme();
  const themeName = useThemeName();
  const cameraRef = useRef<import('@maplibre/maplibre-react-native').CameraRef | null>(null);

  const mapTheme: MapStyleTheme = themeName;
  const [mapStyle, setMapStyle] = useState<string | null>(null);
  const [loadedTheme, setLoadedTheme] = useState<MapStyleTheme | null>(null);
  const styleReady = loadedTheme === mapTheme;
  /** 地図操作のロック中か (lockable のとき初期値 true)。 */
  const [mapLocked, setMapLocked] = useState(lockable);

  // テーマに対応するスタイルを取得する。
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const bundle = await loadTunedMapStyle(mapTheme);
        if (cancelled) return;
        setMapStyle(bundle.style);
      } catch {
        if (cancelled) return;
        setMapStyle(null);
      } finally {
        if (!cancelled) setLoadedTheme(mapTheme);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [mapTheme]);

  /** 区間ごとの色分け (速度 or 路面) の FeatureCollection。 */
  const segmentCollection = useMemo<GeoJSON.FeatureCollection<GeoJSON.LineString>>(() => {
    const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    for (let i = 1; i < track.length; i += 1) {
      const a = track[i - 1];
      const b = track[i];
      // 区間の見た目は「終点の値」で塗る (加速・悪路に入った直後の区間が届きやすい)。
      const speedKmh = b.speed != null ? b.speed * 3.6 : null;
      const color =
        colorMode === 'surface'
          ? surfaceBandColor(b.roughness)
          : speedBandColor(speedKmh, travelMode);
      features.push({
        type: 'Feature',
        properties: { color },
        geometry: {
          type: 'LineString',
          coordinates: [
            [a.longitude, a.latitude],
            [b.longitude, b.latitude],
          ],
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }, [track, colorMode, travelMode]);

  /** 単色の軌跡 (速度色分けが無効のとき)。 */
  const plainGeometry = useMemo<GeoJSON.Feature<GeoJSON.LineString>>(() => {
    const coordinates = track.map((point) => [point.longitude, point.latitude] as [number, number]);
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates },
    };
  }, [track]);

  /** 最高速度を出した地点 (MAX 速度ピン)。 */
  const maxSpeedPoint = useMemo<GeoJSON.Feature<GeoJSON.Point> | null>(() => {
    let best: RideTrackPoint | null = null;
    for (const point of track) {
      if (point.speed == null) continue;
      if (best == null || best.speed == null || point.speed > best.speed) best = point;
    }
    if (best == null) return null;
    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [best.longitude, best.latitude] },
    };
  }, [track]);

  // 軌跡全体が入るようカメラを調整する。
  useEffect(() => {
    if (!styleReady) return;
    if (!cameraRef.current) return;
    if (track.length < 2) return;

    const coordinates = track.map((point) => [point.longitude, point.latitude] as [number, number]);
    cameraRef.current.fitBounds(boundsOf(coordinates), {
      padding: { top: 32, right: 32, bottom: 32, left: 32 },
      duration: 0,
    });
  }, [track, styleReady]);

  const hasTrack = track.length >= 2;

  return (
    <View style={styles.mapBlock}>
      <View
        style={[
          styles.container,
          { height, backgroundColor: palette.mapBackdrop, borderColor: palette.border },
          shadow(1),
        ]}
      >
        {styleReady && hasTrack ? (
          <Map
            key={mapTheme}
            style={StyleSheet.absoluteFill}
            mapStyle={mapStyle ?? (mapTheme === 'dark' ? MAP_STYLE_DARK_URL : MAP_STYLE_URL)}
            attribution={false}
            logo={false}
            compass={false}
            scaleBar={false}
            // ロック中は親 (ScrollView) へスクロールを通すため
            // 地図側のジェスチャーをすべて無効化する。
            dragPan={!mapLocked}
            touchZoom={!mapLocked}
            doubleTapZoom={!mapLocked}
            doubleTapHoldZoom={!mapLocked}
            touchRotate={!mapLocked}
            touchPitch={!mapLocked}
          >
            <Camera
              ref={cameraRef}
              initialViewState={{
                center:
                  track.length > 0
                    ? [track[0].longitude, track[0].latitude]
                    : [139.767125, 35.681236],
                zoom: 14,
              }}
              minZoom={3}
              maxZoom={19}
            />

            {colorBySpeed || colorMode === 'surface' ? (
              <GeoJSONSource id="ride-track-segments" data={segmentCollection} tolerance={0}>
                <Layer
                  id="ride-track-segments-line"
                  type="line"
                  source="ride-track-segments"
                  layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                  paint={
                    {
                      'line-color': ['get', 'color'],
                      // ズームアウト時も最小 3.5px を保証し、
                      // 広域表示でも軌跡が消えないようにする。
                      'line-width': ['interpolate', ['linear'], ['zoom'], 3, 3.5, 12, 5],
                      'line-opacity': 0.95,
                    } as LineLayerSpecification['paint']
                  }
                />
              </GeoJSONSource>
            ) : (
              <GeoJSONSource id="ride-track" data={plainGeometry} tolerance={0}>
                <Layer
                  id="ride-track-line"
                  type="line"
                  source="ride-track"
                  layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                  paint={{
                    'line-color': palette.accent,
                    // ズームアウト時も最小 3.5px を保証する。
                    'line-width': ['interpolate', ['linear'], ['zoom'], 3, 3.5, 12, 5],
                    'line-opacity': 0.95,
                  }}
                />
              </GeoJSONSource>
            )}

            {(colorBySpeed || colorMode === 'surface') && maxSpeedPoint ? (
              <GeoJSONSource id="ride-max-speed" data={maxSpeedPoint}>
                <Layer
                  id="ride-max-speed-circle"
                  type="circle"
                  source="ride-max-speed"
                  layout={{}}
                  paint={{
                    'circle-radius': 7,
                    'circle-color': '#EF4444',
                    'circle-stroke-width': 2.5,
                    'circle-stroke-color': '#FFFFFF',
                  }}
                />
              </GeoJSONSource>
            ) : null}
          </Map>
        ) : (
          <View style={styles.placeholder}>
            <Text style={[styles.placeholderText, { color: palette.textMuted }]}>
              {track.length === 0 ? '軌跡がありません' : '軌跡を準備しています…'}
            </Text>
          </View>
        )}

        {/*
          地図操作ロックのトグル (すりガラス風ピル)。
          ロック中は親画面のスクロールが地図に奪われず、
          「地図を動かす」を押したときだけパン・ズームできる。
        */}
        {lockable && styleReady && hasTrack ? (
          <Pressable
            style={({ pressed }) => [
              styles.lockPill,
              { backgroundColor: palette.glass, borderColor: palette.border },
              pressed && styles.lockPressed,
            ]}
            onPress={() => setMapLocked((locked) => !locked)}
            accessibilityRole="button"
            accessibilityState={{ selected: !mapLocked }}
            accessibilityLabel={
              mapLocked ? '地図の操作を許可する' : '地図の操作をロックする'
            }
          >
            <Ionicons
              name={mapLocked ? 'lock-closed' : 'lock-open'}
              size={12}
              color={mapLocked ? palette.textSecondary : palette.accent}
            />
            <Text
              style={[
                styles.lockText,
                { color: mapLocked ? palette.textSecondary : palette.accent },
              ]}
            >
              {mapLocked ? 'ロック中' : '地図を動かす'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {colorBySpeed && hasTrack ? (
        <View style={styles.legend}>
          {SPEED_BANDS.map((band) => (
            <View key={band.label} style={styles.legendItem}>
              <View style={[styles.legendSwatch, { backgroundColor: band.color }]} />
              <Text style={[styles.legendText, { color: palette.textSecondary }]}>
                {band.label}
                {band.minKmh > 0 ? ` ${band.minKmh}+` : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  mapBlock: {
    width: '100%',
    gap: 8,
  },
  container: {
    width: '100%',
    overflow: 'hidden',
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  placeholder: {
    ...absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  placeholderText: {
    fontSize: 12,
    textAlign: 'center',
  },
  /** 地図右上のロックトグル (すりガラス風ピル)。 */
  lockPill: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    ...shadow(1),
  },
  lockPressed: {
    opacity: 0.75,
  },
  lockText: {
    fontSize: 11,
    fontWeight: '700',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingHorizontal: 2,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendSwatch: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  legendText: {
    fontSize: 10,
  },
});
