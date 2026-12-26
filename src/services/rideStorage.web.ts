import type { RideLog, RideSummary, RideTrackPoint } from '../types';
import type { RideRecorderState } from '../utils/rideRecorder';

/**
 * 走行記録の保存場所 (Web 版)。
 *
 * `expo-file-system` の新 API (Directory / File) は Web では
 * `dir.create is not a function` になるため、Web では
 * `localStorage` に同じ内容を保存する。
 *
 * - `personalnav-rides:index`         : 走行記録のメタ情報一覧 (新しい順)
 * - `personalnav-rides:ride:<id>`     : 走行記録本体 (座標トラックを含む)
 * - `personalnav-rides:active`        : 記録中の状態
 * - `personalnav-rides:active-track`  : 記録中の座標トラック (1 行 1 点)
 *
 * Android ではこのファイルは使われない (Metro が
 * `rideStorage.ts` を解決する。`.web.ts` は Web 専用の解決結果)。
 * 動作確認用のデモ走行をブラウザの再読み込みでも残すのが目的で、
 * 容量は localStorage の上限 (概ね 5MB) に収まる想定。
 */

/** 記録中の状態。rideStorage だけが読み書きする。 */
export interface PersistedRideState {
  /** レコーダの状態。 */
  state: RideRecorderState;
  /** 記録済みトレックの点数。 */
  pointCount: number;
  /** 「走行を記録中」通知の識別子。 */
  notificationId: string | null;
}

/** localStorage のキーの接頭辞。 */
const PREFIX = 'personalnav-rides';

/** ファイル名の安全性を確保する (記号を "-" に置き換える)。 */
function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '-');
}

/** 走行記録本体のキー。 */
function rideKey(id: string): string {
  return `${PREFIX}:ride:${safeName(id)}`;
}

/** localStorage から読む (使えない環境では null)。 */
function lsGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** localStorage へ書く (失敗時は一度だけ警告する)。 */
let quotaWarned = false;
function lsSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch (error) {
    if (!quotaWarned) {
      quotaWarned = true;
      console.warn('[RideStorageWeb] localStorage へ保存できませんでした', error);
    }
  }
}

/** localStorage から消す。 */
function lsRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 使えない環境では無視する。
  }
}

/** JSON を読み込む。壊れているときは null を返す。 */
function readJson<T>(key: string): T | null {
  const raw = lsGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** JSON を書き込む (上書き)。 */
function writeJson(key: string, value: unknown): void {
  lsSet(key, JSON.stringify(value));
}

/** 走行記録のメタ情報一覧を読み込む (新しい順)。 */
export async function loadRideIndex(): Promise<RideSummary[]> {
  const stored = readJson<RideSummary[]>(`${PREFIX}:index`);
  if (!Array.isArray(stored)) return [];
  // 旧形式 (movingMs / routeName 無し) の行を正規化する。
  return stored
    .filter(isValidRideSummary)
    .map((ride) => ({
      ...ride,
      movingMs:
        typeof ride.movingMs === 'number' && ride.movingMs >= 0
          ? ride.movingMs
          : typeof ride.durationMs === 'number'
            ? ride.durationMs
            : 0,
      routeName: typeof ride.routeName === 'string' ? ride.routeName : null,
    }));
}

/** 走行記録のメタ情報一覧を保存する (新しい順で渡す)。 */
export async function saveRideIndex(index: RideSummary[]): Promise<void> {
  writeJson(`${PREFIX}:index`, index);
}

/** 走行記録本体を読み込む。 */
export async function loadRide(id: string): Promise<RideLog | null> {
  const stored = readJson<RideLog>(rideKey(id));
  if (!stored || !isValidRideSummary(stored)) return null;

  return {
    ...stored,
    // 旧形式 (movingMs / routeName 無し) の記録を正規化する。
    movingMs:
      typeof stored.movingMs === 'number' && stored.movingMs >= 0
        ? stored.movingMs
        : typeof stored.durationMs === 'number'
          ? stored.durationMs
          : 0,
    routeName: typeof stored.routeName === 'string' ? stored.routeName : null,
    track: Array.isArray(stored.track) ? stored.track.filter(isValidTrackPoint) : [],
  };
}

/** 走行記録本体を保存する。 */
export async function saveRide(ride: RideLog): Promise<void> {
  writeJson(rideKey(ride.id), ride);
}

/** 走行記録を削除する (本体とインデックスの両方から外す)。 */
export async function deleteRide(id: string): Promise<void> {
  lsRemove(rideKey(id));

  const index = await loadRideIndex();
  await saveRideIndex(index.filter((item) => item.id !== id));
}

/** 記録中の状態を読み込む。 */
export async function loadActiveState(): Promise<PersistedRideState | null> {
  const stored = readJson<PersistedRideState>(`${PREFIX}:active`);
  if (!stored || typeof stored !== 'object') return null;
  if (!stored.state || typeof stored.state !== 'object') return null;

  return {
    state: stored.state,
    pointCount: typeof stored.pointCount === 'number' ? stored.pointCount : 0,
    notificationId:
      typeof stored.notificationId === 'string' ? stored.notificationId : null,
  };
}

/** 記録中の状態を保存する。 */
export async function saveActiveState(value: PersistedRideState): Promise<void> {
  writeJson(`${PREFIX}:active`, value);
}

/** 記録中の座標トラックに 1 点追記する。 */
export async function appendActiveTrackPoint(point: RideTrackPoint): Promise<void> {
  const existing = lsGet(`${PREFIX}:active-track`) ?? '';
  lsSet(`${PREFIX}:active-track`, `${existing}${JSON.stringify(point)}\n`);
}

/** 記録中の座標トラックを読み込む。 */
export async function readActiveTrackPoints(): Promise<RideTrackPoint[]> {
  const raw = lsGet(`${PREFIX}:active-track`);
  if (!raw) return [];

  const points: RideTrackPoint[] = [];

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as RideTrackPoint;
      if (isValidTrackPoint(parsed)) points.push(parsed);
    } catch {
      // 壊れた行は読み飛ばす。
    }
  }

  return points;
}

/** 記録中の状態とトラックをまとめて消す。 */
export async function clearActiveState(): Promise<void> {
  lsRemove(`${PREFIX}:active`);
  lsRemove(`${PREFIX}:active-track`);
}

/** 記録中のトラックを空にする (記録開始時)。 */
export async function resetActiveTrack(): Promise<void> {
  lsSet(`${PREFIX}:active-track`, '');
}

/** 走行記録のメタ情報の型チェック。 */
function isValidRideSummary(value: unknown): value is RideSummary {
  if (typeof value !== 'object' || value === null) return false;
  const ride = value as Partial<RideSummary>;
  if (typeof ride.id !== 'string') return false;
  if (typeof ride.startedAt !== 'number' || typeof ride.endedAt !== 'number') return false;
  if (typeof ride.distanceMeters !== 'number') return false;
  if (typeof ride.durationMs !== 'number') return false;
  return true;
}

/** トラック点の型チェック。 */
function isValidTrackPoint(value: unknown): value is RideTrackPoint {
  if (typeof value !== 'object' || value === null) return false;
  const point = value as Partial<RideTrackPoint>;
  if (typeof point.latitude !== 'number' || typeof point.longitude !== 'number') {
    return false;
  }
  return typeof point.timestamp === 'number';
}
