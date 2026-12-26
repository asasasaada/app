import { Directory, File, Paths } from 'expo-file-system';
import type { RideLog, RideSummary, RideTrackPoint } from '../types';
import type { RideRecorderState } from '../utils/rideRecorder';

/**
 * 走行記録の保存場所。
 *
 * 1 走行 1 ファイルで `Paths.document/rides/` に保存する。
 * 一覧表示に必要なメタ情報 (トラックなし) だけをインデックスにまとめる。
 *
 * - `index.json`          : 走行記録のメタ情報一覧 (新しい順)
 * - `ride-<id>.json`      : 走行記録本体 (座標トラックを含む)
 * - `active.json`         : 記録中の状態 (アプリが落ちても復元できるようにする)
 * - `active-track.jsonl`  : 記録中の座標トラック (1 行 1 点の追記形式)
 */

const RIDES_DIR_NAME = 'rides';
const INDEX_FILE_NAME = 'index.json';
const ACTIVE_STATE_FILE_NAME = 'active.json';
const ACTIVE_TRACK_FILE_NAME = 'active-track.jsonl';

/** 記録中の状態。rideStorage だけが読み書きする。 */
export interface PersistedRideState {
  /** レコーダの状態。 */
  state: RideRecorderState;
  /** 記録済みトレックの点数。 */
  pointCount: number;
  /** 「走行を記録中」通知の識別子。 */
  notificationId: string | null;
}

/** 走行記録の保存先ディレクトリ (無ければ作る)。 */
function ridesDirectory(): Directory {
  const dir = new Directory(Paths.document, RIDES_DIR_NAME);
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

/** ファイル名の安全性を確保する (記号を "-" に置き換える)。 */
function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '-');
}

/** JSON を読み込む。壊れているときは null を返す。 */
async function readJson<T>(file: File): Promise<T | null> {
  try {
    if (!file.exists) return null;
    const raw = await file.text();
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** JSON を書き込む (上書き)。 */
async function writeJson(file: File, value: unknown): Promise<void> {
  try {
    if (!file.exists) {
      file.create({ intermediates: true });
    }
    await file.write(JSON.stringify(value), { encoding: 'utf8' });
  } catch (error) {
    console.warn('[RideStorage] JSON の保存に失敗しました', error);
  }
}

/** テキストを書き込む (上書き)。 */
async function writeText(file: File, text: string): Promise<void> {
  try {
    if (!file.exists) {
      file.create({ intermediates: true });
    }
    await file.write(text, { encoding: 'utf8' });
  } catch (error) {
    console.warn('[RideStorage] ファイルの保存に失敗しました', error);
  }
}

/** 走行記録のメタ情報一覧を読み込む (新しい順)。 */
export async function loadRideIndex(): Promise<RideSummary[]> {
  const file = new File(ridesDirectory(), INDEX_FILE_NAME);
  const stored = await readJson<RideSummary[]>(file);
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
  await writeJson(new File(ridesDirectory(), INDEX_FILE_NAME), index);
}

/** 走行記録本体を読み込む。 */
export async function loadRide(id: string): Promise<RideLog | null> {
  const file = new File(ridesDirectory(), `${safeName(id)}.json`);
  const stored = await readJson<RideLog>(file);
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
  await writeJson(new File(ridesDirectory(), `${safeName(ride.id)}.json`), ride);
}

/** 走行記録を削除する (本体とインデックスの両方から外す)。 */
export async function deleteRide(id: string): Promise<void> {
  try {
    const file = new File(ridesDirectory(), `${safeName(id)}.json`);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn('[RideStorage] 走行記録の削除に失敗しました', error);
  }

  const index = await loadRideIndex();
  await saveRideIndex(index.filter((item) => item.id !== id));
}

/** 記録中の状態を読み込む。 */
export async function loadActiveState(): Promise<PersistedRideState | null> {
  const file = new File(ridesDirectory(), ACTIVE_STATE_FILE_NAME);
  const stored = await readJson<PersistedRideState>(file);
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
  await writeJson(new File(ridesDirectory(), ACTIVE_STATE_FILE_NAME), value);
}

/** 記録中の座標トラックに 1 点追記する。 */
export async function appendActiveTrackPoint(point: RideTrackPoint): Promise<void> {
  try {
    const file = new File(ridesDirectory(), ACTIVE_TRACK_FILE_NAME);
    if (!file.exists) {
      file.create({ intermediates: true });
    }
    await file.write(`${JSON.stringify(point)}\n`, { append: true, encoding: 'utf8' });
  } catch (error) {
    console.warn('[RideStorage] トラックの追記に失敗しました', error);
  }
}

/** 記録中の座標トラックを読み込む。 */
export async function readActiveTrackPoints(): Promise<RideTrackPoint[]> {
  const file = new File(ridesDirectory(), ACTIVE_TRACK_FILE_NAME);
  if (!file.exists) return [];

  try {
    const raw = await file.text();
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
  } catch {
    return [];
  }
}

/** 記録中の状態とトラックをまとめて消す。 */
export async function clearActiveState(): Promise<void> {
  for (const name of [ACTIVE_STATE_FILE_NAME, ACTIVE_TRACK_FILE_NAME]) {
    try {
      const file = new File(ridesDirectory(), name);
      if (file.exists) file.delete();
    } catch (error) {
      console.warn('[RideStorage] 記録中のファイルの削除に失敗しました', error);
    }
  }
}

/** 記録中のトラックファイルを空にする (記録開始時)。 */
export async function resetActiveTrack(): Promise<void> {
  await writeText(new File(ridesDirectory(), ACTIVE_TRACK_FILE_NAME), '');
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
