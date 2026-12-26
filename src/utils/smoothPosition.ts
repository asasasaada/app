import { SMOOTH_POSITION_DURATION_MS } from '../config';
import type { Coordinate } from '../types';
import { haversine } from './geo';
import { lerpAngle, lerpCoordinate } from './routeSnap';

/**
 * 現在位置の滑らかな補間。
 *
 * GPS の更新は 1 秒ごとなので、そのままだと自車マーカーとカメラが
 * 1 秒おきにカクッと飛ぶ。ここでは `requestAnimationFrame` を使い、
 * 現在の描画位置から新しい目標位置へ一定時間かけて等速で補間する。
 *
 * - 補間の窓口は `SMOOTH_POSITION_DURATION_MS` (950ms)。
 *   GPS の更新間隔とほぼ同じなので、位置更新のたびに
 *   「いまの位置 → 次の位置」の補間が続き、区切れて見えない。
 * - 座標と方位を同時に補間する。方位は 0 度を挟んで逆回転しないよう
 *   角度として補間する。
 *
 * - 目標が 1 秒より短い間隔で更新される場合 (デモ走行は 30fps) にも対応する。
 *   そのときは「毎回 950ms の窓を作り直す」と窓の開始時刻が毎回
 *   巻き戻り、位置が 1 フレームも進まない (マーカーが動かない)。
 *   ここでは窓を作り直すたびに「いま描いている位置」と「新しい目標」
 *   を作り直した計画 (MotionPlan) にして、目標が動いているときは
 *   その速度でも追いかける。止まった目標には 950ms でぴったり届く。
 *
 * -module スコープで状態を保つので、React の再レンダリングでは
 *   補間の続きが途切れない。
 * - 購読は `useSyncExternalStore` 想定の「引数なしコールバック」にする。
 *   補間の 1 フレームごとに購読者へ通知し、購読している
 *   マーカーだけが再描画される。
 */

/** 補間中の現在位置。 */
export interface SmoothPosition {
  /** 描画に使う座標。 */
  coordinate: Coordinate;
  /** 進行方向 (degrees, 0 = 北)。 */
  bearing: number;
  /** 有効な位置が入っているか。 */
  initialized: boolean;
}

/** 購読中のリスナー。 */
const listeners = new Set<() => void>();

/** いま描画している位置。 */
let current: SmoothPosition = {
  coordinate: { longitude: 0, latitude: 0 },
  bearing: 0,
  initialized: false,
};

/** 最新の目標位置。 */
let target: SmoothPosition | null = null;

/**
 * 補間の窓 (動きの計画)。
 *
 * 「どこから」「どの速さで」「どの方向へ」「いつまで」動くかを
 * 1 つの計画として持つ。目標が更新されるたびに作り直す。
 */
interface MotionPlan {
  /** 出発地点。 */
  from: Coordinate;
  /** 目標地点。 */
  to: Coordinate;
  /** 窓の開始時刻 (ms)。 */
  startedAt: number;
  /** 目標までの距離 (m)。 */
  distance: number;
  /** 移動速度 (m/s)。 */
  speed: number;
  /** 目標に到達するまでの時間 (ms)。 */
  durationMs: number;
  /** 出発時の方位。 */
  fromBearing: number;
  /** 目標の方位。 */
  toBearing: number;
}

/** 現在の補間の計画。 */
let plan: MotionPlan | null = null;

/**
 * 次のフレームで計画を作り直すかどうか。
 *
 * 目標が来た時点では、いま描いている位置から新しい計画を始める。
 */
let pending = false;

/** 実行中の `requestAnimationFrame` の ID。 */
let frame: number | null = null;

/**
 * 目標の移動速度の推定 (m/s)。
 *
 * 目標が動いているときは、その速度で追いかける。
 * (デモ走行の疑似位置は 30fps で更新されるので、
 *  950ms の窓を作り直すだけでは位置が進まなくなる)
 */
let targetSpeed = 0;

/** 直前の目標位置。 */
let previousTarget: Coordinate | null = null;

/** 直前の目標位置を通知した時刻 (ms)。 */
let previousTargetAt = 0;

/** アニメーションフレームが使える環境かどうか。 */
const hasAnimationFrame =
  typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';

/**
 * 追いかける速度の上限 (m/s)。
 *
 * 60 m/s = 216 km/h。これを超える推定は位置の跳躍 (測位誤差) なので、
 * 「ものすごい速さで飛ぶ」とは解釈しない。
 */
const MAX_CHASE_SPEED_MPS = 60;

/**
 * 速度の推定に使う最小の間隔 (ms)。
 *
 * ほとんど同時に目標が増えたときは、間隔が小さすぎて速度の推定が
 * 壊れる (0 秒で数百メートル動いたように見える) ので無視する。
 */
const MIN_SPEED_SAMPLE_MS = 20;

/** 購読中のリスナーへ通知する。 */
function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 購読側の例外で補間を止めない。
    }
  }
}

/**
 * いま描いている位置から新しい目標への計画を作る。
 *
 * 速度は「950ms で届く速さ」と「目標が動いている速さ」の大きい方を
 * 使う。止まった目標なら前者が効いて 950ms でぴったり着き、
 * 動き続ける目標なら後者が効いて取りこぼさない。
 */
