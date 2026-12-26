import { useEffect, useMemo, useRef } from 'react';
import {
  OFF_ROUTE_SUSTAIN_MS,
  OFF_ROUTE_THRESHOLD_M,
  REROUTE_COOLDOWN_MS,
} from '../config';
import { fetchRoute } from '../services/routing';
import { useSelectedRoute } from './useActiveRoute';
import { useEffectivePosition } from './useEffectivePosition';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { cumulativeDistances, projectOntoPolylineFrom } from '../utils/geo';

/**
 * ルートから大きく外れたら、自動で現在地から目的地へのルートを取り直す。
 *
 * - 逸脱の判定は「現在地からルートのポリラインまでの最短距離」が
 *   `OFF_ROUTE_THRESHOLD_M` (35m) を超えた **状態が 3 秒継続** したとき。
 *   一瞬の GPS 跳ねや、道路の脇で数秒止まっただけで
 *   リルートしない (連続して距離を観測してから確定する)。
 * - 判定に使う投影は「すでに通過した線分以降」を前方優先で探す
 *   (単調増加ロック)。後方の平行な道路との距離で誤判定しない。
 * - 逸脱が確定したら「ルートを外れました。再検索します」の音声
 *   (`recomputing`) が鳴り、上部バナーに「リルート中...」を出す。
 * - 再取得の始点は **補正なしの生の現在地 GPS 座標 + 現在の移動方位
 *   (heading)**。スナップ補正済み座標を使うと「来た道へ戻す案内」に
 *   なってしまうため (v2.1.1)。
 * - 再取得では **未通過の経由地を必ず引き継ぐ** (v2.1.4)。
 *   現在位置よりルート上で後方にある経由地だけを
 *   `現在地 → 経由地 (順番通り) → 目的地` の順で渡す。
 * - 一度リルートしたら 10 秒間は再取得しない (連続したリクエストを防ぐ)。
 * - 取得に失敗した場合は古いルートをそのまま使い続ける。
 */
export function useAutoReroute(): void {
  const mode = useAppStore((state) => state.mode);
  // デモ走行中は疑似位置で逸脱判定する。
  const position = useEffectivePosition();
  const destination = useAppStore((state) => state.destination);
  const travelMode = useAppStore((state) => state.travelMode);
  const route = useSelectedRoute();

  const isNavigating = mode === 'navigating';

  const cumulative = useMemo(() => {
    if (!route) return [];
    return cumulativeDistances(route.geometry.coordinates);
  }, [route]);

  /** リルート要求を処理中かどうか。 */
  const inFlightRef = useRef(false);
  /** 最後にリルートした時刻 (epoch ms)。クールダウンの判定に使う。 */
  const lastRerouteAtRef = useRef(0);
  /** 逸脱が継続し始めた時刻 (epoch ms)。ルート上に戻ったら null に戻す。 */
  const offRouteSinceRef = useRef<number | null>(null);
  /** 前方優先探索の開始線分 (単調増加ロック)。 */
  const segmentIndexRef = useRef(0);
  /** 逸脱を計時しているルート。差し替わったら計時をやり直す。 */
  const routeRef = useRef<typeof route>(null);

  useEffect(() => {
    // ナビを離れた / 位置が無いときは計時をリセットする。
    if (!isNavigating || !route || !position || !destination) {
      offRouteSinceRef.current = null;
      return;
    }

    // GPX コース走行中は自動リルートしない
    // (コースの軌跡そのものを案内するため、サーバールートに差し替えない)。
    if (useAppStore.getState().gpxCourse) {
      offRouteSinceRef.current = null;
      return;
    }

    // ルートが差し替わったら (リルート後を含む) 判定をやり直す。
    if (routeRef.current !== route) {
      routeRef.current = route;
      segmentIndexRef.current = 0;
      offRouteSinceRef.current = null;
    }

    // 短いルートは GPS の誤差で逸脱と誤判定されやすいため対象外にする。
    if (route.distance <= 500) {
      offRouteSinceRef.current = null;
      return;
    }

    // 現在地を「通過済み線分以降」へ前方優先で投影する。
    const projection = projectOntoPolylineFrom(
      route.geometry.coordinates,
      cumulative,
      position,
      segmentIndexRef.current,
    );
    segmentIndexRef.current = Math.max(segmentIndexRef.current, projection.index);

    const now = Date.now();

    // ルート上 (しきい値以内) に戻ったら計時をやり直す。
    if (projection.distanceToLine <= OFF_ROUTE_THRESHOLD_M) {
      offRouteSinceRef.current = null;
      return;
    }

    // 逸脱の計時を始める (この時点ではまだリルートしない)。
    if (offRouteSinceRef.current == null) {
      offRouteSinceRef.current = now;
      return;
    }

    // 35m 超が 3 秒継続して初めて逸脱と確定する。
    if (now - offRouteSinceRef.current < OFF_ROUTE_SUSTAIN_MS) return;

    // クールダウン中は再取得しない (計時はいったん戻す)。
    if (now - lastRerouteAtRef.current < REROUTE_COOLDOWN_MS) {
      offRouteSinceRef.current = null;
      return;
    }

    offRouteSinceRef.current = null;
    inFlightRef.current = true;
    lastRerouteAtRef.current = now;
    useAppStore.getState().setRerouting(true);

    // リルートの始点は「補正なしの生の現在地 GPS 座標 + 現在の移動方位」。
    // 吸着 (スナップ) 補正済みの座標や古い方位を使うと、
    // 「いま来た道へ戻す案内」になってしまうため (v2.1.1)。
    // デモ走行中だけ疑似位置で再計算する。
    const locationState = useLocationStore.getState();
    const rawOrigin =
      locationState.demoPosition ??
      locationState.position ?? {
        latitude: position.latitude,
        longitude: position.longitude,
      };
    const rawHeading = locationState.heading ?? undefined;

    // 未通過の経由地だけを再経路探索に引き継ぐ (v2.1.4)。
    // 以前は `[]` を渡していたため、経由地ナビ中のリルートで
    // **経由地を飛ばして最終目的地へ直行するルート**が引かれていた。
    // 「未通過」の判定は現在位置のルート上の距離より後方にある経由地のみ。
    // (すでに通り過ぎた経由地を入れると来た道へ戻す案内になるため)
    const appState = useAppStore.getState();
    const unpassedWaypoints = appState.waypoints.filter((waypoint) => {
      const waypointProjection = projectOntoPolylineFrom(
        route.geometry.coordinates,
        cumulative,
        { latitude: waypoint.latitude, longitude: waypoint.longitude },
        0,
      );
      return waypointProjection.distanceAlong > projection.distanceAlong - 15;
    });

    const reroute = async () => {
      try {
        const plan = await fetchRoute(
          { latitude: rawOrigin.latitude, longitude: rawOrigin.longitude },
          { latitude: destination.latitude, longitude: destination.longitude },
          travelMode,
          // 再経路探索でも「安心 (歩道優先)」の方針を引き継ぐ。
          undefined,
          unpassedWaypoints.map((waypoint) => ({
            latitude: waypoint.latitude,
            longitude: waypoint.longitude,
          })),
          appState.routePolicy,
          rawHeading,
        );
        const store = useAppStore.getState();
        store.setRoutePlan(travelMode, plan);
        // ルートが変わったので進捗は作り直す。
        store.setNavProgress(null);
      } catch (error) {
        console.warn('[Reroute] 再経路探索に失敗しました', error);
      } finally {
        useAppStore.getState().setRerouting(false);
        inFlightRef.current = false;
      }
    };

    void reroute();
  }, [isNavigating, route, position, cumulative, destination, travelMode]);
}
