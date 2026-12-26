import type { RouteOption } from '../types';
import { cumulativeDistances } from './geo';

/**
 * ルートの高低差 (標高) プロファイル。
 *
 * ルート頂点ごとの標高列 (`RouteOption.elevations`) から
 *
 * - 総獲得標高・総損失標高
 * - 最大斜度 (%)
 * - グラフ描画用のサンプル列 (距離, 標高)
 * - 平均斜度が `STEEP_CLIMB_MIN_GRADE_PERCENT` 以上の「激坂」区間
 *
 * を計算する (純粋関数)。結果はルートごとに WeakMap でキャッシュし、
 * ナビ中に位置が更新されても計算し直さない。
 *
 * GPS/SRTM 由来の標高は ±1m 程度のノイズを含むため、
 * 移動平均で平滑化してから斜度と獲得標高を測る。
 */

/** 警告ピルの対象にする平均斜度 (%)。仕様: 6% 以上。 */
export const STEEP_CLIMB_MIN_GRADE_PERCENT = 6;

/**
 * 上り / 下り / 平坦を分ける勾配の境界 (%) (v2.1.4)。
 *
 * `+2.5%` 以上を上り坂、`-2.5%` 以下を下り坂、その間を平坦とする。
 * パーソナル ETA 学習 (`personalEta` / `personalEtaEngine`) と
 * サイコン表示 (`SpeedMeter`) の両方で同じ基準を使う。
 * 従来の ±2% では GPS 標高誤差 (±1m) で 30m 区間なら ±3.3% ふれて
 * 判定が頻繁にブレるため、2.5% に引き上げた。
 */
export const GRADE_BAND_THRESHOLD_PERCENT = 2.5;

/**
 * 勾配を算出するときの最小区間長 (m) (v2.1.4)。
 *
 * これより短い区間で前後の標高差から勾配を出すと、GPS 標高誤差が
 * そのまま勾配の誤差になる (30m なら ±1m 誤差が ±3.3%)。
 * 直近 30m 以上の移動区間の標高差から勾配率 (%) を算出する。
 */
export const GRADE_WINDOW_MIN_METERS = 30;

/** 勾配帯。 */
export type GradeBand = 'flat' | 'uphill' | 'downhill';

/** 勾配率 (%) を上り / 下り / 平坦の帯に分類する (仕様: ±2.5% 境界)。 */
export function gradeBandOf(gradePercent: number): GradeBand {
  if (gradePercent >= GRADE_BAND_THRESHOLD_PERCENT) return 'uphill';
  if (gradePercent <= -GRADE_BAND_THRESHOLD_PERCENT) return 'downhill';
  return 'flat';
}

/**
 * 激坂判定の最終フィルタに許す斜度のやりくり (%)。
 *
 * 区間検出は 6% 以上の窓だけで始まるが、移動平均の角丸めで
 * 区間全体の平均斜度は 1% 程度薄くなるため、そのぶんを許す。
 * (本物の 5% 坂は 6% を超える窓が現れないので検出対象にならない)
 */
const CLIMB_GRADE_TOLERANCE_PERCENT = STEEP_CLIMB_MIN_GRADE_PERCENT - 1;

/** 警告ピルを出す「この先」の距離帯 (m)。仕様: 前方 150〜300m。 */
const CLIMB_WARNING_AHEAD_MIN_M = 150;
export const CLIMB_WARNING_AHEAD_MAX_M = 300;

/** 斜度を測る窓の長さ (m)。短いとノイズ、長いと局所的な坂を見逃す。 */
const GRADE_WINDOW_M = 30;
/** 坂 (激坂区間) とみなす最小の長さ (m)。 */
const CLIMB_MIN_LENGTH_M = 50;
/** 区間をマージするときの最大の隙間 (m)。短い下りで長い坂を分断しない。 */
const CLIMB_MERGE_GAP_M = 60;
/** 標高のスムージング窓 (点数。前後 ±2 点の 5 点移動平均)。 */
const SMOOTH_HALF_WINDOW = 2;
/** この標高差 (m) 以下の変化はノイズとして獲得標高に数えない。 */
const GAIN_NOISE_THRESHOLD_M = 0.3;
/** 最大斜度を数えるための最小の標高差 (m)。 */
const GRADE_MIN_RISE_M = 1;

