import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { useSelectedRoute } from '../hooks/useActiveRoute';
import {
  computeRelativeWind,
  courseHeading,
  fetchWind,
  type WindInfo,
  type WindKind,
} from '../services/windService';
import { glassBlur, shadowFloating } from '../theme';
import { cumulativeDistances } from '../utils/geo';

/**
 * ナビ中 / ルート確認中に右上へ浮く「向かい風・追い風インジケーター」。
 *
 * - Open-Meteo (キー不要) の現在風を取得。同じエリアではキャッシュを再利用。
 * - 進行方位に対する風向の角度差から 追い風 / 横風 / 向かい風 を判定する。
 * - 矢印は「風が吹いていく向き」を進行方向基準で回転して示す
 *   (追い風 → 上向き、向かい風 → 下向き)。
 * - 取得に失敗した (オフライン等) ときは静かに非表示になる。
 *
 * 表示中は 10 分ごとに風を取り直す (キャッシュに当たれば通信なし)。
 */

/** 再取得の間隔 (ms)。キャッシュ (10 分) より長めに開けて通信を節約。 */
const REFRESH_INTERVAL_MS = 10 * 60 * 1000;

/** 分類ごとのラベル。 */
const KIND_LABEL: Record<WindKind, string> = {
  head: '向かい風',
  cross: '横風',
  tail: '追い風',
};

/**
 * 進行方位を計算する。
 *
 * - ナビ中: ヘディング (実測の進行方位) を優先。無ければ
 *   現在地 → その先のルート上の点の方位角。
 * - ルート確認中: ルート始点から最初の区間の方位角 (進む向き)。
 *
 * routeCoords はルート geometry ([lng, lat] タプル列)。
 */
function resolveHeading(
  routeCoords: [number, number][],
  inNavigation: boolean,
): number | null {
  const location = useLocationStore.getState();
  const current = location.demoPosition ?? location.position;

  if (inNavigation && current) {
    const heading = location.heading;
    // 進行先の目安: ルート上の 80m 先の点。
    const cumulative = cumulativeDistances(routeCoords);
    let target = routeCoords[routeCoords.length - 1];
    for (let i = 0; i < cumulative.length; i += 1) {
      if (cumulative[i] >= 80) {
        target = routeCoords[i];
        break;
      }
    }
    return courseHeading(heading, current, {
      longitude: target[0],
      latitude: target[1],
    });
  }

  // ルート確認中: 始点から数点先への方位角で「これから進む向き」を出す。
  if (routeCoords.length >= 2) {
    const aheadIndex = Math.min(routeCoords.length - 1, 5);
    const [firstLng, firstLat] = routeCoords[0];
    const [aheadLng, aheadLat] = routeCoords[aheadIndex];
    return courseHeading(
      null,
      { longitude: firstLng, latitude: firstLat },
      { longitude: aheadLng, latitude: aheadLat },
    );
  }
  return null;
}

/**
 * 風速ピルの**本体 (配置なし)**。失敗時は null を返して何も描画しない。
 *
 * ナビ中は NavBanner 直下のサブ行 (デモチップの右) に、
 * ルート確認中は {@link WindIndicator} の絶対ラッパー越しに置かれる。
 * 配置を持たないので、どちらの場所でも**同じ高さ・同じ見た目**で並ぶ。
 */
export function WindPill(): React.JSX.Element | null {
  const palette = useAppTheme();
  const route = useSelectedRoute();
  const mode = useAppStore((state) => state.mode);
  const origin = useAppStore((state) => state.origin);
  const inNavigation = mode === 'navigating';

  // 表示位置の基準点: ナビ中は現在地、ルート確認中は出発地 (無ければ現在地)。
  const location = useLocationStore((state) => state.position);
  const demoPosition = useLocationStore((state) => state.demoPosition);
  const base =
    inNavigation || !origin
      ? (demoPosition ?? location)
      : {
          latitude: origin.latitude,
          longitude: origin.longitude,
        };

  const [wind, setWind] = useState<WindInfo | null>(null);
  const baseLat = base?.latitude ?? null;
  const baseLon = base?.longitude ?? null;

  // 風の取得 (キャッシュで 10 分に 1 回程度しか通信しない)。
  useEffect(() => {
    if (baseLat == null || baseLon == null) return;
    let cancelled = false;
    const controller = new AbortController();
    void fetchWind(baseLat, baseLon, controller.signal).then((w) => {
      if (!cancelled) setWind(w);
    });
    const timer = setInterval(() => {
      void fetchWind(baseLat, baseLon, controller.signal).then((w) => {
        if (!cancelled) setWind(w);
      });
    }, REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [baseLat, baseLon]);

  if (!wind || !route || route.geometry.coordinates.length < 2 || !base) {
    return null;
  }

  const heading = resolveHeading(route.geometry.coordinates, inNavigation);
  if (heading == null) return null;

  const relative = computeRelativeWind(wind.directionDeg, heading);

  // 分類ごとの色: 向かい風 = コーラルレッド / 追い風 = グリーン / 横風 = ブルー。
  const color =
    relative.kind === 'head'
      ? palette.danger
      : relative.kind === 'tail'
        ? palette.success
        : palette.accent;

  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: palette.glass,
          borderColor: palette.border,
        },
      ]}
      accessibilityLabel={`風の情報 ${KIND_LABEL[relative.kind]} 風速 ${wind.speedMs.toFixed(
        1,
      )} メートル毎秒`}
    >
      {/* 風が吹いていく向き (進行方向 = 上 を基準に回転)。 */}
      <View style={{ transform: [{ rotate: `${relative.arrowRotationDeg}deg` }] }}>
        <Ionicons name="navigate" size={13} color={color} />
      </View>
      <Text style={[styles.text, { color }]} numberOfLines={1}>
        {KIND_LABEL[relative.kind]} {wind.speedMs.toFixed(1)}m/s
      </Text>
    </View>
  );
}

/**
 * ルート確認中 (route_select) 用の**絶対配置ラッパー**。
 *
 * ナビ中は NavBanner 直下のサブ行に `WindPill` を置くため、
 * このラッパーは使わない。上部バー (RouteTopBar) の真下、
 * バナー右端と同じ 12dp の線に右揃えで浮かせる。
 */
export const WindIndicator = memo(function WindIndicator(): React.JSX.Element | null {
  const insets = useSafeAreaInsets();

  return (
    // 左右いっぱいのラッパーで右端を揃える (バナーの内容右端 = 12dp と一致)。
    <View style={[styles.wrapper, { top: insets.top + 62 }]} pointerEvents="none">
      <WindPill />
    </View>
  );
});

const styles = StyleSheet.create({
  /** バナー右端 (12dp) に右揃えで置くための左右いっぱいのラッパー。 */
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'flex-end',
    paddingRight: 12,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: 132,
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
