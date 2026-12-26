import type { RouteOption } from '../types';
import {
  gradeBandOf,
  GRADE_WINDOW_MIN_METERS,
  type GradeBand,
} from './elevation';
import { haversine, validMapCoordinates } from './geo';

/**
 * パーソナル到着予想エンジンの **純粋計算部**。
 *
 * 学習データの保存 (AsyncStorage) や走行ログの読み込み (expo-file-system)
 * を持たない純粋なモジュールとして分離している。これは `check:navigation`
 * などの検証スクリプトが ES2020 + ネイティブモジュール無しで
 * `cyclingDuration.ts` をコンパイル・実行するため (純粋な依存列にしないと
 * 実行時にネイティブサービスの require で落ちる)。
 *
 * - 学習・永続化は `services/personalEtaEngine.ts` (この純粋部を使う)
 * - 所要時間計算は `utils/cyclingDuration.ts` → この純粋部
 *
 * 計算の考え方:
 *
 * - ルートを頂点間のセグメントに分解し、各セグメントの距離と標高勾配
 *   に対して学習済みの平坦 / 上り / 下り速度を適用する
 * - 信号待ち: ルート上の信号機の数 × 学習済み平均待ち秒数
 *   (信号機の数は `trafficSignals.ts` が取得成功時に
 *   `noteRouteSignalCount` で書き込んだキャッシュを使い、
 *   無ければ距離ベースの推定へフォールバック)
 * - 方向転換マニューバ: 従来モデルと同じ +18 秒 / 回
 */

/** 勾配帯 (`elevation.ts` の共通型 — 平坦 / 上り / 下り)。 */
export type { GradeBand } from './elevation';

/** 学習済みパーソナル ETA プロファイル。 */
export interface PersonalEtaProfile {
  /** 平坦 (−2.5% 〜 +2.5%) の実測平均巡航速度 (km/h)。 */
  flatSpeedKmh: number;
  /** 上り坂 (+2.5% 以上) の実測平均巡航速度 (km/h)。 */
  uphillSpeedKmh: number;
  /** 下り坂 (−2.5% 以下) の実測平均巡航速度 (km/h)。 */
  downhillSpeedKmh: number;
  /** 学習に使った走行ログの件数 (0 = 未学習)。 */
  learnedRideCount: number;
  /** 学習に使った信号待ちサンプルの総数 (0 = 信号データ無し)。 */
  signalSampleCount: number;
  /** 学習済みの平均信号待ち時間 (秒)。データ無し時は DEFAULT。 */
  averageSignalWaitSeconds: number;
  /** 実データで学習済みか (false = デフォルト値 / 従来モデル)。 */
  learned: boolean;
  /** 最終学習時刻 (epoch ms)。未学習は 0。 */
  updatedAt: number;
}

/** 「走行中」とみなす最低速度 (km/h)。これ未満は信号待ち・完全停止。 */
export const MOVING_MIN_KMH = 2.0;

/** 巡航サンプルとして採用する速度の下限 (km/h)。それ未満はろのろ区間。 */
export const CRUISE_MIN_KMH = 5.0;

/** 巡航サンプルとして採用する速度の上限 (km/h)。超過は車移動などの混入。 */
export const CRUISE_MAX_KMH = 40.0;

/** デフォルト基準値 (未学習時に使う)。 */
export const DEFAULT_FLAT_SPEED_KMH = 15.0;
export const DEFAULT_UPHILL_SPEED_KMH = 11.0;
export const DEFAULT_DOWNHILL_SPEED_KMH = 22.0;
export const DEFAULT_SIGNAL_WAIT_SECONDS = 30;

/** 勾配の採用上限 (|%|)。GPS 標高ノイズで極端な値になるのを防ぐ。 */
const GRADE_MAX_ABS_PERCENT = 25;

/** 方向転換ペナルティ (cyclingDuration.ts の従来値と同じ)。 */
const TURN_PENALTY_S = 18;

/** 信号機の実測キャッシュの有効時間 (ms)。 */
const SIGNAL_COUNT_TTL_MS = 60 * 60 * 1000;

/** 信号機が無いときの距離ベース推定間隔 (m・約 350m に 1 回)。 */
const SIGNAL_ESTIMATE_SPACING_M = 350;

