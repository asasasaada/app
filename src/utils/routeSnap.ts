import type { Coordinate } from '../types';
import { bearingBetween, projectOntoPolylineFrom } from './geo';

/**
 * 現在地をルート (ポリライン) へ吸着させる処理。
 *
 * GPS の微小誤差で自車アイコンが道路から少し外れて見える問題を防ぐ。
 * 生の測位座標からポリライン上の最も近い点 (垂線の足) を求め、
 * 一定距離以内ならその点へ表示位置を移す。
 */

/** 吸着の結果。 */
export interface RouteSnapResult {
  /** 表示に使う座標 (吸着できたときはルート上の点)。 */
  coordinate: Coordinate;
  /** 進行方向 (degrees, 0 = 北)。 */
  bearing: number;
  /** 生の座標からルートまでの最短距離 (m)。 */
  distanceToLine: number;
  /** ルートへ吸着できたか。 */
  snapped: boolean;
  /** 吸着点のある線分の index (単調増加ロックの進行判定に使う)。 */
  index: number;
}

/** 2 つの角度の差 (0〜180)。 */
export function angleDifference(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/**
 * 角度を 2 つの角度の間で補間する (0 → 350 は 350 へ近道で向かう)。
 *
 * 方位の補間で 0 度を挟んで逆回転しないために使う。
 */
export function lerpAngle(from: number, to: number, t: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return (from + delta * t + 360) % 360;
}

/**
 * 座標を線形補間する。
 */
export function lerpCoordinate(from: Coordinate, to: Coordinate, t: number): Coordinate {
  return {
    longitude: from.longitude + (to.longitude - from.longitude) * t,
    latitude: from.latitude + (to.latitude - from.latitude) * t,
  };
}

/**
 * 生の座標をルートへ吸着させる。
 *
 * @param coords ルートのポリライン ([経度, 緯度] の配列)。
 * @param cumulative ポリラインの累積距離 (m)。
 * @param position 生の測位座標。
 * @param threshold 吸着を許す最大距離 (m)。これより外側なら吸着しない。
 * @param fallbackBearing 吸着できなかったときに使う進行方向 (degrees)。
 * @param fromIndex 探索を始める線分の index。ナビ中は「すでに通過した
 *   区間」を渡すことで、後方の区間へ吸着して戻るのを防ぐ
 *   (単調増加ロック)。省略時はルート全体から探す。
 */
export function snapToRoute(
  coords: [number, number][],
  cumulative: number[],
  position: Coordinate,
  threshold: number,
  fallbackBearing: number,
  fromIndex = 0,
): RouteSnapResult {
  if (coords.length < 2) {
    return {
      coordinate: position,
      bearing: fallbackBearing,
      distanceToLine: Infinity,
      snapped: false,
      index: 0,
    };
  }

  const projection = projectOntoPolylineFrom(coords, cumulative, position, fromIndex);
  const { distanceToLine, coordinate, index, ratio } = projection;

  if (distanceToLine > threshold) {
    // ルートから離れすぎているときは生の座標を表示する。
    // (リルート判定もそのまま行えるようにするため)
    return {
      coordinate: position,
      bearing: fallbackBearing,
      distanceToLine,
      snapped: false,
      index,
    };
  }

  // 吸着先の進行方向は、その点のある線分の向きを使う。
  const a: Coordinate = { longitude: coords[index][0], latitude: coords[index][1] };
  const b: Coordinate = {
    longitude: coords[index + 1][0],
    latitude: coords[index + 1][1],
  };
  const segmentBearing = bearingBetween(a, b);
  // 端数で同じ点上にあるときは次の線分の向きを借りる。
  const bearing =
    ratio > 0 && ratio < 1
      ? segmentBearing
      : index + 1 < coords.length - 1
        ? bearingBetween(b, {
            longitude: coords[index + 2][0],
            latitude: coords[index + 2][1],
          })
        : segmentBearing;

  return {
    coordinate,
    bearing,
    distanceToLine,
    snapped: true,
    index,
  };
}
