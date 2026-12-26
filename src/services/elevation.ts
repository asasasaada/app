import type { Coordinate } from '../types';

/**
 * 標高のフォールバック取得 (Open-Meteo Elevation API)。
 *
 * ORS は `elevation: true` で頂点ごとの標高を返すが、
 * OSRM (フォールバック経路) は標高を返さない。そこで
 * Open-Meteo の標高 API (API キー不要・1 回最大 100 点) で
 * ルートを等間隔にサンプリングして標高を取り、
 * 呼び出し側が頂点へ線形補間する。
 *
 * https://open-meteo.com/en/docs/elevation-api
 */

const ELEVATION_API_BASE_URL = 'https://api.open-meteo.com/v1/elevation';

/** 1 リクエストで尋ねられる最大点数 (API の仕様上限)。 */
export const MAX_ELEVATION_POINTS_PER_REQUEST = 100;

/** 標高取得のタイムアウト (ms)。ルート表示を遅らせないよう短めに。 */
const ELEVATION_TIMEOUT_MS = 5000;

/**
 * 指定した地点列の標高 (m) を取得する。
 *
 * 取得に失敗したとき (ネットワーク・タイムアウト・応答不備) は
 * null を返す。ルーティング自体を失敗させないための補助データなので、
 * 例外は投げない。
 */
export async function fetchElevations(
  points: Coordinate[],
  signal?: AbortSignal,
): Promise<number[] | null> {
  if (points.length === 0) return null;
  if (points.length > MAX_ELEVATION_POINTS_PER_REQUEST) return null;

  const latitudes = points.map((point) => point.latitude.toFixed(6)).join(',');
  const longitudes = points.map((point) => point.longitude.toFixed(6)).join(',');
  const url = `${ELEVATION_API_BASE_URL}?latitude=${latitudes}&longitude=${longitudes}`;

  // 外部の signal (ルート検索の中断) とタイムアウトをつなぐ。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ELEVATION_TIMEOUT_MS);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;

    const json: unknown = await response.json();
    if (typeof json !== 'object' || json === null) return null;
    const elevation = (json as { elevation?: unknown }).elevation;
    if (!Array.isArray(elevation) || elevation.length !== points.length) return null;

    const values = elevation.map((value) => Number(value));
    if (!values.every((value) => Number.isFinite(value))) return null;
    return values;
  } catch {
    // タイムアウト・中断・JSON 壊れ。標高なしで続行する。
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
