import type { RideLog, RideSummary } from '../types';
import { deleteRide, loadRide, loadRideIndex, saveRide, saveRideIndex } from './rideStorage';

/** 連結した結果。 */
export interface MergeRideResult {
  /** 連結後の記録 ID。 */
  mergedId: string;
  /** 連結した記録の件数。 */
  mergedCount: number;
}

/** 速度として扱う上限 (km/h)。rideRecorder と同じ値。 */
const MAX_RIDE_SPEED_KMH = 120;

/**
 * 複数の走行記録を 1 本に連結する。
 *
 * 信号待ちや休憩で自動記録が分断されたときに使う。
 *
 * - GPS 軌跡は時系列 (開始時刻が古い順) に結合する
 *   (境界で時刻が重複する点は 1 つにまとめる)
 * - 総距離・正味走行時間・総経過時間・獲得標高は合算
 * - 最高速度は最大値
 * - 平均速度は `合算距離 ÷ 合算正味走行時間` で再計算
 *
 * 元の記録は削除され、連結後の 1 件だけが残る。
 * 失敗したときは null を返す (元の記録は壊さない)。
 */
export async function mergeRideLogs(ids: string[]): Promise<MergeRideResult | null> {
  // 本体を読み込む (順序は後に整列する)。
  const loaded: RideLog[] = [];
  for (const id of ids) {
    const ride = await loadRide(id);
    if (ride) loaded.push(ride);
  }
  if (loaded.length < 2) return null;

  loaded.sort((a, b) => a.startedAt - b.startedAt);

  // 軌跡を結合する。境界で同一時刻の点が重複していたら捨てる。
  const track = loaded.flatMap((ride) => ride.track);
  const dedupedTrack: RideLog['track'] = [];
  for (const point of track) {
    const last = dedupedTrack[dedupedTrack.length - 1];
    if (last && last.timestamp === point.timestamp) continue;
    dedupedTrack.push(point);
  }

  const first = loaded[0];
  const last = loaded[loaded.length - 1];

  let distanceMeters = 0;
  let movingMs = 0;
  let durationMs = 0;
  let maxSpeedKmh = 0;
  let elevationGainMeters = 0;
  let routeName: string | null = null;

  for (const ride of loaded) {
    distanceMeters += ride.distanceMeters;
    movingMs += ride.movingMs;
    durationMs += ride.durationMs;
    maxSpeedKmh = Math.max(maxSpeedKmh, ride.maxSpeedKmh);
    elevationGainMeters += ride.elevationGainMeters;
    if (routeName == null && ride.routeName != null) routeName = ride.routeName;
  }

  // 平均速度は「合算距離 ÷ 合算正味走行時間」で正確に再計算する。
  const baseMs = movingMs > 0 ? movingMs : durationMs;
  const averageSpeedKmh =
    baseMs > 0
      ? Math.min(MAX_RIDE_SPEED_KMH, Math.max(0, (distanceMeters / (baseMs / 1000)) * 3.6))
      : 0;

  const mergedId = `ride-${first.startedAt}`;
  const merged: RideLog = {
    id: mergedId,
    startedAt: first.startedAt,
    endedAt: last.endedAt,
    distanceMeters,
    durationMs,
    movingMs,
    averageSpeedKmh,
    maxSpeedKmh,
    elevationGainMeters,
    routeName,
    // 連結した記録の移動手段が一致するときだけ残す (混在時は自動判別に任せる)。
    travelMode:
      first.travelMode != null && first.travelMode === last.travelMode
        ? first.travelMode
        : undefined,
    track: dedupedTrack,
  };

  // 先に連結結果を保存してから、元の記録を消す。
  await saveRide(merged);

  const index = await loadRideIndex();
  const remaining = index.filter((item) => !ids.includes(item.id) && item.id !== mergedId);
  const mergedSummary: RideSummary = {
    id: merged.id,
    startedAt: merged.startedAt,
    endedAt: merged.endedAt,
    distanceMeters: merged.distanceMeters,
    durationMs: merged.durationMs,
    movingMs: merged.movingMs,
    averageSpeedKmh: merged.averageSpeedKmh,
    maxSpeedKmh: merged.maxSpeedKmh,
    elevationGainMeters: merged.elevationGainMeters,
    routeName: merged.routeName,
  };
  await saveRideIndex(
    [mergedSummary, ...remaining].sort((a, b) => b.startedAt - a.startedAt),
  );

  for (const id of ids) {
    if (id === mergedId) continue;
    await deleteRide(id);
  }

  return { mergedId, mergedCount: loaded.length };
}