/** 信号待ちペナルティの上限件数 (異常な大量ヒットのInsurance)。 */
const SIGNAL_COUNT_MAX = 100;

/** 未学習時のデフォルトプロファイル。 */
export function defaultPersonalEtaProfile(): PersonalEtaProfile {
  return {
    flatSpeedKmh: DEFAULT_FLAT_SPEED_KMH,
    uphillSpeedKmh: DEFAULT_UPHILL_SPEED_KMH,
    downhillSpeedKmh: DEFAULT_DOWNHILL_SPEED_KMH,
    learnedRideCount: 0,
    signalSampleCount: 0,
    averageSignalWaitSeconds: DEFAULT_SIGNAL_WAIT_SECONDS,
    learned: false,
    updatedAt: 0,
  };
}

/**
 * 現在のプロファイルを **同期的** に取得する。
 *
 * 未ロード (起動直後・未学習) でもデフォルト値を返すので、所要時間
 * 計算などの同期パスから安全に呼べる。実データは学習エンジン
 * (`services/personalEtaEngine.ts`) がロード・学習後に
 * `setPersonalEtaProfileCache` で差し込む。
 */
export function personalEtaProfileSync(): PersonalEtaProfile {
  return cachedProfile ?? defaultPersonalEtaProfile();
}

/** モジュール単位のプロファイルキャッシュ。 */
let cachedProfile: PersonalEtaProfile | null = null;

/** 学習エンジンが最新プロファイルを差し込むための口。 */
export function setPersonalEtaProfileCache(profile: PersonalEtaProfile): void {
  cachedProfile = profile;
}

/**
 * 勾配帯に対応する学習済み速度 (km/h) を返す。
 */
export function bandSpeedFor(profile: PersonalEtaProfile, band: GradeBand): number {
  if (band === 'uphill') return profile.uphillSpeedKmh;
  if (band === 'downhill') return profile.downhillSpeedKmh;
  return profile.flatSpeedKmh;
}

/** 信号機の実測件数キャッシュ (幾何キー → 件数)。 */
const signalCountCache = new Map<string, { count: number; fetchedAt: number }>();

/** ルート幾何のキー (trafficSignals.ts と同じ構成・独立に持つ純粋関数)。 */
function routeGeometryKey(coordinates: [number, number][]): string {
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  return `${coordinates.length}-${first?.[0].toFixed(5)},${first?.[1].toFixed(5)}-${last?.[0].toFixed(5)},${last?.[1].toFixed(5)}`;
}

/**
 * Overpass からルート上の信号機を取得したサービスが、実測件数を
 * この純粋モジュールへ書き込むための口 (取得成功時・失敗時は呼ばない)。
 */
export function noteRouteSignalCount(coordinates: [number, number][], count: number): void {
  const valid = validMapCoordinates(coordinates);
  if (valid.length < 2 || count < 0) return;
  signalCountCache.set(routeGeometryKey(valid), { count, fetchedAt: Date.now() });
  // 上限を超えたら古いものから掃除 (TTL 切れを先に落とす)。
  if (signalCountCache.size > 40) {
    const now = Date.now();
    for (const [key, entry] of signalCountCache) {
      if (now - entry.fetchedAt >= SIGNAL_COUNT_TTL_MS) signalCountCache.delete(key);
    }
  }
}

/**
 * ルート上の信号機の数を **同期的** に取得する (キャッシュ済みのみ)。
 *
 * `noteRouteSignalCount` で書き込まれた実測があればそれを返す。
 * 無ければ null (呼び出し側は距離ベースの推定へフォールバック)。
 */
export function cachedSignalCountFor(coordinates: [number, number][]): number | null {
  const valid = validMapCoordinates(coordinates);
  if (valid.length < 2) return null;
  const cached = signalCountCache.get(routeGeometryKey(valid));
  if (!cached || Date.now() - cached.fetchedAt >= SIGNAL_COUNT_TTL_MS) return null;
  return cached.count;
}

/**
 * ルート 1 本の所要時間 (秒) を **学習済みプロファイル** で計算する。
 *
 * @returns 所要時間 (秒)。距離が非有限・負のときは Infinity
 *          (呼び出し側で従来モデルへフォールバックする)。
 */
