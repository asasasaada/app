import { create } from 'zustand';
import type { Coordinate, RouteOption, TravelMode } from '../types';
import { fetchRoute } from '../services/routing';
import { displayDurationFor } from '../utils/cyclingDuration';
import { routeElevationProfile } from '../utils/elevation';
import { haversine } from '../utils/geo';
import {
  generateLoopWaypoints,
  type LoopBearing,
} from '../utils/loopPlanner';
import { useAppStore } from './useAppStore';
import { useLocationStore } from './useLocationStore';
import { useToastStore } from './useToastStore';

/**
 * コースプランナー (v2.0.0) の状態管理。
 *
 * 地図タップで追加したウェイポイント列を保持し、ルーティング
 * エンジン (自転車プロファイル・歩道 / 自転車道優先) で自動接続した
 * ルート 1 本を管理する。おまかせ周回生成・往復化・ナビ即起動も
 * ここから行う (保存は `services/courseStorage.ts`)。
 */

/** 周回とみなす始点と終点の一致距離 (m)。 */
const LOOP_CLOSE_METERS = 10;

/** 周回生成のリトライ回数 (目標距離からの補正を含む)。 */
const LOOP_MAX_ATTEMPTS = 3;

/** 目標距離から許容するズレ (下限倍率)。 */
const LOOP_TARGET_MIN_RATIO = 0.7;

/** 目標距離から許容するズレ (上限倍率)。 */
const LOOP_TARGET_MAX_RATIO = 1.4;

/** 進行中のルート取得を打ち切るための AbortController。 */
let routeAbort: AbortController | null = null;

/** コースプランナーの状態。 */
interface CoursePlannerState {
  /** ウェイポイント列 (順番通り。1 点目 = スタート)。 */
  waypoints: Coordinate[];
  /** ウェイポイント間をルーティングしたルート (2 点未満は null)。 */
  route: RouteOption | null;
  /** ルート取得中か。 */
  loading: boolean;
  /** おまかせ周回の生成中か。 */
  generating: boolean;
  /** エラーメッセージ (表示後に自動で消さない。操作で消える)。 */
  error: string | null;
  /** 周回 (始点 = 終点) コースか。 */
  isLoop: boolean;

  /** 地図タップでウェイポイントを追加する (最後尾)。 */
  addWaypoint: (coordinate: Coordinate) => Promise<void>;
  /** 最後のウェイポイントを取り消す (1 つ戻る)。 */
  undoWaypoint: () => Promise<void>;
  /** コースを全クリアする。 */
  clearCourse: () => void;
  /** 往復にする (終点 → 始点へ戻る区間を追加)。 */
  makeRoundTrip: () => Promise<void>;
  /**
   * おまかせ周回コースを生成する。
   * `center` から出発して `targetKm` 前後の周回ルートを作る。
   */
  generateLoop: (
    center: Coordinate,
    targetKm: number,
    bearing: LoopBearing,
  ) => Promise<boolean>;
  /** 保存済みコースのウェイポイントをエディタへ読み込む。 */
  loadCourseWaypoints: (waypoints: Coordinate[], loop: boolean) => Promise<void>;
  /** 現在のコース (または指定ルート) でナビを開始する。 */
  startCourseNavigation: (
    route: RouteOption,
    destination: Coordinate,
    courseName: string,
  ) => void;
  /** 全状態を初期化する (画面を閉じるとき)。 */
  reset: () => void;
}

/** ウェイポイント列からルートを取得する内部ヘルパー。 */
async function fetchCourseRoute(
  waypoints: Coordinate[],
  signal: AbortSignal,
): Promise<RouteOption | null> {
  if (waypoints.length < 2) return null;
  const first = waypoints[0]!;
  const last = waypoints[waypoints.length - 1]!;
  const middle = waypoints.slice(1, -1);
  try {
    const plan = await fetchRoute(first, last, 'cycling', signal, middle);
    return plan.primary ?? null;
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  }
}

/** 進行中の取得を止めて新しい信号を作る。 */
function newAbort(): AbortSignal {
  routeAbort?.abort();
  const controller = new AbortController();
  routeAbort = controller;
  return controller.signal;
}

