import { bearingBetween } from '../utils/geo';

/**
 * Open-Meteo Weather API から最新の風向・風速を取得するサービス。
 *
 * - API キー不要 (https://open-meteo.com/)。
 * - 同じエリア (移動 1km 未満 かつ 10 分以内) ではキャッシュを返し通信を節約。
 * - 取得に失敗した場合はエラーを出さず null を返す (UI は静かに非表示)。
 */

/** 取得した風の情報。 */
export interface WindInfo {
  /** 風速 (m/s)。 */
  speedMs: number;
  /** 風向 (0〜360°)。風が **吹いてくる** 方角 (北 = 0, 東 = 90)。 */
  directionDeg: number;
  /** 取得時刻 (epoch ms)。キャッシュ判定に使う。 */
  fetchedAt: number;
}

/** キャッシュの有効距離 (m)。これより移動したら再取得。 */
const CACHE_RADIUS_M = 1000;
/** キャッシュの有効時間 (ms)。 */
const CACHE_TTL_MS = 10 * 60 * 1000;

/** 直近の取得結果 (モジュール単位で共有)。 */
let cache: { wind: WindInfo; latitude: number; longitude: number } | null = null;

/** 2 点間の距離 (m) — geo.ts の haversine をラップ (循環参照を避けるため軽量実装)。 */
function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const r = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const lat1 = (a.latitude * Math.PI) / 180;
  const lat2 = (b.latitude * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 現在地 (またはルート出発地) の風向・風速を取得する。
 *
 * @returns 成功時は WindInfo、失敗時 (オフライン等) は null。
 *          呼び出し側は null を「非表示」として扱う。
 */
export async function fetchWind(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<WindInfo | null> {
  const now = Date.now();
  if (
    cache &&
    now - cache.wind.fetchedAt < CACHE_TTL_MS &&
    distanceMeters(
      { latitude: cache.latitude, longitude: cache.longitude },
      { latitude, longitude },
    ) < CACHE_RADIUS_M
  ) {
    return cache.wind;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(5)}` +
      `&longitude=${longitude.toFixed(5)}` +
      `&current=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      current?: { wind_speed_10m?: number; wind_direction_10m?: number };
    };
    const speed = json.current?.wind_speed_10m;
    const direction = json.current?.wind_direction_10m;
    if (typeof speed !== 'number' || typeof direction !== 'number') return null;

    const wind: WindInfo = {
      speedMs: Math.max(0, speed),
      directionDeg: ((direction % 360) + 360) % 360,
      fetchedAt: now,
    };
    cache = { wind, latitude, longitude };
    return wind;
  } catch {
    // オフライン・タイムアウトなどは静かに諦める。
    return null;
  }
}

/** 風の状態の分類。 */
export type WindKind = 'head' | 'cross' | 'tail';

/**
 * 進行方位に対する相対風を計算する。
 *
 * @param windDirectionDeg 風向 (風が吹いてくる方角, 0〜360°)。
 * @param headingDeg 進行方位 (進む向き, 0〜360°)。
 * @returns kind: 追い風 (差 135〜180°) / 向かい風 (差 0〜45°) / 横風 (差 45〜135°)。
 *          arrowRotationDeg: 画面上 (上 = 進行方向) で「風が吹いていく向き」へ
 *          回転させる角度。追い風 → 0° (上向き)、向かい風 → 180° (下向き)。
 */
export function computeRelativeWind(
  windDirectionDeg: number,
  headingDeg: number,
): { kind: WindKind; diffDeg: number; arrowRotationDeg: number } {
  // 風向 − 進行方位 を -180〜180° に折り返した角度差。
  const raw = ((windDirectionDeg - headingDeg + 540) % 360) - 180;
  const diffDeg = Math.abs(raw);
  const kind: WindKind = diffDeg <= 45 ? 'head' : diffDeg >= 135 ? 'tail' : 'cross';
  // 風が吹いていく向き = 風向 + 180°。画面上の回転角 = それ − 進行方位。
  const arrowRotationDeg = ((180 - diffDeg) % 360 + 360) % 360;
  return { kind, diffDeg, arrowRotationDeg };
}

/**
 * 進行方位を求める (ヘディングがあれば優先、なければ 2 点の方位角)。
 */
export function courseHeading(
  heading: number | null,
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
): number {
  if (heading != null && Number.isFinite(heading)) return heading;
  return bearingBetween(from, to);
}
