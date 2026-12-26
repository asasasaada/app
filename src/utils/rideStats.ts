import type { RideSummary, TravelMode } from '../types';
import { METS_BY_MODE } from './rideTravelMode';

/**
 * 累積サイクリング統計の計算。
 *
 * ライドログ一覧のダッシュボード (総走行距離・正味走行時間・
 * 累計獲得標高・推定消費カロリー) で使う集計ユーティリティ。
 * 削除や連結のたびに `rides` から再計算すれば、表示は常に最新になる。
 */

/**
 * ライダーの体重 (kg)。
 *
 * 体重設定はまだ無いので固定値。カロリー推定は METs 法なので、
 * 体重を変えたいときはこの定数 (または設定値) を掛け替えるだけ。
 */
const RIDER_WEIGHT_KG = 65;

/**
 * 平均速度 (km/h) から自転車走行の METs を求める。
 *
 * Compendium of Physical Activities の自転車 (-effort 別) の値をおおよそ
 * 準拠し、12km/h 未満のゆっくり走行から 25km/h 超の高速走行まで段階化。
 */
export function cyclingMet(speedKmh: number): number {
  if (!Number.isFinite(speedKmh) || speedKmh <= 0) return 1.0;
  if (speedKmh < 12) return 4.0; //  〜12km/h: かなりゆっくり
  if (speedKmh < 16) return 5.8; //  12〜16km/h: ゆっくり
  if (speedKmh < 19) return 6.8; //  16〜19km/h: 日常的なペース
  if (speedKmh < 22) return 8.0; //  19〜22km/h: 中程度
  if (speedKmh < 25) return 10.0; // 22〜25km/h: 速い
  return 12.0; //  25km/h超: レース級
}

/**
 * 走行 1 件の推定消費カロリー (kcal)。
 *
 * kcal = METs × 体重(kg) × 正味走行時間(h)。
 * 旧形式の記録 (movingMs 無し) は総経過時間で代用する。
 */
export function estimateRideCalories(ride: {
  movingMs: number;
  durationMs: number;
  averageSpeedKmh: number;
  travelMode?: TravelMode;
}): number {
  const movingMs = ride.movingMs > 0 ? ride.movingMs : ride.durationMs;
  const hours = movingMs / 3_600_000;
  // 自転車は速度帯で METs を細かく変える。車 / 徒歩は固定 METs。
  const met =
    ride.travelMode === 'driving'
      ? METS_BY_MODE.driving
      : ride.travelMode === 'walking'
        ? METS_BY_MODE.walking
        : cyclingMet(ride.averageSpeedKmh);
  return met * RIDER_WEIGHT_KG * hours;
}

/** 期間フィルタの種別。 */
export type RideStatsPeriod = 'month' | 'all';

/** 累積統計の集計結果。 */
export interface RideStatsTotals {
  /** 集計した記録の件数。 */
  rideCount: number;
  /** 合計走行距離 (m)。 */
  totalDistanceMeters: number;
  /** 合計正味走行時間 (ms)。旧形式は総経過時間で代用。 */
  movingMs: number;
  /** 合計獲得標高 (m)。 */
  elevationGainMeters: number;
  /** 推定消費カロリーの合計 (kcal)。 */
  calories: number;
}

/** 現在月の開始時刻 (ローカル時刻の 1 日 0:00) を返す。 */
export function startOfCurrentMonth(now: number): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

/**
 * 「今月」タブの起点となる月の開始時刻 (60 秒キャッシュ)。
 *
 * `Date.now()` を直接レンダラー側から呼ぶと React Compiler の
 * 純粋性ルールに触れるため、UI 側はこの関数経由で取得する。
 */
let monthStartCache: { value: number; at: number } | null = null;

export function currentMonthStart(): number {
  const now = Date.now();
  if (monthStartCache == null || now - monthStartCache.at > 60_000) {
    monthStartCache = { value: startOfCurrentMonth(now), at: now };
  }
  return monthStartCache.value;
}

/** 期間でライド一覧を絞り込む。 */
export function filterRidesByPeriod(
  rides: RideSummary[],
  period: RideStatsPeriod,
  now: number,
): RideSummary[] {
  if (period === 'all') return rides;
  const start = startOfCurrentMonth(now);
  return rides.filter((ride) => ride.startedAt >= start);
}

/** ライド一覧を集計する (距離・時間・標高・カロリー)。 */
export function summarizeRides(rides: RideSummary[]): RideStatsTotals {
  let totalDistanceMeters = 0;
  let movingMs = 0;
  let elevationGainMeters = 0;
  let calories = 0;

  for (const ride of rides) {
    totalDistanceMeters += ride.distanceMeters;
    movingMs += ride.movingMs > 0 ? ride.movingMs : ride.durationMs;
    elevationGainMeters += Math.max(0, ride.elevationGainMeters);
    calories += estimateRideCalories(ride);
  }

  return {
    rideCount: rides.length,
    totalDistanceMeters,
    movingMs,
    elevationGainMeters,
    calories,
  };
}
