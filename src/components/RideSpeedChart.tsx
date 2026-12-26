import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { radius } from '../theme';
import type { RideTrackPoint, TravelMode } from '../types';
import { speedBandColor } from './RideTrackMap';

/** グラフに並べるバーの本数 (記録点数より多いときは間引く)。 */
const BAR_COUNT = 48;

/** グラフの高さ (px)。 */
const CHART_HEIGHT = 64;

/**
 * 速度の推移を棒グラフで表示するミニチャート。
 *
 * ライブラリ無しの素の View で作る (ネイティブ / Web 共通)。
 *
 * - 記録点を時間順に最大 48 本へ間引いて速度 (km/h) を並べる
 * - 各バーは速度帯の色 (スピードヒートラインと同じ凡例) で塗る
 * - 速度が記録されていない区間 (speed = null) は 0 扱い
 */
export function RideSpeedChart({
  track,
  travelMode = 'cycling',
}: {
  track: RideTrackPoint[];
  /** 速度帯 (棒の色) の基準となる移動手段。既定は自転車。 */
  travelMode?: TravelMode;
}): React.JSX.Element {
  const palette = useAppTheme();

  /** 時間順 (古い → 新しい) に並べ替えてから間引く。 */
  const bars = useMemo(() => {
    const points = [...track].sort((a, b) => a.timestamp - b.timestamp);
    if (points.length === 0) return [];

    // 間引き: 点を均等分割したビンの平均速度を使う。
    const speeds = points.map((p) => (p.speed != null ? p.speed * 3.6 : 0));
    const barsOut: { speedKmh: number }[] = [];

    if (points.length <= BAR_COUNT) {
      for (const speed of speeds) barsOut.push({ speedKmh: speed });
      return barsOut;
    }

    for (let i = 0; i < BAR_COUNT; i += 1) {
      const start = Math.floor((i * points.length) / BAR_COUNT);
      const end = Math.max(start + 1, Math.floor(((i + 1) * points.length) / BAR_COUNT));
      let sum = 0;
      for (let j = start; j < end; j += 1) sum += speeds[j];
      barsOut.push({ speedKmh: sum / (end - start) });
    }
    return barsOut;
  }, [track]);

  /** 縦バーの高さの上限 (グラフ全体の最高速度)。 */
  const maxSpeedKmh = useMemo(
    () => bars.reduce((max, bar) => Math.max(max, bar.speedKmh), 0),
    [bars],
  );

  if (bars.length === 0) {
    return (
      <View
        style={[
          styles.empty,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.emptyText, { color: palette.textMuted }]}>
          速度データがありません
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[styles.container, { backgroundColor: palette.surface, borderColor: palette.border }]}
      accessibilityLabel="速度の推移グラフ"
    >
      <View style={styles.bars}>
        {bars.map((bar, index) => {
          const ratio = maxSpeedKmh > 0 ? bar.speedKmh / maxSpeedKmh : 0;
          return (
            <View
              key={`speed-bar-${index}`}
              style={[
                styles.bar,
                {
                  height: Math.max(3, ratio * (CHART_HEIGHT - 18)),
                  backgroundColor: speedBandColor(bar.speedKmh, travelMode),
                },
              ]}
            />
          );
        })}
      </View>

      <View style={styles.axis}>
        <Text style={[styles.axisText, { color: palette.textMuted }]}>開始</Text>
        <Text style={[styles.axisText, { color: palette.textMuted }]}>
          最高 {maxSpeedKmh.toFixed(1)} km/h
        </Text>
        <Text style={[styles.axisText, { color: palette.textMuted }]}>終了</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 12,
    gap: 6,
  },
  bars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 1.5,
    height: CHART_HEIGHT - 18,
  },
  bar: {
    flex: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  axis: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  axisText: {
    fontSize: 10,
  },
  empty: {
    borderRadius: radius.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: CHART_HEIGHT,
  },
  emptyText: {
    fontSize: 12,
  },
});
