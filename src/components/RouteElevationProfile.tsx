import { Ionicons } from '@expo/vector-icons';
import React, { memo, useMemo, useState } from 'react';
import {
  Animated,
  LayoutAnimation,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useAppTheme } from '../hooks/useAppTheme';
import type { RouteOption } from '../types';
import { routeElevationProfile, type SteepClimb } from '../utils/elevation';

/**
 * ルートの高低差断面グラフ (ルート選択シート用)。
 *
 * - 通常は 1 行のサマリーバー (獲得標高 + 最大斜度 + 開閉シェブロン) だけを
 *   表示し、シートが背後の地図 (ルート全体像) を圧迫しないようにする。
 * - サマリーバーをタップするとグラフが開き、スタート → ゴールの標高を
 *   SVG の面グラフで描く。激坂区間 (平均斜度 6% 以上) は薄いアンバーで
 *   重ねて示す。展開時は「総獲得標高」「最大斜度」の詳細サマリーも出す。
 *
 * 標高データが取れていないルート (OSRM フォールバックで
 * 標高 API も失敗した場合など) は何も描かない。
 */

/** グラフの高さ (px)。 */
const GRAPH_HEIGHT = 64;
/** viewBox の論理サイズ (preserveAspectRatio="none" で伸縮する)。 */
const VIEW_W = 100;
const VIEW_H = 100;
/** この標高差 (m) 未満の起伏のルートではグラフを出さない (平坦なのでノイズだけ)。 */
const MIN_ELEVATION_RANGE_M = 3;

/** 激坂の帯の色 (アンバー)。テーマによらず固定 (信号色としての意味を持つ)。 */
const CLIMB_BAND_COLOR = '#F59E0B';

interface Props {
  route: RouteOption | null;
}

/** 激坂区間をグラフ上の帯 (SVG rect) にする。 */
function ClimbBands({ climbs, total }: { climbs: SteepClimb[]; total: number }): React.JSX.Element[] {
  return climbs.map((climb, index) => {
    const x = total > 0 ? (climb.startDistance / total) * VIEW_W : 0;
    const width = total > 0 ? ((climb.endDistance - climb.startDistance) / total) * VIEW_W : 0;
    return (
      <Rect
        key={`climb-band-${index}`}
        x={x}
        y={0}
        width={Math.max(width, 0.8)}
        height={VIEW_H}
        fill={CLIMB_BAND_COLOR}
        opacity={0.16}
      />
    );
  });
}

