import {
  ARRIVAL_RADIUS_M,
  ARRIVAL_REMAINING_MAX_M,
  OFF_ROUTE_THRESHOLD_M,
  TURN_PASS_TOLERANCE_M,
  WAYPOINT_APPROACH_RADIUS_M,
  WAYPOINT_ARRIVAL_RADIUS_M,
  WAYPOINT_ARRIVAL_SPEED_KMH,
} from '../config';
import type { Coordinate, NavProgress, RouteOption, TurnPoint } from '../types';
import {
  calculateRealisticCyclingDuration,
} from './cyclingDuration';
import { cumulativeDistances, haversine, projectOntoPolylineFrom } from './geo';
import { STEEP_CLIMB_MIN_GRADE_PERCENT } from './elevation';
import { extractTurnPoints } from './turnPoints';

/**
 * ナビ中の残り時間のリアルタイム再計算オプション。
 *
 * 自転車モードでは、残り距離・残り獲得標高・残り曲がり角数から
 * リアル計算モデル (坂・曲がり角・信号待ち) で残り時間を出し直す。
 */
export interface NavProgressOptions {
  /** 自転車の巡航速度 (km/h)。自転車モードのときだけ渡す。 */
  cyclingCruiseSpeedKmh?: number;
  /**
   * 実走平均速度 (km/h)。オートポーズ (3 km/h 未満) を除いた
   * 実走の平均。サイコンの計測値が十分にない (未達) ときは渡さない。
   * 実走ペース ETA (settings.realRideEta) が ON のときだけ渡す。
   */
  realRideAvgSpeedKmh?: number;
  /**
   * 実走の累積距離 (m)。起動直後 (200m 未満) は設定の巡航速度と
   * 実走平均速度を重み付け平均して、時間の極端なブレを防ぐ。
   */
  realRideDistanceMeters?: number;
}

/** 実走ペース ETA: 実走平均速度を完全に信用するようになる距離 (m)。 */
export const REAL_ETA_BLEND_DISTANCE_M = 200;

/**
 * 残り区間の獲得標高 (m) と急勾配区間の獲得標高 (m) を求める。
 *
 * ルート頂点ごとの標高列 (`route.elevations`) と累積距離列から、
 * 現在地 (沿面距離 `distanceAlong`) より先の上りだけを合計する。
 * 標高データが無いときは 0 / 0 (ペナルティなし)。
 */
function remainingAscent(
  route: RouteOption,
  distances: readonly number[],
  distanceAlong: number,
): { ascent: number; steepAscent: number } {
  const elevations = route.elevations;
  if (!Array.isArray(elevations) || elevations.length !== distances.length) {
    return { ascent: 0, steepAscent: 0 };
  }
  let ascent = 0;
  let steepAscent = 0;
  for (let i = 1; i < elevations.length; i += 1) {
    const startAlong = distances[i - 1];
    const endAlong = distances[i];
    if (endAlong <= distanceAlong) continue; // 通過済み区間。
    const delta = elevations[i] - elevations[i - 1];
    if (delta <= 0) continue; // 上りだけを数える。
    ascent += delta;
    // 現在位置から始まるよう区間を切り詰めて斜度を測る。
    const clampedStart = Math.max(startAlong, distanceAlong);
    const span = endAlong - clampedStart;
    if (span >= 10 && (delta / span) * 100 >= STEEP_CLIMB_MIN_GRADE_PERCENT) {
      steepAscent += delta;
    }
  }
  return { ascent, steepAscent: Math.min(ascent, steepAscent) };
}

interface NavProgressResult {
  /** 画面へ渡す進行状況。 */
  progress: NavProgress;
  /** 走行中の線分の index (次回の単調増加ロックに使う)。 */
  segmentIndex: number;
}

/**
 * ルート上の距離 (始点からの沿面距離) が含まれるステップの index を求める。
 *
 * `steps[i]` は `[startDistance, endDistance]` の区間を表す。
 * 見つからないときは最後のステップを返す。
 */