/** グラフ描画用のサンプル (ルート始点からの距離と標高)。 */
interface ElevationSample {
  /** ルート始点からの距離 (m)。 */
  distanceAlong: number;
  /** 標高 (m)。 */
  elevation: number;
}

/** 平均斜度がしきい値を超える上り坂区間。 */
export interface SteepClimb {
  /** 坂の始まり (ルート始点からの距離, m)。 */
  startDistance: number;
  /** 坂の終わり (m)。 */
  endDistance: number;
  /** 区間全体の平均斜度 (%)。 */
  averageGradePercent: number;
  /** 区間の獲得標高 (m)。 */
  gainMeters: number;
}

/** ルートの高低差プロファイル。 */
export interface RouteElevationProfile {
  /** 総獲得標高 (m)。 */
  totalGainMeters: number;
  /** 総損失標高 (m)。 */
  totalLossMeters: number;
  /** 最大斜度 (%, 上り)。緩やかなルートでは 0。 */
  maxGradePercent: number;
  /** 最大斜度だった位置 (ルート始点からの距離, m)。 */
  maxGradeDistanceAlong: number;
  /** グラフ描画用のサンプル列 (平滑化済み)。 */
  samples: ElevationSample[];
  /** 激坂区間の一覧 (始点距離の昇順)。 */
  climbs: SteepClimb[];
}

/** ルートごとのプロファイルキャッシュ (同一参照なら計算し直さない)。 */
const profileCache = new WeakMap<RouteOption, RouteElevationProfile | null>();

/**
 * ルートの標高列が使える状態か (座標と同じ長さで全要素が有限数)。
 */
export function hasRouteElevations(route: RouteOption): boolean {
  const elevations = route.elevations;
  if (!Array.isArray(elevations)) return false;
  if (elevations.length !== route.geometry.coordinates.length) return false;
  if (elevations.length < 2) return false;
  return elevations.every((value) => Number.isFinite(value));
}

/**
 * 中心移動平均で標高列を平滑化する。
 *
 * 端では窓を内側に詰める (利用できる点だけで平均する)。
 */
function smoothElevations(elevations: number[]): number[] {
  return elevations.map((_, index) => {
    let sum = 0;
    let count = 0;
    for (
      let offset = -SMOOTH_HALF_WINDOW;
      offset <= SMOOTH_HALF_WINDOW;
      offset += 1
    ) {
      const neighbor = elevations[index + offset];
      if (neighbor == null || !Number.isFinite(neighbor)) continue;
      sum += neighbor;
      count += 1;
    }
    return count > 0 ? sum / count : elevations[index];
  });
}

/**
 * ルートの高低差プロファイルを計算する。
 *
 * 標高データが無い・使えないときは null を返す
 * (高低差グラフと激坂警告はどちらも非表示になる)。
 * 結果はルートごとにキャッシュされる。
 */
export function routeElevationProfile(route: RouteOption): RouteElevationProfile | null {
  const cached = profileCache.get(route);
  if (cached !== undefined) return cached;

  const profile = computeRouteElevationProfile(route);
  profileCache.set(route, profile);
  return profile;
}