export function personalRouteDurationFor(
  option: RouteOption,
  profile: PersonalEtaProfile,
  turnCount: number,
): number {
  const coordinates = option.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return Infinity;
  if (!Number.isFinite(option.distance) || option.distance <= 0) return Infinity;

  const elevations = Array.isArray(option.elevations) ? option.elevations : null;

  let movingSeconds = 0;
  let coveredMeters = 0;

  /**
   * 勾配は **直近 30m 以上の区間の標高差**から出す (v2.1.4)。
   * 1 頂点ごとの短いセグメント (数 m) で前後の標高差を割ると、
   * GPS 標高誤差 (±1m) がそのまま勾配の誤差になって
   * 上り / 下り判定が頻繁にブレるため。窓が 30m に達した時点で
   * 窓内の標高差 / 距離で勾配率 (%) を出し、窓内の全セグメントに
   * 同じ帯を適用する。標高が無いルートは全区間を平坦速度で計算。
   */
  let windowDistanceM = 0;
  let windowRiseM = 0;
  /** 帯が確定するまで待っているセグメントの距離 (m)。 */
  const pendingSegmentDistances: number[] = [];

  const flushPending = (band: GradeBand): void => {
    const speedKmh = bandSpeedFor(profile, band);
    if (Number.isFinite(speedKmh) && speedKmh > 0) {
      const mps = (speedKmh * 1000) / 3600;
      for (const distance of pendingSegmentDistances) {
        movingSeconds += distance / mps;
        coveredMeters += distance;
      }
    }
    pendingSegmentDistances.length = 0;
    windowDistanceM = 0;
    windowRiseM = 0;
  };

  for (let i = 1; i < coordinates.length; i += 1) {
    const [aLng, aLat] = coordinates[i - 1]!;
    const [bLng, bLat] = coordinates[i]!;
    const segment = haversine(
      { latitude: aLat, longitude: aLng },
      { latitude: bLat, longitude: bLng },
    );
    if (!(segment > 0)) continue;

    const aEle = elevations?.[i - 1];
    const bEle = elevations?.[i];
    const hasSegmentElevation =
      typeof aEle === 'number' &&
      typeof bEle === 'number' &&
      Number.isFinite(aEle) &&
      Number.isFinite(bEle);

    pendingSegmentDistances.push(segment);
    if (hasSegmentElevation) {
      windowDistanceM += segment;
      windowRiseM += (bEle as number) - (aEle as number);
    }

    if (!hasSegmentElevation) {
      // 標高が取れない区間は 1 セグメントずつ平坦として処理する。
      flushPending('flat');
      continue;
    }

    // 窓が 30m に達したら勾配を確定して待ち分を流し込む。
    if (windowDistanceM >= GRADE_WINDOW_MIN_METERS) {
      const gradePercent = (windowRiseM / windowDistanceM) * 100;
      const band: GradeBand =
        Math.abs(gradePercent) <= GRADE_MAX_ABS_PERCENT
          ? gradeBandOf(gradePercent)
          : 'flat';
      flushPending(band);
    }
  }

  // 末尾の 30m に満たない窓は平坦として処理する。
  if (pendingSegmentDistances.length > 0) {
    flushPending('flat');
  }

  // セグメント計算が失敗 (座標が極端に少ない等) のときは従来へ返す。
  if (coveredMeters <= 0 || !Number.isFinite(movingSeconds)) return Infinity;

  // 方向転換ペナルティ (従来モデルと同じ値)。
  const turnPenalty = Math.max(0, turnCount) * TURN_PENALTY_S;

  // 信号待ち: 実データ (Overpass キャッシュ) があればそれを使い、
  // 無ければ距離ベースの推定。
  const measuredSignalCount = cachedSignalCountFor(coordinates);
  const signalCount =
    measuredSignalCount != null
      ? measuredSignalCount
      : Math.round(coveredMeters / SIGNAL_ESTIMATE_SPACING_M);
  const waitSeconds = Math.max(
    0,
    profile.averageSignalWaitSeconds || DEFAULT_SIGNAL_WAIT_SECONDS,
  );
  const signalPenalty =
    Math.min(SIGNAL_COUNT_MAX, Math.max(0, signalCount)) * waitSeconds;

  return movingSeconds + turnPenalty + signalPenalty;
}