function stepIndexAtDistance(steps: RouteOption['steps'], along: number): number {
  for (let i = 0; i < steps.length; i += 1) {
    if (along <= steps[i].endDistance + 0.5) return i;
  }
  return steps.length - 1;
}

/**
 * 曲がり角の場所から始まる区間 (曲がったあとに進む道) のステップ index。
 *
 * 曲がり角を含む区間の 1 つ先を返す。ステップの累積距離は OSRM 側の
 * 正規化値なのでジオメトリの累積距離と少しずれるが、「曲がったあとに
 * 進む道路名」を banners に見せる目的には十分である。
 */
function stepIndexAfterTurn(route: RouteOption, turn: TurnPoint): number {
  const at = stepIndexAtDistance(route.steps, turn.distanceAlong);
  return Math.min(at + 1, route.steps.length - 1);
}

/**
 * 現在地とルートから、ナビの進行状況を求める (純粋関数)。
 *
 * 案内の基準は **OSRM のステップではなくルートのジオメトリ** である。
 *
 * - 曲がり角は `extractTurnPoints()` がルート座標列から幾何学的に
 *   抽出したものを使う (進入方位と退出方位の差分による分類)。
 * - 現在地のルート上の位置は「`currentSegmentIndex` 以降の線分への
 *   投影」で求める。通過済みの区間より **後方へは戻らない**
 *   (単調増加ロック。GPS の揺れで似た形状の後方道路へ吸着しない)。
 * - 次の曲がり角までの残り距離は直線距離ではなく
 *   **ルート線に沿った累積距離** で算出する。
 * - 曲がり角の「通過」は、現在地の沿面距離が曲がり角の位置に
 *   `TURN_PASS_TOLERANCE_M` (3m) 以内で到達したとき。
 *   距離の増減を見るヒューリスティックは不要になった
 *   (通過済み区間へ戻らないため、沿面距離はほぼ単調に増える)。
 * - 残り距離は「ルート全体 − 進んだ距離」。
 * - 残り時間は「各ステップのまだ走っていない部分」の合計。
 * - 目的地から 25m 以内に入ったら到着扱いにする。
 *
 * @param currentSegmentIndex 前回まで走行していた線分の index
 *   (単調増加ロック。呼び出し側が前回の結果から引き継ぐ)。
 * @param cumulative ポリラインの累積距離 (事前計算があれば渡す)。
 * @param now 到着予定時刻の基準 (epoch ms)。
 * @param options 自転車モードのリアルタイム再計算オプション
 *   (`cyclingCruiseSpeedKmh` を渡すと残り時間をリアル計算モデルで出す)。
 */
