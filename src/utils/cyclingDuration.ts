/**
 * リアルな自転車の所要時間を推定する計算モデル。
 *
 * 従来の「距離 ÷ 固定速度」(OSRM / ORS が返す所要時間) は、信号待ちや
 * 曲がり角での減速、坂道での失速が反映されず、実走感覚より短く出る。
 * このモデルは **距離・獲得標高 (上り累積)・方向転換 (マニューバ) 数・
 * 信号待ち** を組み合わせて、現実の走行感覚に近い所要時間 (秒) を出す。
 *
 * - ベース走行時間: 総距離 ÷ 巡航速度 (既定 10.0 km/h = 2.78 m/s)
 * - 上り坂ペナルティ: 獲得標高 10m あたり +22 秒 (急勾配はさらに微増)
 * - 交差点・減速ペナルティ: 方向転換マニューバ 1 回あたり +18 秒
 * - 信号待ち補正: 総距離 1km あたり +35 秒
 *   (300〜400m ごとの信号 / 一時停止での減速・停車の平均待ち時間)
 *
 * **車・徒歩モードには適用しない** (従来の所要時間のまま)。
 */

import type { CyclingPace, RouteOption, TravelMode } from '../types';
import { routeElevationProfile, type SteepClimb } from './elevation';
import {
  personalEtaProfileSync,
  personalRouteDurationFor,
} from './personalEta';

/**
 * 自転車の巡航ペース設定 → 実走速度 (km/h) の対応。
 *
 * 設定画面で選んだペースがベース走行時間にそのまま反映される。
 * 実走検証 (v2.1.1) でエンジン返却値ままだと実感より速く出るため、
 * **基準 (ふつう) を 10km/h** に下方修正した (勾配・信号補正は従来どおり
 * 上乗せされるので、街乗りの総所要時間はおおむね以前の実感と一致する)。
 */
export const CYCLING_PACE_KMH: Record<CyclingPace, number> = {
  slow: 9,
  normal: 10,
  fast: 14,
};

/** 巡航ペース設定を巡航速度 (km/h) に変換する。 */
export function cyclingCruiseSpeedKmh(pace: CyclingPace): number {
  return CYCLING_PACE_KMH[pace] ?? 10.0;
}

/**
 * 自転車ルートの所要時間を算出するときのパラメータ。
 */
export interface CyclingDurationParams {
  /** ルートの総距離 (m)。 */
  distanceMeters: number;
  /** ルートの累積獲得標高 (m)。標高データが無いときは 0。 */
  ascentMeters?: number;
  /**
   * うち急勾配区間 (平均斜度 6% 以上) の獲得標高 (m)。
   * あると「急勾配でさらに失速する」分を微増させる。
   */
  steepAscentMeters?: number;
  /** 方向転換 (右折・左折・Uターン・ロータリー等) の回数。 */
  turnCount?: number;
  /** 巡航速度 (km/h)。未指定なら 10.0。 */
  cruiseSpeedKmh?: number;
}

/** 上り坂ペナルティ: 獲得標高 10m あたりに加算する秒数。 */
export const CLIMB_PENALTY_S_PER_10M = 22;

/** 急勾配区間 (斜度 6% 以上) の追加ペナルティ: 獲得標高 10m あたりの秒数。 */
export const STEEP_CLIMB_EXTRA_S_PER_10M = 8;

/** 交差点・減速ペナルティ: 方向転換 1 回あたりに加算する秒数。 */
export const TURN_PENALTY_S = 18;

/** 信号待ち補正: 総距離 1km あたりに加算する秒数。 */
export const SIGNAL_WAIT_S_PER_KM = 35;

/** 急勾配とみなす平均斜度 (%)。elevation.ts の激坂判定と同じ基準。 */
const STEEP_GRADE_PERCENT = 6;

/**
 * リアル自転車所要時間 (秒)。
 *
 * 4 つの要素 (ベース走行・上り坂・交差点減速・信号待ち) を合計する。
 * ルートデータに標高やマニューバが無い (取れなかった) 場合は、
 * その要素のペナルティが 0 になるだけで壊れない。
 *
 * @returns 所要時間 (秒)。距離が非有限・負のときは Infinity (呼び出し側で
 *          従来の所要時間へフォールバックする)。
 */