/** プロファイルの実体計算 (キャッシュなし)。 */
function computeRouteElevationProfile(route: RouteOption): RouteElevationProfile | null {
  if (!hasRouteElevations(route)) return null;

  const coords = route.geometry.coordinates;
  const distances = cumulativeDistances(coords);
  const raw = route.elevations as number[];
  const smoothed = smoothElevations(raw);

  /** グラフ用サンプル (距離, 平滑化標高)。 */
  const samples: ElevationSample[] = coords.map((_, index) => ({
    distanceAlong: distances[index],
    elevation: smoothed[index],
  }));

  /* --- 総獲得標高・総損失標高 (ノイズを除く) --- */
  let totalGain = 0;
  let totalLoss = 0;
  for (let i = 1; i < samples.length; i += 1) {
    const delta = samples[i].elevation - samples[i - 1].elevation;
    if (delta > GAIN_NOISE_THRESHOLD_M) totalGain += delta;
    if (delta < -GAIN_NOISE_THRESHOLD_M) totalLoss -= delta;
  }

  /* --- 区間ごとの斜度 (GRADE_WINDOW_M ごとの窓) --- */
  // 各サンプル i について、手前で「30m 以上離れた」最初の点までの
  // 区間平均斜度を測る。30m に満たない点は単調に読み飛ばせるので、
  // 下限の index は単調ポインタとして管理する (全体 O(n))。
  const grades: number[] = new Array(samples.length).fill(0);
  let maxGrade = 0;
  let maxGradeAlong = 0;
  let lower = 0;

  for (let i = 1; i < samples.length; i += 1) {
    const current = samples[i];
    // 「30m 以上手前の最初の点」は i と単調に進む。
    // 次の点も 30m 以上離れているあいだ lower を進める
    // (早すぎる段階で追い越さないようにする)。
    while (
      lower + 1 < i &&
      current.distanceAlong - samples[lower + 1].distanceAlong >= GRADE_WINDOW_M
    ) {
      lower += 1;
    }

    const base = samples[lower];
    const run = current.distanceAlong - base.distanceAlong;
    const rise = current.elevation - base.elevation;
    let grade = 0;
    if (run >= GRADE_WINDOW_M && Math.abs(rise) >= GRADE_MIN_RISE_M) {
      grade = (rise / run) * 100;
    }
    grades[i] = grade;
    if (grade > maxGrade) {
      maxGrade = grade;
      maxGradeAlong = current.distanceAlong;
    }
  }

  /* --- 激坂区間の抽出 (しきい値以上の窓を連続区間にまとめる) --- */
  const climbs: SteepClimb[] = [];
  let runStart = -1;
  for (let i = 1; i <= samples.length; i += 1) {
    const steep = i < samples.length && grades[i] >= STEEP_CLIMB_MIN_GRADE_PERCENT;
    if (steep && runStart < 0) {
      runStart = i - 1;
    }
    if (!steep && runStart >= 0) {
      const end = i - 1;
      // 窓のしきい値だけだと坂の入り口 (30m 分) が漏れるので、
      // 標高が上がり続けている裾まで境界を広げる。
      const [extendedStart, extendedEnd] = extendClimbBounds(grades, runStart, end);
      climbs.push(materializeClimb(samples, extendedStart, extendedEnd));
      runStart = -1;
    }
  }

  // 短い下りを挟んだ坂を 1 つにまとめる。
  const merged: SteepClimb[] = [];
  for (const climb of climbs) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      climb.startDistance - previous.endDistance <= CLIMB_MERGE_GAP_M &&
      climb.averageGradePercent >= CLIMB_GRADE_TOLERANCE_PERCENT &&
      previous.averageGradePercent >= CLIMB_GRADE_TOLERANCE_PERCENT
    ) {
      merged[merged.length - 1] = materializeClimb(
        samples,
        indexOfDistance(samples, previous.startDistance),
        indexOfDistance(samples, climb.endDistance),
      );
    } else {
      merged.push(climb);
    }
  }

  // 短すぎる区間 (道路の凹凸) は激坂として扱わない。
  // 平均斜度は平滑化の角丸めでやや薄まるため、1% 分のやりくりを持たせる。
  const significant = merged.filter(
    (climb) =>
      climb.endDistance - climb.startDistance >= CLIMB_MIN_LENGTH_M &&
      climb.averageGradePercent >= CLIMB_GRADE_TOLERANCE_PERCENT,
  );

  if (samples.length < 2) return null;

  return {
    totalGainMeters: totalGain,
    totalLossMeters: totalLoss,
    maxGradePercent: maxGrade,
    maxGradeDistanceAlong: maxGradeAlong,
    samples,
    climbs: significant,
  };
}