export function computeNavProgress(
  route: RouteOption,
  position: Coordinate,
  destination: Coordinate | null,
  currentSegmentIndex: number,
  cumulative?: number[],
  now: number = Date.now(),
  options?: NavProgressOptions,
): NavProgressResult | null {
  const coords = route.geometry.coordinates;
  const steps = route.steps;
  if (coords.length < 2 || steps.length === 0) return null;

  const distances =
    cumulative && cumulative.length === coords.length
      ? cumulative
      : cumulativeDistances(coords);

  // 現在地をルートへ投影する。通過済みの線分より後ろには探さない。
  const projection = projectOntoPolylineFrom(
    coords,
    distances,
    position,
    currentSegmentIndex,
  );
  const { distanceAlong, distanceToLine, index: segmentIndex } = projection;

  // ルートのジオメトリから曲がり角を抽出する (ルートごとにキャッシュ)。
  const turns = extractTurnPoints(route, distances);

  // 次に向かう曲がり角 = まだ通過していない最初のターン。
  // (現在地が曲がり角の 3m 手前まで来たら通過済みとして扱う)
  let nextTurn: TurnPoint | null = null;
  let afterTurn: TurnPoint | null = null;
  for (const turn of turns) {
    if (turn.distanceAlong - distanceAlong <= TURN_PASS_TOLERANCE_M) continue;
    if (!nextTurn) {
      nextTurn = turn;
    } else {
      afterTurn = turn;
      break;
    }
  }

  // 残り距離 = ルート全体の距離 − 進んだ距離 (沿面距離)。
  const remainingDistance = Math.max(0, route.distance - distanceAlong);

  /**
   * 次の曲がり角までの距離。
   *
   * 直線距離ではなく **ルートに沿った累積距離の差**。
   * 曲がり角がもう無いときは目的地までの沿面距離になる。
   */
  const distanceToManeuver = nextTurn
    ? Math.max(0, nextTurn.distanceAlong - distanceAlong)
    : remainingDistance;

  /**
   * 残り時間 = 各ステップの「まだ走っていない部分」の合計。
   *
   * ステップは案内の基準としては使わないが、ORS / OSRM が持つ
   * 区間ごとの所要時間は残り時間の推定にそのまま使える。
   *
   * **自転車モード**では、このあとリアル計算モデル
   * (残り距離・残り獲得標高・残り曲がり角数・信号待ち) で出し直す。
   */
  let remainingDuration = 0;
  for (const s of steps) {
    if (s.duration <= 0) continue;
    // 通過済みのステップ。
    if (distanceAlong >= s.endDistance) continue;
    // まだ走り始めていないステップ。
    if (distanceAlong <= s.startDistance) {
      remainingDuration += s.duration;
      continue;
    }
    // 走っている途中のステップ。
    const ratio = s.distance > 0 ? (distanceAlong - s.startDistance) / s.distance : 1;
    remainingDuration += s.duration * (1 - Math.min(1, Math.max(0, ratio)));
  }

  // 自転車モード: 残り距離・残り獲得標高・残り曲がり角数から
  // リアル計算モデルで残り時間をリアルタイムに再計算する。
  // (ナビ中の「残り時間」が走行感覚どおりに減っていく)
  // 実走ペース ETA が ON のときは、基準速度をオートポーズ除外の
  // 実走平均速度へ寄せる。起動直後 (200m 未満) は設定の巡航速度と
  // 重み付け平均して、極端な時間ブレを防ぐ。
  let cyclingSpeed = options?.cyclingCruiseSpeedKmh;
  const realAvg = options?.realRideAvgSpeedKmh;
  if (realAvg != null && realAvg > 0) {
    const realDistance = options?.realRideDistanceMeters ?? REAL_ETA_BLEND_DISTANCE_M;
    const blend = Math.min(1, realDistance / REAL_ETA_BLEND_DISTANCE_M);
    const configured = cyclingSpeed ?? realAvg;
    cyclingSpeed = configured * (1 - blend) + realAvg * blend;
  }
  if (cyclingSpeed != null && cyclingSpeed > 0) {
    const remainingTurns = turns.filter(
      (turn) => turn.distanceAlong - distanceAlong > TURN_PASS_TOLERANCE_M,
    ).length;
    const { ascent, steepAscent } = remainingAscent(route, distances, distanceAlong);
    const realistic = calculateRealisticCyclingDuration({
      distanceMeters: remainingDistance,
      ascentMeters: ascent,
      steepAscentMeters: steepAscent,
      turnCount: remainingTurns,
      cruiseSpeedKmh: cyclingSpeed,
    });
    if (Number.isFinite(realistic)) {
      remainingDuration = realistic;
    }
  }

  // 目的地までの直線距離。到着判定に使う。
  // 「直線距離が 12m 以内」かつ「ルート終点までの残り距離が 20m 未満」の
  // 両方を満たしたときだけ到着とみなす (隣の道での誤到着防止 — v2.1.1)。
  const distanceToDestination = destination ? haversine(position, destination) : Infinity;
  const arrived =
    distanceToDestination <= ARRIVAL_RADIUS_M && remainingDistance < ARRIVAL_REMAINING_MAX_M;

  const progress: NavProgress = {
    currentStepIndex: stepIndexAtDistance(steps, distanceAlong),
    nextStepIndex: nextTurn ? stepIndexAfterTurn(route, nextTurn) : steps.length - 1,
    afterStepIndex: afterTurn ? stepIndexAfterTurn(route, afterTurn) : steps.length - 1,
    distanceToManeuver,
    distanceAlong,
    remainingDistance,
    remainingDuration,
    eta: now + remainingDuration * 1000,
    // 逸脱の確定 (3 秒継続) は useAutoReroute 側で行う。
    // ここでは瞬間値を持たせる (デバッグと表示の参考用)。
    offRoute: route.distance > 500 && distanceToLine > OFF_ROUTE_THRESHOLD_M,
    arrived,
    nextTurn,
    afterTurn,
  };

  return { progress, segmentIndex };
}

