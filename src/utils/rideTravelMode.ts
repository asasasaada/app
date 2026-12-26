import type { RideTrackPoint, TravelMode } from '../types';

/**
 * 走行記録の移動手段 (自転車 / 車 / 徒歩) の自動判別と表示のユーティリティ。
 *
 * GPS 軌跡の速度分布から移動手段を推定し、速度カラーマップの帯域と
 * 消費カロリー (METs 係数) を手段に合わせて切り替える。
 */

/** 速度 (km/h) の帯。色は RideTrackMap の `speedBandColor` が使う。 */
export interface SpeedBand {
  label: string;
  /** この帯の下限 (km/h、以上)。 */
  minKmh: number;
  color: string;
}

/** 移動手段ごとの速度帯 (歩行は低速域に細かく分ける)。 */
export const SPEED_BANDS_BY_MODE: Record<TravelMode, SpeedBand[]> = {
  // 徒歩: 0〜10 km/h。
  walking: [
    { label: '停止', minKmh: 0, color: '#3B82F6' },
    { label: 'ゆっくり', minKmh: 2.5, color: '#10B981' },
    { label: '歩行', minKmh: 4, color: '#F59E0B' },
    { label: '速歩き', minKmh: 6.5, color: '#EF4444' },
  ],
  // 自転車: 0〜35 km/h (従来の 4 帯)。
  cycling: [
    { label: '停止', minKmh: 0, color: '#3B82F6' },
    { label: '巡航', minKmh: 10, color: '#10B981' },
    { label: '高速', minKmh: 18, color: '#F59E0B' },
    { label: 'スプリント', minKmh: 25, color: '#EF4444' },
  ],
  // 車: 0〜80 km/h。
  driving: [
    { label: '停止', minKmh: 0, color: '#3B82F6' },
    { label: '市街地', minKmh: 15, color: '#10B981' },
    { label: '幹線', minKmh: 40, color: '#F59E0B' },
    { label: '高速', minKmh: 60, color: '#EF4444' },
  ],
};

/**
 * 移動手段ごとの代謝当量 (METs)。
 *
 * - 徒歩 (普通の速さ) ≈ 3.5 METs
 * - 自転車 (時速 16〜19km のシチュエーション) ≈ 6.8 METs
 * - 車運転 ≈ 1.5 METs (ほぼ安静)
 */
export const METS_BY_MODE: Record<TravelMode, number> = {
  walking: 3.5,
  cycling: 6.8,
  driving: 1.5,
};

/** 消費カロリー計算に使う既定体重 (kg)。 */
export const DEFAULT_RIDER_WEIGHT_KG = 65;

/**
 * GPS 軌跡の速度分布から移動手段を推定する。
 *
 * - 最高速度が 40km/h 超 (市街地では自転車で出ない速さ) → 車
 * - 巡航速度 (移動中の平均) が 8.5km/h 超、または最高 15km/h 超 → 自転車
 * - それ以外 → 徒歩
 *
 * 記録点が少なすぎる / 速度が全て不明のときは自転車 (従来表示) を返す。
 */
export function detectTravelMode(track: RideTrackPoint[]): TravelMode {
  const speeds = track
    .map((point) => point.speed)
    .filter((speed): speed is number => typeof speed === 'number' && speed >= 0);
  if (speeds.length < 5) return 'cycling';

  const maxKmh = Math.max(...speeds) * 3.6;
  // 巡航速度: 上位 25% の平均 (信号待ちの 0km/h を除く考えかた)。
  const sorted = [...speeds].sort((a, b) => a - b);
  const topQuarter = sorted.slice(Math.floor(sorted.length * 0.75));
  const cruiseKmh = (topQuarter.reduce((sum, v) => sum + v, 0) / topQuarter.length) * 3.6;

  if (maxKmh > 40 || cruiseKmh > 25) return 'driving';
  if (maxKmh > 15 || cruiseKmh > 8.5) return 'cycling';
  return 'walking';
}

/**
 * 移動手段に合わせた消費カロリー (kcal) を推定する。
 *
 * `kcal = METs × 体重 (kg) × 走行時間 (h)`。
 * 走行時間は正味移動時間 (movingMs) を使う。
 */
export function estimateCalories(
  mode: TravelMode,
  distanceMeters: number,
  movingMs: number,
  weightKg: number = DEFAULT_RIDER_WEIGHT_KG,
): number {
  const hours = movingMs / 3_600_000;
  if (hours <= 0 || distanceMeters <= 0) return 0;
  return METS_BY_MODE[mode] * weightKg * hours;
}
