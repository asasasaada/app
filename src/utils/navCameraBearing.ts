/**
 * ナビ中カメラの**進行方向 (bearing) を 1 本化**するフィルタ (v2.1.4)。
 *
 * かつてはナビ中のカメラ回転を端末の電子コンパス (磁気センサー) に
 * 追従させていた。しかし車内や送電線の近くでは磁気センサーが数秒ごとに
 * 数十度振れ、GPS heading と競合して**地図が激しく回転・振動**した。
 *
 * そこでナビ中のカメラ向きは次の単一ルールに統一する:
 *
 * - 目標方位は **GPS の移動差分から推定した進行方位** (コンパスは使わない)。
 * - 移動速度が `5.0 km/h` 以上のときだけ追従を更新する。
 *   更新はローパスフィルタ (EMA) + **1 回あたりの最大回転角制限**付きで、
 *   磁気ノイズのような瞬間的な向きの跳ねをなめらかに吸収する。
 * - `5.0 km/h` 未満 (信号待ち・一時停止) では **直前の向きをロック**する。
 *   停止中にコンパスが振れてもカメラは回らない。
 *
 * 状態 (前回方位・前回座標) はこのモジュールに置く。呼び出しは
 * `SmoothPositionFeeder` (何も描画しないリーフ) の effect 内だけなので、
 * レンダリング中のモジュール書き換えは発生しない。
 */
import type { Coordinate } from '../types';
import { haversine } from './geo';

/** この速度未満ではカメラの向きを更新しない (信号待ち・停止中はロック)。 */
export const NAV_HEADING_MIN_SPEED_KMH = 5.0;

/** 1 秒あたりの更新 (GPS は 1Hz) での平滑化係数。小さいほどなめらか。 */
const BEARING_EMA_ALPHA = 0.35;

/** 1 回の更新で回せる最大角度 (度)。磁気ノイズの瞬間跳ねを抑える。 */
const MAX_STEP_DEG = 20;

/** 移動差分で方位を推定するのに必要な最小移動距離 (m)。GPS 誤差で動かない。 */
const MIN_MOVE_FOR_BEARING_M = 3;

/** 前回の出力方位 ( degrees, 0 = 北)。まだ出力していないときは null。 */
let lastBearing: number | null = null;
/** 前回の入力座標 (移動差分方位の推定に使う)。 */
let lastCoordinate: Coordinate | null = null;
/** 直近に確定した移動方位 (度)。低速でロック中の向きの候補。 */
let lastMovementBearing: number | null = null;

/** 角度差を [-180, 180) に正規化する。 */
function angleDiff(target: number, current: number): number {
  return ((target - current + 540) % 360) - 180;
}

/** 2 点間の移動方位 (degrees, 0 = 北、時計回り) を求める。 */
function movementBearingFrom(previous: Coordinate, current: Coordinate): number {
  const dLng = (current.longitude - previous.longitude) * Math.PI / 180;
  const lat1 = previous.latitude * Math.PI / 180;
  const lat2 = current.latitude * Math.PI / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * ナビ中カメラが向くべき方位を 1 つ返す。
 *
 * - `speedMps` が基準速度未満 (または不明) → 直前の方位をそのまま返す (ロック)。
 * - 基準速度以上 → 移動差分方位 (無ければコンパス) を EMA + 角度制限で追従。
 *
 * `compassHeading` はカメラの目標としては使わない (磁気ノイズ源)。
 * 移動差分がまだ取れない立ち上がり時の初期値としてだけ使う。
 */
export function updateNavCameraBearing(
  position: Coordinate,
  speedMps: number | null,
  compassHeading: number | null,
): number {
  // まず移動差分方位を更新する (ロック中も記録しておく)。
  if (lastCoordinate != null) {
    const moved = haversine(lastCoordinate, position);
    if (moved >= MIN_MOVE_FOR_BEARING_M) {
      lastMovementBearing = movementBearingFrom(lastCoordinate, position);
    }
  }
  lastCoordinate = position;

  // 低速・停止中は直前の向きを固定する (信号待ちで地図が振れない)。
  if (speedMps == null || speedMps * 3.6 < NAV_HEADING_MIN_SPEED_KMH) {
    return lastBearing ?? lastMovementBearing ?? compassHeading ?? 0;
  }

  const target = lastMovementBearing ?? compassHeading;
  if (target == null) return lastBearing ?? 0;

  if (lastBearing == null) {
    // 立ち上がり: 最初の確定方位をそのまま採用する。
    lastBearing = target;
    return lastBearing;
  }

  // ローパス + 最大回転角制限付きで追従する。
  const diff = angleDiff(target, lastBearing);
  const step = Math.max(-MAX_STEP_DEG, Math.min(MAX_STEP_DEG, diff * BEARING_EMA_ALPHA));
  lastBearing = (lastBearing + step + 360) % 360;
  return lastBearing;
}

/** ナビを開始するときにフィルタの状態をリセットする (前回走行の方位を引き継がない)。 */
export function resetNavCameraBearing(): void {
  lastBearing = null;
  lastCoordinate = null;
  lastMovementBearing = null;
}