/**
 * 経由地 (waypoints[0]) に「到着」したかを判定する純関数。
 *
 * 到着とみなす条件は次のどちらか (v2.1.2):
 *
 * 1. 経由地ピンまでの**直線距離**が `WAYPOINT_ARRIVAL_RADIUS_M` (25m) 以内。
 *    お店の玄関前までルートが来ていれば、あとは敷地内を歩いて
 *    入った状態でも到着扱いにする。
 * 2. 経由地をルートへ投影した点 (**最寄り到達点** — ルート上で経由地に
 *    最も近い点) の付近にいて、速度が `WAYPOINT_ARRIVAL_SPEED_KMH`
 *    (2.0km/h) 未満 (ほぼ停止 = 駐輪・入店状態)。
 *    敷地が広くてピンから 25m 以上離れた駐輪場に止めたときでも
 *    「もう着いている」と判定できるようにする。
 *
 * 建物の奥へ回り込むようなルートでは、ルート案内は最寄り到達点を
 * 通過した時点で実質完了している。この判定なら「ルートが建物の
 * 裏側まで迂回していて到着が鳴らない」事態を防げる。
 *
 * @param waypoint 経由地 (現在地から一番近い順 = waypoints[0])。
 * @param position 現在地 (生の測位座標。吸着前でもよい)。
 * @param speedMps 現在の速度 (m/s)。不明のときは null (条件 2 は不成立)。
 * @param route 現在案内中のルート。
 * @param cumulative ルートの累積距離列 (`cumulativeDistances` の結果)。
 * @returns 到着したら true。
 */
export function isWaypointArrived(
  waypoint: Coordinate,
  position: Coordinate,
  speedMps: number | null,
  route: RouteOption,
  cumulative: number[],
): boolean {
  // 条件 1: ピンまでの直線距離。
  const straight = haversine(position, waypoint);
  if (straight <= WAYPOINT_ARRIVAL_RADIUS_M) return true;

  // 条件 2: 最寄り到達点付近でほぼ停止。
  if (speedMps == null || speedMps * 3.6 >= WAYPOINT_ARRIVAL_SPEED_KMH) return false;

  const coords = route.geometry.coordinates;
  const projection = projectOntoPolylineFrom(coords, cumulative, waypoint, 0);
  // 最寄り到達点 (ルート上で経由地に最も近い点) 自体への直線距離。
  // 現在地がその点の近くにいなければ「経由地の前を通り過ぎた」だけ。
  const toApproach = haversine(position, projection.coordinate);
  if (toApproach > WAYPOINT_APPROACH_RADIUS_M) return false;

  // 単調増加ロックの前段として、現在地の投影が最寄り到達点より
  // 十分に手前なら「まだ来ていない」。逆に最寄り到達点を越えて
  // いても (通り過ぎて停まった) 到着扱いにする。
  const waypointAlong = cumulative[projection.index] ?? 0;
  const positionProjection = projectOntoPolylineFrom(coords, cumulative, position, 0);
  if (positionProjection.distanceToLine > WAYPOINT_APPROACH_RADIUS_M) return false;

  // 現在地の沿面距離が最寄り到達点の 20m 手前より前なら未到達。
  // (同じ道を「行き」に通って停まったケースを除外する)
  return positionProjection.distanceAlong >= waypointAlong - 20;
}
