import { useMemo } from 'react';
import { useAppStore, selectedIndexFor } from '../store/useAppStore';
import type { RouteOption, RoutePlan, TravelMode } from '../types';
import { routeOptionsOf } from '../utils/routes';

/**
 * 現在の移動手段におけるルート案 (メイン + 代替) を返す。
 *
 * 移動手段を変えると別のルート案に切り替わる。
 */
export function useActiveRoutePlan(): RoutePlan | null {
  const travelMode = useAppStore((state) => state.travelMode);
  const routePlans = useAppStore((state) => state.routePlans);
  return routePlans[travelMode] ?? null;
}

/**
 * 選択中のルートを引数から求める (フックの外からも使える版)。
 *
 * ストアを購読しないため、ナビの音声のように
 * 「状態が変わった瞬間にだけ反応したい」処理から呼び出せる。
 */
export function pickSelectedRoute(
  routePlans: Partial<Record<TravelMode, RoutePlan>>,
  selectedRouteIndexes: Record<TravelMode, number>,
  travelMode: TravelMode,
): RouteOption | null {
  const options = routeOptionsOf(routePlans[travelMode]);
  if (options.length === 0) return null;

  const index = selectedIndexFor(routePlans, selectedRouteIndexes, travelMode);
  return options[index] ?? null;
}

/**
 * 現在選ばれているルート (候補リストのうち index が選択されたもの) を返す。
 *
 * 地図の線・バッジ・ナビの進行状況はすべてこのルートを参照する。
 */
export function useSelectedRoute(): RouteOption | null {
  const travelMode = useAppStore((state) => state.travelMode);
  const routePlans = useAppStore((state) => state.routePlans);
  const selectedRouteIndexes = useAppStore((state) => state.selectedRouteIndexes);

  return useMemo(
    () => pickSelectedRoute(routePlans, selectedRouteIndexes, travelMode),
    [routePlans, selectedRouteIndexes, travelMode],
  );
}
