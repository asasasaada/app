import { useEffect, useMemo } from 'react';
import * as Haptics from 'expo-haptics';
import { useSelectedRoute } from './useActiveRoute';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { useEffectivePosition } from './useEffectivePosition';
import { cumulativeDistances } from '../utils/geo';
import { isWaypointArrived } from '../utils/navigation';
import { playVoiceQueue } from '../services/voice';

/**
 * 経由地への到着を検知して「経由地に到着しました」シートを出す (v2.1.2)。
 *
 * 判定は `isWaypointArrived` (純関数) に委譲:
 *
 * - 経由地ピンから **直線 25m 以内** に進入した、または
 * - 経由地の **最寄り到達点** (ルート上で経由地に最も近い点) の付近で
 *   速度 2.0km/h 未満 (ほぼ停止 = 駐輪・入店) になった
 *
 * 建物の敷地が広く、ルートが建物の裏へ回り込むケースでも
 * 「ピンの近くで止まったら到着」を成立させるための判定。
 *
 - 到着したら効果音 (`finish`) + バイブレーションで知らせ、
 * 到着シート (`waypointArrival`) を開く。1 経由地につき 1 回だけ
 * (出発して `waypoints[0]` が替われば次の経由地で再度判定する)。
 *
 * - GPX コース走行中は対象外 (経由地を持たないため)。
 * - 判定はナビ中 (`mode === 'navigating'`) かつ経由地があるときだけ。
 */
export function useWaypointArrival(): void {
  const mode = useAppStore((state) => state.mode);
  const waypoints = useAppStore((state) => state.waypoints);
  const waypointArrival = useAppStore((state) => state.waypointArrival);
  // デモ走行中は疑似位置で判定する (useNavProgress と同じ方針)。
  const position = useEffectivePosition();
  const route = useSelectedRoute();

  const isNavigating = mode === 'navigating';

  const cumulative = useMemo(() => {
    if (!route) return [];
    return cumulativeDistances(route.geometry.coordinates);
  }, [route]);

  useEffect(() => {
    // ナビ中でない / ルートも位置も無いときは判定しない。
    if (!isNavigating || !route || !position) return;
    // GPX コース走行中は経由地到着判定をしない。
    if (useAppStore.getState().gpxCourse) return;
    // シートがすでに開いている (休憩中を含む) あいだは判定しない。
    if (useAppStore.getState().waypointArrival != null) return;

    // 次に到着すべき経由地 (配列の先頭)。
    const waypoint = waypoints[0];
    if (!waypoint) return;

    // 速度: デモ走行中はデモ速度、実走はロケーションストアの速度。
    const locationState = useLocationStore.getState();
    const speedMps = locationState.demoPosition != null
      ? locationState.demoSpeedMps
      : locationState.speed;

    const arrived = isWaypointArrived(
      { latitude: waypoint.latitude, longitude: waypoint.longitude },
      position,
      speedMps,
      route,
      cumulative,
    );
    if (!arrived) return;

    // 到着: 効果音 + バイブレーション + シート表示。
    // 1 経由地につき 1 回だけ発火させる (出発で waypoints[0] が替われば
    // 再度判定される)。
    playVoiceQueue(['finish']);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    useAppStore.getState().openWaypointArrival(waypoint.name);
  }, [isNavigating, route, position, cumulative, waypoints, waypointArrival]);

  // waypointArrival 変数は「シートを閉じた (出発した) 時点で
  // 残りの経由地について再判定する」トリガーとして購読しているだけ。
  void waypointArrival;
}