function buildPlan(now: number): MotionPlan | null {
  if (!target) return null;

  const from = current.coordinate;
  const distance = haversine(from, target.coordinate);
  const arriveSpeed = distance / (SMOOTH_POSITION_DURATION_MS / 1000);
  const speed = Math.max(arriveSpeed, targetSpeed);
  const durationMs =
    speed > 0 ? Math.min(SMOOTH_POSITION_DURATION_MS, (distance / speed) * 1000) : 0;

  return {
    from,
    to: target.coordinate,
    startedAt: now,
    distance,
    speed,
    durationMs,
    fromBearing: current.bearing,
    toBearing: target.bearing,
  };
}

/**
 * 計画に沿って現在位置を進める。
 *
 * 戻り値は「目標に届いたか」。
 */
function advancePlan(now: number): boolean {
  if (!plan) return false;

  const elapsedMs = now - plan.startedAt;
  const moved = Math.min(plan.distance, (plan.speed * elapsedMs) / 1000);
  const positionRatio = plan.distance > 0 ? moved / plan.distance : 1;
  const bearingRatio =
    plan.durationMs > 0 ? Math.min(1, elapsedMs / plan.durationMs) : 1;

  current = {
    coordinate: lerpCoordinate(plan.from, plan.to, positionRatio),
    bearing: lerpAngle(plan.fromBearing, plan.toBearing, bearingRatio),
    initialized: true,
  };
  return moved >= plan.distance;
}

/** 補間ループの 1 フレーム。 */
function tick(now: number): void {
  if (!target) {
    frame = null;
    return;
  }

  // ここでは必ず直前の計画ぶんだけ位置を進める。
  // 目標が来たフレームで「止めてから計画を作り直す」と、
  // 30fps で更新されるデモ走行ではフレームの半分しか進まなくなり、
  // マーカーが実際より遥かに遅れる (画面外に出てしまう) ことになる。
  const arrived = advancePlan(now);

  // 目標が来た直後のフレームで、新しい計画を作り直す。
  if (pending) {
    pending = false;
    plan = buildPlan(now);
    emit();
    frame = requestAnimationFrame(tick);
    return;
  }

  if (!plan) {
    frame = requestAnimationFrame(tick);
    return;
  }

  emit();

  // 目標に届いたらフレームを止める (次の目標で再開する)。
  if (arrived) {
    frame = null;
    return;
  }

  frame = requestAnimationFrame(tick);
}

/**
 * 新しい目標位置を渡す。
 *
 * 補間の途中なら「いま描いている位置」から新しい目標へ続けて補間する。
 * 最初の 1 回 (有効な位置がまだないとき) は補間せず、
 * その場で目標の位置を表示する。
 */
export function setSmoothTarget(coordinate: Coordinate, bearing: number): void {
  const next: SmoothPosition = {
    coordinate: { longitude: coordinate.longitude, latitude: coordinate.latitude },
    bearing: Number.isFinite(bearing) ? ((bearing % 360) + 360) % 360 : 0,
    initialized: true,
  };

  // 目標が変わらなければ補間を再開しない。
  if (
    target &&
    target.coordinate.longitude === next.coordinate.longitude &&
    target.coordinate.latitude === next.coordinate.latitude &&
    target.bearing === next.bearing
  ) {
    return;
  }

  // 目標が動いた速さを推定する (追いかける速度の目安)。
  const now = Date.now();
  if (previousTarget) {
    const elapsed = now - previousTargetAt;
    if (elapsed >= MIN_SPEED_SAMPLE_MS) {
      const moved = haversine(previousTarget, next.coordinate);
      const speed = moved / (elapsed / 1000);
      targetSpeed = Math.min(speed, MAX_CHASE_SPEED_MPS);
    }
  }
  previousTarget = { longitude: next.coordinate.longitude, latitude: next.coordinate.latitude };
  previousTargetAt = now;

  target = next;

  // 最初の位置のときは、座標 (0, 0) から補間しない。
  if (!current.initialized) {
    current = next;
    plan = null;
    pending = false;
    emit();
    return;
  }

  if (!hasAnimationFrame) {
    // アニメーションフレームが使えない環境では即座に使う。
    current = next;
    plan = null;
    pending = false;
    emit();
    return;
  }

  // 次のフレームで新しい計画を作り直す。
  pending = true;
  if (frame == null) {
    frame = requestAnimationFrame(tick);
  }
}

/** いま描画している位置を返す。 */
export function getSmoothPosition(): SmoothPosition {
  return current;
}

/** 位置の変化を購読する。戻り値を呼ぶと購読を解除する。 */
export function subscribeSmoothPosition(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 補間の状態を初期化する。
 *
 * ルートが変わったときなど、位置を飛ばしたいときに使う。
 */
export function resetSmoothPosition(coordinate?: Coordinate, bearing = 0): void {
  if (frame != null && hasAnimationFrame) {
    cancelAnimationFrame(frame);
    frame = null;
  }
  target = null;
  plan = null;
  pending = false;
  targetSpeed = 0;
  previousTarget = null;
  previousTargetAt = 0;

  if (coordinate) {
    current = {
      coordinate: { longitude: coordinate.longitude, latitude: coordinate.latitude },
      bearing,
      initialized: true,
    };
  } else {
    current = {
      coordinate: { longitude: 0, latitude: 0 },
      bearing: 0,
      initialized: false,
    };
  }
  emit();
}