export function calculateRealisticCyclingDuration(
  params: CyclingDurationParams,
): number {
  const { distanceMeters } = params;
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) return Infinity;

  const cruiseSpeedKmh =
    params.cruiseSpeedKmh != null && params.cruiseSpeedKmh > 0
      ? params.cruiseSpeedKmh
      : 10.0;
  const cruiseSpeedMps = (cruiseSpeedKmh * 1000) / 3600;

  // 1. ベース走行時間。
  const baseSeconds = distanceMeters / cruiseSpeedMps;

  // 2. 上り坂ペナルティ (獲得標高 10m あたり +22 秒)。
  const ascentMeters = Math.max(0, params.ascentMeters ?? 0);
  const climbPenalty = (ascentMeters / 10) * CLIMB_PENALTY_S_PER_10M;

  // 急勾配区間の微増 (斜度 6% 以上の上りのみ、さらに +8 秒 / 10m)。
  const steepAscentMeters = Math.min(
    ascentMeters,
    Math.max(0, params.steepAscentMeters ?? 0),
  );
  const steepPenalty = (steepAscentMeters / 10) * STEEP_CLIMB_EXTRA_S_PER_10M;

  // 3. 交差点・減速ペナルティ (方向転換 1 回あたり +18 秒)。
  const turnPenalty = Math.max(0, params.turnCount ?? 0) * TURN_PENALTY_S;

  // 4. 信号待ち・市街地ストップ補正 (1km あたり +35 秒)。
  const signalPenalty = (distanceMeters / 1000) * SIGNAL_WAIT_S_PER_KM;

  return baseSeconds + climbPenalty + steepPenalty + turnPenalty + signalPenalty;
}

/**
 * ルート案から自転車モデルの入力を組み立てて所要時間 (秒) を出す。
 *
 * - 獲得標高・急勾配区間は elevation.ts のキャッシュ済みプロファイル
 *   (`routeElevationProfile`) から取る。標高データが無いルートでは 0。
 * - 方向転換数は案内ステップのマニューバから数える
 *   (depart / arrive / new name / 直進 は数えない)。
 */
export function realisticCyclingDurationFor(
  option: RouteOption,
  cruiseSpeedKmh: number = 10.0,
): number {
  // 標高プロファイル (WeakMap キャッシュ付き・同参照の再計算は起きない)。
  let ascentMeters = 0;
  let steepAscentMeters = 0;
  const profile = routeElevationProfile(option);
  if (profile) {
    ascentMeters = profile.totalGainMeters;
    steepAscentMeters = profile.climbs
      .filter((climb: SteepClimb) => climb.averageGradePercent >= STEEP_GRADE_PERCENT)
      .reduce((sum, climb) => sum + climb.gainMeters, 0);
  }

  return calculateRealisticCyclingDuration({
    distanceMeters: option.distance,
    ascentMeters,
    steepAscentMeters,
    turnCount: countTurningManeuvers(option),
    cruiseSpeedKmh,
  });
}

/**
 * 表示に使う所要時間 (秒)。
 *
 * 自転車モードなら **学習済みパーソナル ETA** (脚力・速度特性を
 * 反映した値。未学習なら従来のリアル計算モデル)、車・徒歩なら
 * ルーティングエンジンの値をそのまま返す。**すべての所要時間表示
 * (地図バッジ・経路確認シート・ETA) はこの関数を通す**。
 */
export function displayDurationFor(
  option: RouteOption,
  travelMode: TravelMode,
  cruiseSpeedKmh: number = 10.0,
): number {
  if (travelMode !== 'cycling') return option.duration;

  // 学習済みプロファイルがあれば、ルートを勾配帯ごとのセグメントに
  // 分解して学習速度を適用する (信号待ちも実測ベース)。
  const profile = personalEtaProfileSync();
  if (profile.learned) {
    const personal = personalRouteDurationFor(
      option,
      profile,
      countTurningManeuvers(option),
    );
    if (Number.isFinite(personal)) return personal;
  }

  // 未学習 or パーソナル計算不能 → 従来のリアル計算モデル。
  const realistic = realisticCyclingDurationFor(option, cruiseSpeedKmh);
  // 標高・ステップが取れず計算不能だったときは従来値へフォールバック。
  return Number.isFinite(realistic) ? realistic : option.duration;
}

/**
 * 案内ステップから「方向転換」の回数を数える。
 *
 * 右折・左折・Uターン・ロータリー等のマニューバだけを数え、
 * 出発 (depart) / 到着 (arrive) / 道路名の変更 (new name) /
 * 直進の continue は交差点ではないので数えない。
 */
export function countTurningManeuvers(option: RouteOption): number {
  let count = 0;
  for (const step of option.steps) {
    const type = step.maneuverType;
    const modifier = step.maneuverModifier ?? '';
    if (
      type === 'turn' ||
      type === 'fork' ||
      type === 'merge' ||
      type === 'roundabout' ||
      type === 'rotary' ||
      type === 'roundabout turn' ||
      type === 'end of road' ||
      // continue は「方向転換」を伴うときだけ数える
      // (straight / none はまっすぐ進むだけ)。
      (type === 'continue' &&
        modifier !== '' &&
        modifier !== 'straight' &&
        modifier !== 'none')
    ) {
      count += 1;
      continue;
    }
    // depart / arrive / new name / その他は方向転換ではない。
    if (
      modifier === 'uturn' ||
      modifier === 'sharp left' ||
      modifier === 'sharp right'
    ) {
      count += 1;
    }
  }
  return count;
}
