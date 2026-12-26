import { loadRide, loadRideIndex, readActiveTrackPoints, loadActiveState } from './rideStorage';
import type { GpxCourse } from '../utils/gpxParser';
import { courseFromRideTrack } from '../utils/gpxParser';

/**
 * 「通った道で帰る (軌跡逆再生)」サービス。
 *
 * 直近の走行軌跡を **逆順** に並べ替えて GPX コースとして組み立て、
 * 呼び出し側がワンタップでターンバイターン案内を始められるようにする。
 *
 * 軌跡の取得順序:
 * 1. 記録中なら「記録中の座標トラック」(`active-track.jsonl`) を使う
 *    — 走行中でも保存前でもその場で帰れる。
 * 2. 記録中でなければ「直近の保存済み走行ログ」を使う。
 *
 * 取得できない (軌跡が 2 点未満) ときは null を返し、
 * 呼び出し側はトーストで案内する。
 */

/** 逆再生コースの名前。 */
export const REVERSE_COURSE_NAME = '通った道で帰る';

/** 逆再生に使える最小の点数 (始点と終点が要る)。 */
const MIN_TRACK_POINTS = 2;

/**
 * 記録中の軌跡を取得する (記録中でなければ null)。
 */
async function activeTrackPoints(): Promise<
  { latitude: number; longitude: number; elevation: number | null }[] | null
> {
  try {
    const state = await loadActiveState();
    if (!state?.state.recording) return null;
    const points = await readActiveTrackPoints();
    if (points.length < MIN_TRACK_POINTS) return null;
    return points;
  } catch {
    return null;
  }
}

/**
 * 直近の保存済み走行ログの軌跡を取得する。
 */
async function latestLoggedTrack(): Promise<
  { latitude: number; longitude: number; elevation: number | null }[] | null
> {
  try {
    const index = await loadRideIndex();
    if (index.length === 0) return null;
    const ride = await loadRide(index[0].id);
    if (!ride || ride.track.length < MIN_TRACK_POINTS) return null;
    return ride.track;
  } catch {
    return null;
  }
}

/**
 * 直近の走行軌跡を逆順にした GPX コースを組み立てる。
 *
 * 逆順にすることで「今いる場所 (= 軌跡の最新点)」が始点、
 * 「出発地点 (= 軌跡の最古点)」が目的地になる。
 *
 * @returns コース。軌跡が取れないときは null。
 */
export async function buildReverseCourse(): Promise<GpxCourse | null> {
  const points = (await activeTrackPoints()) ?? (await latestLoggedTrack());
  if (!points || points.length < MIN_TRACK_POINTS) return null;

  // 逆順にする (今いる場所から出発地点へ向かう軌跡)。
  const reversed = [...points].reverse();

  return courseFromRideTrack(REVERSE_COURSE_NAME, reversed, {
    // 元ログの所要時間は「往路」のものなので使わない。
    // courseFromRideTrack が自転車モデルで所要時間を再計算する。
    movingDurationS: null,
    elevationGainMeters: null,
  });
}
