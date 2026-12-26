import type { RouteOption, RoutePlan } from '../types';

/**
 * ルート案 (メイン + 代替) を 1 本のリストにまとめる。
 *
 * 地図の描画・一覧表示・バッジ表示で同じ並び順を使うため、
 * ここから取り出す。
 */
export function routeOptionsOf(plan: RoutePlan | null | undefined): RouteOption[] {
  if (!plan) return [];
  return [plan.primary, ...plan.alternatives];
}

