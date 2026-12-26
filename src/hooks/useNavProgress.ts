import { useEffect, useMemo, useRef } from 'react';
import { useSelectedRoute } from './useActiveRoute';
import { useAppStore } from '../store/useAppStore';
import { useCycleStore } from '../store/useCycleStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useEffectivePosition } from './useEffectivePosition';
import type { Coordinate, NavProgress, RouteOption } from '../types';
import { cyclingCruiseSpeedKmh } from '../utils/cyclingDuration';
import { cumulativeDistances } from '../utils/geo';
import { computeNavProgress } from '../utils/navigation';

/**
 * 現在の位置とルートから、ナビの進行状況 (次の曲がり角・残り時間・残り距離) を計算する。
 *
 * - 案内の基準はルートの **ジオメトリ**。OSRM のステップの
 *   `maneuver.type` や指示テキストは使わない
 *   (`computeNavProgress` / `extractTurnPoints` を参照)。
 * - 現在地は **生の測位座標** をエンジンへ渡す。エンジン内で
 *   「前回までの線分以降」への前方優先投影 (単調増加ロック) が行われ、
 *   通過済み区間より後方には戻らない。
 * - 次の曲がり角までの残り距離はルートに沿った累積距離で算出される。
 * - 残りの距離と時間は、残りステップの距離・所要時間の合計から求め直す。
 * - 目的地から 25m 以内に入ったら到着扱いにする。
 */
export function useNavProgress(): void {
  const mode = useAppStore((state) => state.mode);
  // デモ走行中は疑似位置で進める。吸着はエンジン内で行うので生座標を渡す。
  const raw = useEffectivePosition();
  const destination = useAppStore((state) => state.destination);
  const travelMode = useAppStore((state) => state.travelMode);

  const isNavigating = mode === 'navigating';

  // 選択中のルート (地図で切り替えたもの) を進める。
  const route = useSelectedRoute();

  const cumulative = useMemo(() => {
    if (!route) return [];
    return cumulativeDistances(route.geometry.coordinates);
  }, [route]);

  /** 走行中の線分の index (単調増加ロック)。 */
  const segmentIndexRef = useRef(0);
  /** 進捗を保持しているルート。ルートが替わったらロックを作り直す。 */
  const routeRef = useRef<RouteOption | null>(null);
  /**
   * 最後にストアへ書き込んだ進捗。
   *
   * この effect は位置だけでなく進行方向 (コンパス、最大 10fps) でも
   * 再実行される。計算結果が前回と**完全に同じ**ならストアへ
   * 書き直さないことで、`NavBanner` / `NavStatusCard` など
   * 購読側の無駄な再レンダリングを防ぐ。
   */
  const lastProgressRef = useRef<NavProgress | null>(null);

  useEffect(() => {
    if (!isNavigating || !route || !raw) return;

    // ルートが差し替わったら (リルートを含む) ロックを先頭へ戻す。
    if (routeRef.current !== route) {
      routeRef.current = route;
      segmentIndexRef.current = 0;
      lastProgressRef.current = null;
    }

    const destinationCoordinate: Coordinate | null = destination
      ? { latitude: destination.latitude, longitude: destination.longitude }
      : null;

    const result = computeNavProgress(
      route,
      raw,
      destinationCoordinate,
      segmentIndexRef.current,
      cumulative,
      Date.now(),
      // 自転車モードは残り時間をリアル計算モデル (坂・曲がり角・
      // 信号待ち) でリアルタイムに再計算する。巡航ペースは設定値。
      // 「実走ペースで到着予測」が ON のときは、サイコンの実走平均
      // 速度 (オートポーズ除外) を基準速度へ重み付けして合成する。
      // デモ走行中は実走データを信用できないため OFF 側のモデルを使う。
      useAppStore.getState().travelMode === 'cycling'
        ? (() => {
            const settings = useSettingsStore.getState().settings;
            const options: Parameters<typeof computeNavProgress>[6] = {
              cyclingCruiseSpeedKmh: cyclingCruiseSpeedKmh(settings.cyclingPace),
            };
            if (settings.realRideEta && !useAppStore.getState().isDemoMode) {
              const cycle = useCycleStore.getState();
              if (cycle.movingMs > 0 && cycle.distanceMeters > 0) {
                options.realRideAvgSpeedKmh =
                  (cycle.distanceMeters / (cycle.movingMs / 1000)) * 3.6;
                options.realRideDistanceMeters = cycle.distanceMeters;
              }
            }
            return options;
          })()
        : undefined,
    );
    if (!result) return;

    // 線分 index は後へ進むだけで、後方へは戻さない。
    segmentIndexRef.current = Math.max(segmentIndexRef.current, result.segmentIndex);

    // 前回と完全に同じ進捗 (全フィールドが等価) ならストアへ書き込まない。
    // setNavProgress は毎回新しいオブジェクトを受け取るため、
    // 等価でも書き込むと購読者 (バナー・ステータスカードなど) が
    // 位置更新のたびに再レンダリングされてしまう。
    // nextTurn / afterTurn はルートごとにキャッシュされた同一オブジェクト
    // なので参照一致で比べられる。
    const progress = result.progress;
    const previous = lastProgressRef.current;
    if (
      previous != null &&
      previous.currentStepIndex === progress.currentStepIndex &&
      previous.nextStepIndex === progress.nextStepIndex &&
      previous.afterStepIndex === progress.afterStepIndex &&
      previous.distanceToManeuver === progress.distanceToManeuver &&
      previous.distanceAlong === progress.distanceAlong &&
      previous.remainingDistance === progress.remainingDistance &&
      previous.remainingDuration === progress.remainingDuration &&
      previous.eta === progress.eta &&
      previous.offRoute === progress.offRoute &&
      previous.arrived === progress.arrived &&
      previous.nextTurn === progress.nextTurn &&
      previous.afterTurn === progress.afterTurn
    ) {
      return;
    }
    lastProgressRef.current = progress;

    const store = useAppStore.getState();
    store.setNavProgress(progress);
    if (store.hasArrived !== progress.arrived) {
      store.setArrived(progress.arrived);
    }

    // 目的地に到着したら、ナビ画面ではなく専用の到着画面へ移る。
    if (progress.arrived && store.mode === 'navigating') {
      store.setArrivalSummary({
        distanceMeters: route.distance,
        durationSeconds: route.duration,
        travelMode,
      });
      store.setMode('arrived');
    }
  }, [isNavigating, route, raw, cumulative, destination, travelMode]);

  // ナビ終了時に進行情報をクリアする。
  //
  // 到着画面 (`arrived`) に移ったときは、到着画面が内容を参照するため
  // そのまま残す。ホームへ戻るときに破棄される。
  useEffect(() => {
    if (isNavigating || mode === 'arrived') return;

    const store = useAppStore.getState();
    store.setNavProgress(null);
    if (store.hasArrived) store.setArrived(false);
    segmentIndexRef.current = 0;
    routeRef.current = null;
    lastProgressRef.current = null;
  }, [isNavigating, mode]);
}