/**
 * 坂の境界を「標高が上がり続けている裾」まで広げる。
 *
 * 手前へは標高が (単調に) 下がっていく間、先へは上がきって平らに
 * なるまで伸ばす。これで坂の入り口・山頂が実際の地形と揃う。
 */
function extendClimbBounds(
  grades: number[],
  startIndex: number,
  endIndex: number,
): [number, number] {
  let start = startIndex;
  while (start > 0 && grades[start] > 0) start -= 1;
  let end = endIndex;
  while (end + 1 < grades.length && grades[end + 1] > 0) end += 1;
  return [start, end];
}

/** サンプル列の区間 [startIndex, endIndex] を 1 つの坂にまとめる。 */
function materializeClimb(
  samples: ElevationSample[],
  startIndex: number,
  endIndex: number,
): SteepClimb {
  const start = samples[Math.max(0, startIndex)];
  const end = samples[Math.min(samples.length - 1, endIndex)];
  const run = end.distanceAlong - start.distanceAlong;
  const rise = end.elevation - start.elevation;
  return {
    startDistance: start.distanceAlong,
    endDistance: end.distanceAlong,
    averageGradePercent: run > 0 ? (rise / run) * 100 : 0,
    gainMeters: Math.max(0, rise),
  };
}

/** サンプル列の中で指定距離に最も近い点の index。 */
function indexOfDistance(samples: ElevationSample[], distance: number): number {
  let nearest = 0;
  let bestGap = Infinity;
  for (let i = 0; i < samples.length; i += 1) {
    const gap = Math.abs(samples[i].distanceAlong - distance);
    if (gap < bestGap) {
      bestGap = gap;
      nearest = i;
    }
  }
  return nearest;
}

/**
 * ナビ中に警告すべき次の激坂を返す。
 *
 * 「現在地 (distanceAlong) から前方 `CLIMB_WARNING_AHEAD_MIN_M` 〜
 * `CLIMB_WARNING_AHEAD_MAX_M` 以内に始まる上り坂」があればそれを返す。
 * なければ null。
 */
export function nextSteepClimbAhead(
  profile: RouteElevationProfile,
  distanceAlong: number,
): SteepClimb | null {
  for (const climb of profile.climbs) {
    const ahead = climb.startDistance - distanceAlong;
    if (ahead < CLIMB_WARNING_AHEAD_MIN_M) continue;
    if (ahead > CLIMB_WARNING_AHEAD_MAX_M) break;
    return climb;
  }
  return null;
}

/**
 * ルート上の指定距離 (始点からの距離, m) の標高を補間する。
 *
 * サイコンの標高表示の**第 3 フォールバック** (気圧計・GPS 標高が
 * どちらも取れないとき) に使う。標高データが無いルートでは null。
 */
export function routeElevationAt(route: RouteOption, distanceAlong: number): number | null {
  const profile = routeElevationProfile(route);
  if (!profile || profile.samples.length === 0) return null;

  const samples = profile.samples;
  const clamped = Math.max(0, Math.min(distanceAlong, route.distance));

  // 二分探索で挟むサンプル区間を探して線形補間する。
  let low = 0;
  let high = samples.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (samples[mid].distanceAlong <= clamped) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const a = samples[low];
  const b = samples[high];
  const span = b.distanceAlong - a.distanceAlong;
  if (span <= 0) return b.elevation;
  const t = (clamped - a.distanceAlong) / span;
  return a.elevation + (b.elevation - a.elevation) * t;
}
