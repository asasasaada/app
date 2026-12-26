import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinate } from '../types';

/**
 * マイコース (コースプランナーで作成したカスタムコース) の保存。
 *
 * 1 コース = ウェイポイント列 + 名前 + 統計。AsyncStorage の
 * 1 キーに配列でまとめて保存する (件数は多くても数十件のため)。
 *
 * - `personalnav.courses.v2` : マイコース一覧 (新しい順)
 */

/** 保存する 1 件のコース。 */
export interface SavedCourse {
  /** 一意 ID (`course-<作成時刻>`)。 */
  id: string;
  /** コース名 (保存時にユーザー入力。デフォルトは「コース <日付>」)。 */
  name: string;
  /** 作成時刻 (epoch ms)。 */
  createdAt: number;
  /**
   * ウェイポイント列 (順番通り)。
   * 周回コースは **最初と最後が同じ座標** (閉じたルート)。
   */
  waypoints: Coordinate[];
  /** 周回 (ループ) コースか。 */
  loop: boolean;
  /** 実測のルート総距離 (m)。保存時に計算済み。 */
  distanceMeters: number;
  /** 獲得標高 (m)。標高データが無いコースは 0。 */
  elevationGainMeters: number;
  /** 予想所要時間 (秒)。パーソナル ETA 込み。 */
  durationS: number;
}

/** AsyncStorage のキー。 */
const STORAGE_KEY = 'personalnav.courses.v2';

/** 保存するコースの上限 (古いものから削る)。 */
const MAX_COURSES = 50;

/** マイコース一覧を読み込む (新しい順)。 */
export async function loadSavedCourses(): Promise<SavedCourse[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedCourse[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (course) =>
        course != null &&
        typeof course.id === 'string' &&
        Array.isArray(course.waypoints) &&
        course.waypoints.length >= 2,
    );
  } catch {
    return [];
  }
}

/** マイコース 1 件を保存する (同じ ID があれば先頭へ移動)。 */
export async function saveCourse(course: SavedCourse): Promise<SavedCourse[]> {
  const existing = await loadSavedCourses();
  const next = [course, ...existing.filter((item) => item.id !== course.id)];
  const trimmed = next.slice(0, MAX_COURSES);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // 保存に失敗しても呼び出し側は継続 (トーストで知らせる)。
  }
  return trimmed;
}

/** マイコース 1 件を削除する。 */
export async function deleteSavedCourse(id: string): Promise<SavedCourse[]> {
  const existing = await loadSavedCourses();
  const next = existing.filter((course) => course.id !== id);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 失敗時は次回の保存で整理される。
  }
  return next;
}