export const useCoursePlannerStore = create<CoursePlannerState>((set, get) => ({
  waypoints: [],
  route: null,
  loading: false,
  generating: false,
  error: null,
  isLoop: false,

  addWaypoint: async (coordinate) => {
    const waypoints = [...get().waypoints, coordinate];
    set({ waypoints, error: null });
    if (waypoints.length < 2) {
      set({ route: null, isLoop: false });
      return;
    }
    // 最後の点が始点とほぼ同じ → 周回を閉じる操作として扱う。
    const first = waypoints[0]!;
    const last = waypoints[waypoints.length - 1]!;
    const closesLoop =
      waypoints.length >= 3 && haversine(first, last) < LOOP_CLOSE_METERS;

    const signal = newAbort();
    set({ loading: true });
    try {
      const route = await fetchCourseRoute(waypoints, signal);
      if (route == null) {
        set({ loading: false });
        return;
      }
      set({ route, loading: false, isLoop: closesLoop });
    } catch {
      if (signal.aborted) {
        set({ loading: false });
        return;
      }
      set({
        loading: false,
        error: 'ルートを作成できませんでした。もう一度試してください。',
      });
      useToastStore.getState().show('⚠️ この区間は自転車ルートでつながりませんでした');
    }
  },

  undoWaypoint: async () => {
    const waypoints = get().waypoints.slice(0, -1);
    set({ waypoints, error: null, isLoop: false });
    if (waypoints.length < 2) {
      set({ route: null, loading: false });
      return;
    }
    const signal = newAbort();
    set({ loading: true });
    try {
      const route = await fetchCourseRoute(waypoints, signal);
      const first = waypoints[0]!;
      const last = waypoints[waypoints.length - 1]!;
      set({
        route,
        loading: false,
        isLoop: haversine(first, last) < LOOP_CLOSE_METERS,
      });
    } catch {
      set({ loading: false });
    }
  },

  clearCourse: () => {
    routeAbort?.abort();
    routeAbort = null;
    set({
      waypoints: [],
      route: null,
      loading: false,
      generating: false,
      error: null,
      isLoop: false,
    });
  },

  makeRoundTrip: async () => {
    const { waypoints, isLoop } = get();
    if (waypoints.length < 2 || isLoop) return;
    const first = waypoints[0]!;
    const closed = [...waypoints, { latitude: first.latitude, longitude: first.longitude }];
    const signal = newAbort();
    set({ waypoints: closed, loading: true, error: null });
    try {
      const route = await fetchCourseRoute(closed, signal);
      set({ route, loading: false, isLoop: route != null });
    } catch {
      if (signal.aborted) {
        set({ loading: false });
        return;
      }
      set({
        loading: false,
        error: '往復ルートを作成できませんでした。',
      });
    }
  },

  generateLoop: async (center, targetKm, bearing) => {
    set({ generating: true, error: null, waypoints: [center], route: null, isLoop: false });
    const signal = newAbort();
    let best: { route: RouteOption; mids: Coordinate[] } | null = null;
    let bestGap = Infinity;

    try {
      let radiusScale = 1;
      for (let attempt = 0; attempt < LOOP_MAX_ATTEMPTS; attempt += 1) {
        const mids = generateLoopWaypoints(center, targetKm, bearing, radiusScale);
        const route = await fetchRoute(center, center, 'cycling', signal, mids);
        const option = route.primary;
        if (!option) continue;
        const ratio = option.distance / (targetKm * 1000);
        const gap = Math.abs(ratio - 1);
        if (gap < bestGap) {
          bestGap = gap;
          best = { route: option, mids };
        }
        // 許容範囲に入ったら終了。外れていれば半径を補正して再生成。
        if (ratio >= LOOP_TARGET_MIN_RATIO && ratio <= LOOP_TARGET_MAX_RATIO) {
          best = { route: option, mids };
          break;
        }
        radiusScale = radiusScale * (1 / Math.max(0.5, Math.min(2, ratio)));
      }

      if (best == null) {
        set({
          generating: false,
          error: '周回コースを生成できませんでした。場所を変えて試してください。',
        });
        useToastStore.getState().show('⚠️ 周回コースを生成できませんでした');
        return false;
      }

      set({
        waypoints: [center, ...best.mids, center],
        route: best.route,
        isLoop: true,
        generating: false,
      });
      useToastStore.getState().show(
        `🎲 周回コースを生成しました (約 ${(best.route.distance / 1000).toFixed(1)}km)`,
      );
      return true;
    } catch {
      if (!signal.aborted) {
        set({
          generating: false,
          error: '周回コースを生成できませんでした。通信状況を確認してください。',
        });
        useToastStore.getState().show('⚠️ 周回コースを生成できませんでした');
      } else {
        set({ generating: false });
      }
      return false;
    }
  },

  loadCourseWaypoints: async (waypoints, loop) => {
    set({
      waypoints,
      isLoop: loop,
      route: null,
      loading: waypoints.length >= 2,
      error: null,
      generating: false,
    });
    if (waypoints.length < 2) return;
    const signal = newAbort();
    try {
      const route = await fetchCourseRoute(waypoints, signal);
      set({ route, loading: false });
    } catch {
      if (signal.aborted) {
        set({ loading: false });
        return;
      }
      set({
        loading: false,
        error: '保存済みコースのルートを再取得できませんでした。',
      });
    }
  },

  startCourseNavigation: (route, destination, courseName) => {
    const store = useAppStore.getState();
    // コースは自転車前提で作る (ルーティングも自転車プロファイル)。
    store.setTravelMode('cycling' as TravelMode);
    store.setRoutePlans({ cycling: { primary: route, alternatives: [] } });
    store.selectRoute(0);
    store.setDestination({
      id: `course-dest-${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}`,
      name: courseName,
      address: 'コースプランナーで作成したコース',
      latitude: destination.latitude,
      longitude: destination.longitude,
    });
    store.setCameraFollowing(true);
    // 現在地がコースの起点から離れているときは、いきなり実走ナビだと
    // 即逸脱になるため **起点からのプレビュー走行 (デモ走行)** にする。
    const position = useLocationStore.getState().position;
    if (position != null && haversine(position, destination) > 200) {
      store.setDemoMode(true);
      useToastStore.getState().show('コース起点からのプレビュー走行を開始します');
    }
    store.setMode('navigating');
  },

  reset: () => {
    routeAbort?.abort();
    routeAbort = null;
    set({
      waypoints: [],
      route: null,
      loading: false,
      generating: false,
      error: null,
      isLoop: false,
    });
  },
}));

/** 現在のコースの統計 (総距離・予想所要時間・獲得標高)。 */
export interface CourseStats {
  distanceMeters: number;
  durationS: number;
  elevationGainMeters: number;
}

/**
 * コースの統計を計算する (所要時間はパーソナル ETA 学習済みモデル)。
 */
export function courseStatsOf(route: RouteOption): CourseStats {
  const cruiseSpeedKmh = 15;
  const durationS = displayDurationFor(route, 'cycling', cruiseSpeedKmh);
  const elevationGainMeters = routeElevationProfile(route)?.totalGainMeters ?? 0;
  return {
    distanceMeters: route.distance,
    durationS: Number.isFinite(durationS) ? durationS : route.duration,
    elevationGainMeters,
  };
}