export const RouteElevationProfile = memo(function RouteElevationProfile({
  route,
}: Props): React.JSX.Element | null {
  const palette = useAppTheme();
  // グラフの開閉状態。既定は閉じてサマリーだけ (シートの高さを抑える)。
  const [expanded, setExpanded] = useState(false);

  // グラフのフェードイン用 (展開時にふわっと出す)。
  const [reveal] = useState(() => new Animated.Value(0));

  /**
   * グラフの開閉。
   *
   * - LayoutAnimation でサマリー ↔ グラフのレイアウト替えを滑らかにする
   *   (Android では有効化フラグが必要)。
   * - 同時にシート側も「中身の実高さ」に合わせて高さを追いかけるので、
   *   グラフの展開・折りたたみとシートの伸縮が一体化して動く。
   */
  const toggleExpanded = () => {
    if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
      UIManager.setLayoutAnimationEnabledExperimental(true);
    }
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    if (!expanded) reveal.setValue(0);
    setExpanded((value) => !value);
  };

  // 展開したら 160ms でフェードインする (折りたたみは即時で OK)。
  React.useEffect(() => {
    if (!expanded) return;
    Animated.timing(reveal, {
      toValue: 1,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [expanded, reveal]);

  // プロファイル計算はルートごとに WeakMap キャッシュされるので安い。
  const profile = useMemo(() => (route ? routeElevationProfile(route) : null), [route]);

  const graph = useMemo(() => {
    if (!profile || profile.samples.length < 2) return null;

    const total = profile.samples[profile.samples.length - 1].distanceAlong;
    if (!(total > 0)) return null;

    let minEle = Infinity;
    let maxEle = -Infinity;
    for (const sample of profile.samples) {
      if (sample.elevation < minEle) minEle = sample.elevation;
      if (sample.elevation > maxEle) maxEle = sample.elevation;
    }
    // 起伏がほとんどないルートはノイズのグラフになるので出さない。
    if (maxEle - minEle < MIN_ELEVATION_RANGE_M) return null;

    // 上下に 8% ずつの余白を取って線が枠に張り付かないようにする。
    const padding = Math.max((maxEle - minEle) * 0.08, 1);
    const low = minEle - padding;
    const high = maxEle + padding;
    const span = high - low;

    let line = '';
    profile.samples.forEach((sample, index) => {
      const x = (sample.distanceAlong / total) * VIEW_W;
      const y = VIEW_H - ((sample.elevation - low) / span) * VIEW_H;
      line += `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`;
    });
    const area = `${line}L${VIEW_W.toFixed(2)} ${VIEW_H.toFixed(2)}L0 ${VIEW_H.toFixed(2)}Z`;

    return { line, area, total, minEle, maxEle };
  }, [profile]);

  if (!profile || !graph || profile.climbs.length + profile.totalGainMeters <= 0) {
    return null;
  }

  const gain = Math.round(profile.totalGainMeters);
  const maxGrade = Math.round(profile.maxGradePercent);

  return (
    <View
      style={[styles.card, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
      accessibilityLabel={`総獲得標高 ${gain}メートル、最大斜度 ${maxGrade}パーセント`}
    >
      {/* 1 行のサマリーバー (常に表示)。タップでグラフを開閉する。 */}
      <Pressable
        style={styles.summaryRow}
        onPress={toggleExpanded}
        hitSlop={{ top: 4, bottom: 4 }}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`高低差サマリー。獲得標高 ${gain}メートル、最大斜度 ${maxGrade}パーセント。タップでグラフを${expanded ? '閉じる' : '開く'}`}
      >
        <Ionicons name="stats-chart-outline" size={14} color={palette.accent} />
        <Text style={[styles.headerText, { color: palette.textSecondary }]}>高低差</Text>
        <Text style={[styles.summaryGain, { color: palette.success }]}>{`↗ ${gain}m`}</Text>
        <Text style={[styles.summaryGrade, { color: palette.textSecondary }]}>
          {`最大 ${maxGrade}%`}
        </Text>
        <View style={styles.chevronWrap}>
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={15}
            color={palette.textMuted}
          />
        </View>
      </Pressable>

      {/* 展開時だけ描画する詳細グラフ (閉じている間は高さゼロ)。 */}
      {expanded && (
        <Animated.View
          style={{ opacity: reveal, transform: [{ translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [-4, 0] }) }] }}
        >
          <View style={styles.graphWrap}>
            <Svg
              width="100%"
              height={GRAPH_HEIGHT}
              viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
              preserveAspectRatio="none"
            >
              <Defs>
                <LinearGradient id="route-elevation-fill" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={palette.accent} stopOpacity={0.28} />
                  <Stop offset="1" stopColor={palette.accent} stopOpacity={0.04} />
                </LinearGradient>
              </Defs>

              {/* 激坂区間の帯 (グラフの裏に置く) */}
              <ClimbBands climbs={profile.climbs} total={graph.total} />

              {/* 標高の面 + 線 */}
              <Path d={graph.area} fill="url(#route-elevation-fill)" />
              <Path
                d={graph.line}
                fill="none"
                stroke={palette.accent}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </Svg>
          </View>

          <View style={styles.statsRow}>
            <View style={styles.statItem}>
              <Ionicons name="trending-up-outline" size={13} color={palette.textSecondary} />
              <Text style={[styles.statText, { color: palette.textSecondary }]}>
                獲得標高{' '}
                <Text style={[styles.statValue, { color: palette.text }]}>{`+${gain} m`}</Text>
              </Text>
            </View>
            <View style={styles.statItem}>
              <Ionicons name="speedometer-outline" size={13} color={palette.textSecondary} />
              <Text style={[styles.statText, { color: palette.textSecondary }]}>
                最大斜度 <Text style={[styles.statValue, { color: palette.text }]}>{`${maxGrade}%`}</Text>
              </Text>
            </View>
          </View>
        </Animated.View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
  },
  /** 常時表示のサマリーバー (開閉のトリガー)。 */
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  headerText: {
    fontSize: 12,
    fontWeight: '600',
  },
  summaryGain: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryGrade: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chevronWrap: {
    marginLeft: 'auto',
  },
  graphWrap: {
    marginHorizontal: -2,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  statItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statText: {
    fontSize: 12,
  },
  statValue: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
