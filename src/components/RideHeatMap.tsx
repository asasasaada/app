import { Camera, GeoJSONSource, Layer, Map as MaplibreMap } from '@maplibre/maplibre-react-native';
import type { LineLayerSpecification } from '@maplibre/maplibre-gl-style-spec';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MAP_STYLE_DARK_URL, MAP_STYLE_URL } from '../config';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import { loadTunedMapStyle, type MapStyleTheme } from '../services/mapStyle';
import { radius, shadow, spacing, absoluteFill } from '../theme';
import type { RideLog } from '../types';
import { buildRideHeatData, heatColor, type RideHeatData } from '../utils/rideHeat';

/**
 * 走破マップ (パーソナル・ヒートマップ)。
 *
 * 保存されたすべての走行ログの軌跡を 1 枚の地図に重ねて描く。
 * 何度も通った道ほど濃く太く浮かび上がる (ヒートライン)。
 * データ生成のアルゴリズムは utils/rideHeat.ts を参照。
 */

interface RideHeatMapProps {
  /** 重ねて描く走行記録 (track を含む完全データ)。 */
  rides: RideLog[];
  /** 地図の高さ (px)。 */
  height?: number;
}

/**
 * 全走行ログを重ね描きする走破マップ。
 *
 * 何度も通った道ほど色が濃く太く浮かび上がる。
 * 下部のオーバレイに走破ルート数 (合計ライド数・総距離) と
 * 全体フィットボタンを出す。
 */
export function RideHeatMap({ rides, height = 420 }: RideHeatMapProps): React.JSX.Element {
  const palette = useAppTheme();
  const themeName = useThemeName();
  const cameraRef = useRef<import('@maplibre/maplibre-react-native').CameraRef | null>(null);

  const mapTheme: MapStyleTheme = themeName;
  const [mapStyle, setMapStyle] = useState<string | null>(null);
  const [loadedTheme, setLoadedTheme] = useState<MapStyleTheme | null>(null);
  const styleReady = loadedTheme === mapTheme;
  /** フィットボタンを押すたびにインクリメントしてカメラ調整を再実行する。 */
  const [fitToken, setFitToken] = useState(0);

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

  const heat = useMemo<RideHeatData>(() => buildRideHeatData(rides), [rides]);
  const hasTrack = heat.collection.features.length > 0 && heat.bounds != null;

  // 全体が収まるようカメラを調整する (マウント時とフィットボタン押下時)。
  useEffect(() => {
    if (!styleReady || !hasTrack || !heat.bounds) return;
    if (!cameraRef.current) return;

    cameraRef.current.fitBounds(heat.bounds, {
      padding: { top: 48, right: 48, bottom: 96, left: 48 },
      duration: 0,
    });
  }, [styleReady, hasTrack, heat.bounds, fitToken]);

  /** 合計走行距離 (km)。 */
  const totalDistanceKm =
    rides.reduce((sum, ride) => sum + ride.distanceMeters, 0) / 1000;

  return (
    <View style={styles.block}>
      <View
        style={[
          styles.container,
          { height, backgroundColor: palette.mapBackdrop, borderColor: palette.border },
          shadow(1),
        ]}
      >
        {styleReady && hasTrack ? (
          <MaplibreMap
            key={mapTheme}
            style={StyleSheet.absoluteFill}
            mapStyle={mapStyle ?? (mapTheme === 'dark' ? MAP_STYLE_DARK_URL : MAP_STYLE_URL)}
            attribution={false}
            logo={false}
            compass={false}
            scaleBar={false}
          >
            <Camera
              ref={cameraRef}
              initialViewState={{
                center: heat.bounds
                  ? [(heat.bounds[0] + heat.bounds[2]) / 2, (heat.bounds[1] + heat.bounds[3]) / 2]
                  : [139.767125, 35.681236],
                zoom: 12,
              }}
              minZoom={3}
              maxZoom={19}
            />

            <GeoJSONSource id="ride-heat" data={heat.collection} tolerance={0}>
              <Layer
                id="ride-heat-line"
                type="line"
                source="ride-heat"
                layout={{ 'line-cap': 'round', 'line-join': 'round' }}
                paint={
                  {
                    // 重みに応じて色 (濃さ) と幅を変える — 同じ道を
                    // 何度も通るほど濃く太く見える (ヒートライン)。
                    'line-color': ['get', 'color'],
                    // ズームアウト時も最小 3.5px を保証し、
                    // 日本地図レベルまで引いても軌跡が消えない。
                    'line-width': [
                      'interpolate',
                      ['linear'],
                      ['zoom'],
                      3,
                      3.5,
                      12,
                      ['get', 'width'],
                    ],
                  } as LineLayerSpecification['paint']
                }
              />
            </GeoJSONSource>
          </MaplibreMap>
        ) : (
          <View style={styles.placeholder}>
            <Ionicons name="map-outline" size={26} color={palette.textMuted} />
            <Text style={[styles.placeholderText, { color: palette.textMuted }]}>
              {rides.length === 0
                ? '走行記録がありません'
                : '走破マップを表示できる軌跡がありません'}
            </Text>
          </View>
        )}

        {hasTrack ? (
          <View
            style={[
              styles.overlay,
              { backgroundColor: palette.surface, borderColor: palette.border },
              shadow(2),
            ]}
          >
            <View style={styles.overlayTexts}>
              <Text style={[styles.overlayTitle, { color: palette.text }]}>
                走破ルート数 合計{rides.length}ライド
              </Text>
              <Text style={[styles.overlayBody, { color: palette.textSecondary }]}>
                総距離 {totalDistanceKm.toFixed(1)} km
              </Text>
              <View style={styles.legendRow}>
                <View style={[styles.legendSwatch, { backgroundColor: heatColor(1) }]} />
                <Text style={[styles.legendText, { color: palette.textMuted }]}>1回</Text>
                <View style={[styles.legendSwatch, { backgroundColor: heatColor(3) }]} />
                <Text style={[styles.legendText, { color: palette.textMuted }]}>2〜3回</Text>
                <View style={[styles.legendSwatch, { backgroundColor: heatColor(6) }]} />
                <Text style={[styles.legendText, { color: palette.textMuted }]}>4回以上</Text>
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.fitButton,
                { backgroundColor: palette.accentSoft },
                pressed && styles.fitPressed,
              ]}
              onPress={() => setFitToken((token) => token + 1)}
              accessibilityRole="button"
              accessibilityLabel="全軌跡が収まるようズームを調整"
            >
              <Ionicons name="expand" size={15} color={palette.accent} />
              <Text style={[styles.fitText, { color: palette.accent }]}>フィット</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    width: '100%',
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
    gap: 8,
    paddingHorizontal: spacing.lg,
  },
  placeholderText: {
    fontSize: 12,
    textAlign: 'center',
  },
  overlay: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    bottom: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  overlayTexts: {
    flex: 1,
    gap: 2,
  },
  overlayTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  overlayBody: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  legendSwatch: {
    width: 10,
    height: 6,
    borderRadius: 3,
  },
  legendText: {
    fontSize: 9,
    marginRight: 4,
  },
  fitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
  },
  fitPressed: {
    opacity: 0.7,
  },
  fitText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
