import React, { memo, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import type { AppPalette } from '../theme';
import { glassBlur, shadowFloating } from '../theme';
import { useAppStore } from '../store/useAppStore';
import { useDebugPreviewStore } from '../store/useDebugPreviewStore';
import { loadSignalSpots, type LearnedSignalSpot } from '../services/signalSpots';
import {
  fetchRouteSignalDistances,
  mergeSignalSpots,
  nextSignalAhead,
  type SignalSpotAhead,
} from '../services/trafficSignals';
import { useSelectedRoute } from '../hooks/useActiveRoute';
import { formatDistanceWithUnit } from '../utils/format';
import { cumulativeDistances, projectOntoPolyline } from '../utils/geo';

/**
 * 学習済みスポット (緯度経度) をルート上の距離へ投影する。
 *
 * ルートから 60m 以内のスポットだけを対象にする
 * (遠い場所の学習はルート上の順序が変わるため予告に使わない)。
 */
function learnedSpotsOnRoute(
  routeCoordinates: [number, number][],
  spots: LearnedSignalSpot[],
): { distanceAlong: number; averageWaitSeconds: number | null }[] {
  const cumulative = cumulativeDistances(routeCoordinates);
  const out: { distanceAlong: number; averageWaitSeconds: number | null }[] = [];
  for (const spot of spots) {
    const projection = projectOntoPolyline(routeCoordinates, cumulative, {
      latitude: spot.latitude,
      longitude: spot.longitude,
    });
    if (projection.distanceToLine > 60) continue;
    out.push({
      distanceAlong: projection.distanceAlong,
      averageWaitSeconds: spot.averageWaitSeconds,
    });
  }
  return out.sort((a, b) => a.distanceAlong - b.distanceAlong);
}

/** Web プレビューで強制表示する学習済み信号の文言。 */
export const SIGNAL_PREVIEW_TEXT = 'あと 180m · 平均 32s';

/**
 * ナビ中の「次の信号 / 信号待ちスポット」ピル。
 *
 * 前方 350m 以内に信号機 (OpenStreetMap) または学習済みの
 * 信号待ちスポット (速度 1.5km/h 未満で 12〜120 秒止まった場所の
 * 自動学習) があるときだけ表示する:
 *
 * - 信号機: `🚦 あと 180m`
 * - 学習済み: `🚦 平均 32s`
 *
 * (v2.1.4: 風速ピルと同じ半透明・角丸ピル型のミニマル見た目に刷新)
 *
 * 通過したら自動で消える (次の信号があればそれに切り替わる)。
 * ルート検索時の Overpass 取得結果はキャッシュされ、
 * ルート案の切り替えでは必要に応じて再取得する。
 *
 * **Web プレビュー**: `forcedText` を渡すとその文言をそのまま
 * 表示する (デバッグパネルの見た目確認用)。また Web 限定の
 * 「① 信号予告プレビュー」トグル ON 中はナビ状態に関係なく
 * 学習済み信号のピルを強制表示する。
 */
export const SignalPill = memo(function SignalPill({
  forcedText,
}: {
  /** 強制表示する文言 (Web デバッグパネルのプレビュー用)。 */
  forcedText?: string;
}): React.JSX.Element | null {
  const palette = useAppTheme();
  const route = useSelectedRoute();
  const navProgress = useAppStore((state) => state.navProgress);
  // Web 限定プレビュー (Android ネイティブでは常に false として扱う)。
  const signalPreview = useDebugPreviewStore((state) => state.signalPreview);

  /** 信号機の距離リスト (ルート始点からの距離・昇順)。 */
  const [signalDistances, setSignalDistances] = useState<number[] | null>(null);
  /** 学習済みスポット (起動時に 1 回読む)。 */
  const [learnedSpots, setLearnedSpots] = useState<LearnedSignalSpot[]>([]);

  // 学習済みスポットを読み込む (ピルの表示中だけ保持)。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const spots = await loadSignalSpots();
      if (!cancelled) setLearnedSpots(spots);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ルート幾何に対応する信号機を取得する (キャッシュ済みなら即座に返る)。
  // ルート案の切り替えで幾何が変わったら取り直す。
  useEffect(() => {
    if (!route) {
      setSignalDistances(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const distances = await fetchRouteSignalDistances(route.geometry.coordinates);
      if (!cancelled) setSignalDistances(distances);
    })();
    return () => {
      cancelled = true;
    };
  }, [route]);

  // --- Web プレビュー / 強制表示 (実データなしで見た目を確認する) ---
  const isForced =
    forcedText != null || (Platform.OS === 'web' && signalPreview);

  if (isForced) {
    return renderPill(forcedText ?? SIGNAL_PREVIEW_TEXT, palette);
  }

  if (!route || !navProgress || signalDistances == null) return null;

  // 信号機 + 学習済みスポットを統合し、前方 350m 以内の最初のものを出す。
  const spots: SignalSpotAhead[] = mergeSignalSpots(
    signalDistances,
    learnedSpotsOnRoute(route.geometry.coordinates, learnedSpots),
  );
  const ahead = nextSignalAhead(spots, navProgress.distanceAlong);
  if (!ahead) return null;

  // 学習済みスポットは「平均 32s」、信号機だけの箇所は「あと 180m」。
  // (v2.1.4: ミニマルピルに合わせてラベルを短く整理した)
  const label =
    ahead.learned && ahead.averageWaitSeconds != null
      ? `平均 ${Math.round(ahead.averageWaitSeconds)}s`
      : `あと ${formatDistanceWithUnit(ahead.distanceAlong - navProgress.distanceAlong)}`;

  return renderPill(label, palette);
});

/**
 * 信号ピルの描画 (実データ / Web プレビュー共通)。
 *
 * v2.1.4 で風速ピル (WindPill) と同じ**半透明・角丸ピル型**に刷新した:
 * 磁気センサーの後に置かれるナビバナーのサブ行でも、Web デバッグパネルの
 * インラインプレビューでも同じ見た目で並ぶ (絶対配置ではない行要素)。
 */
function renderPill(label: string, palette: AppPalette): React.JSX.Element {
  return (
    <View
      style={[styles.pill, { backgroundColor: palette.glass, borderColor: palette.border }]}
      pointerEvents="none"
      accessibilityLabel={`信号情報: ${label}`}
    >
      <Text style={[styles.text, { color: palette.text }]} numberOfLines={1}>
        🚦 {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  /** 風速ピルと共通のミニマル見た目: 半透明 + 角丸ピル (radius 999)。 */
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 150,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    ...glassBlur,
    ...shadowFloating,
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
