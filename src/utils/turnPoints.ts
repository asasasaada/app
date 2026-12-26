import {
  TURN_LOOKAROUND_M,
  TURN_MERGE_GAP_M,
  TURN_SLIGHT_MAX_DEG,
  TURN_STRAIGHT_MAX_DEG,
  TURN_UTURN_MIN_DEG,
} from '../config';
import type { Coordinate, RouteOption, TurnDirection, TurnPoint } from '../types';
import { bearingBetween, cumulativeDistances, positionAtDistanceAlong } from './geo';

/**
 * ルートの **ジオメトリそのもの** から曲がり角を抽出するモジュール (純粋関数)。
 *
 * OSRM / ORS が返すステップの指示テキスト (`instruction`) や
 * `maneuver.type` は一切信用しない。ルートの座標列
 * `[lng, lat][]` を解析して、幾何学的に正確な曲がり角を求める。
 *
 * 判定方法:
 *
 * 1. 各頂点について「手前 `TURN_LOOKAROUND_M` (20m) 地点 → 頂点」の
 *    進入方位と「頂点 → 通過後 20m 地点」の退出方位を測る。
 *    (隣接頂点どうしの差分ではないので、頂点が細かく刻まれた
 *    ルートでも安定した角度が得られる)
 * 2. 両方位の符号付き差分 (-180°〜+180°、右回りがプラス) を
 *    分類表 (`classifyTurnDirection`) に当てはめる。
 * 3. |Δ| < 25° は直進として除外する (緩やかなカーブで誤案内しない)。
 * 4. 15m 以内で連続する曲がり角は 1 つのターンに合算する。
 *    (進入方位 = 先頭の進入方位、退出方位 = 最後の退出方位。
 *     合算の結果が直進に戻る S 字カーブは案内から消える)
 */

/**
 * 2 つの方位の符号付き差分を -180°〜+180° に正規化して返す。
 *
 * 右回り (時計回り) がプラス、左回りがマイナス。
 */
export function signedAngleDifference(fromBearing: number, toBearing: number): number {
  return ((toBearing - fromBearing + 540) % 360) - 180;
}

/**
 * 角度差を曲がり方向へ分類する。
 *
 * 分類表 (負 = 左回り / 正 = 右回り):
 *
 * - |Δ| < 25°                : `straight` (直進 — 案内しない)
 * - -55° ≤ Δ ≤ -25°          : `slight-left`
 * - +25° ≤ Δ ≤ +55°          : `slight-right`
 * - -125° ≤ Δ < -55°         : `left`
 * - +55° < Δ ≤ +125°         : `right`
 * - -160° ≤ Δ < -125°        : `sharp-left`
 * - +125° < Δ ≤ +160°        : `sharp-right`
 * - |Δ| > 160°               : `uturn`
 */
export function classifyTurnDirection(angle: number): TurnDirection | 'straight' {
  if (!Number.isFinite(angle)) return 'straight';
  // 念のため -180〜+180 に正規化しておく。
  const a = ((angle + 540) % 360) - 180;

  if (a > -TURN_STRAIGHT_MAX_DEG && a < TURN_STRAIGHT_MAX_DEG) return 'straight';
  // 左回り (マイナス)。
  if (a >= -TURN_SLIGHT_MAX_DEG && a <= -TURN_STRAIGHT_MAX_DEG) return 'slight-left';
  if (a >= -125 && a < -TURN_SLIGHT_MAX_DEG) return 'left';
  if (a >= -TURN_UTURN_MIN_DEG && a < -125) return 'sharp-left';
  if (a < -TURN_UTURN_MIN_DEG || a > TURN_UTURN_MIN_DEG) return 'uturn';
  // 右回り (プラス)。
  if (a >= TURN_STRAIGHT_MAX_DEG && a <= TURN_SLIGHT_MAX_DEG) return 'slight-right';
  if (a > TURN_SLIGHT_MAX_DEG && a <= 125) return 'right';
  return 'sharp-right'; // 125° < a ≤ 160°
}

/** 各曲がり方向の案内文言。 */
const TURN_LABELS: Record<TurnDirection, string> = {
  'slight-left': '斜め左方向です',
  'slight-right': '斜め右方向です',
  left: '左折です',
  right: '右折です',
  'sharp-left': '大きく左に曲がります',
  'sharp-right': '大きく右に曲がります',
  uturn: 'Uターンです',
};

/** 曲がり方向の案内文言を返す。 */
export function turnDirectionLabel(direction: TurnDirection): string {
  return TURN_LABELS[direction];
}

/**
 * 抽出結果のキャッシュ。
 *
 * ルートは差し替わると別オブジェクトになるので WeakMap で足りる。
 * ジオメトリはルートごとに不変なので 1 回だけ解析すればよい。
 */
const turnCache = new WeakMap<RouteOption, TurnPoint[]>();

/**
 * ルートのジオメトリから曲がり角 (ターンポイント) の列を抽出する。
 *
 * 結果はルート始点からの距離 (`distanceAlong`) の昇順。
 * 直進 (|Δ| < 25°) は除外され、15m 以内の連続カーブは合算される。
 *
 * @param route 対象のルート。
 * @param cumulative ポリラインの累積距離 (事前計算があれば渡す)。
 */
export function extractTurnPoints(route: RouteOption, cumulative?: number[]): TurnPoint[] {
  const cached = turnCache.get(route);
  if (cached) return cached;

  const coords = route.geometry.coordinates;
  if (coords.length < 3) {
    turnCache.set(route, []);
    return [];
  }

  const distances = cumulative ?? cumulativeDistances(coords);
  const total = distances[distances.length - 1];

  /** 分類を通過した (直進でない) 頂点の列。まだ合算前。 */
  const raw: TurnPoint[] = [];
  for (let i = 1; i < coords.length - 1; i += 1) {
    const at = distances[i];
    // 始点・終点は曲がり角にしない。
    if (at <= 0 || at >= total) continue;

    const vertex: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };
    const before = positionAtDistanceAlong(coords, distances, at - TURN_LOOKAROUND_M);
    const after = positionAtDistanceAlong(coords, distances, at + TURN_LOOKAROUND_M);
    if (!before || !after) continue;

    const incomingBearing = bearingBetween(before.coordinate, vertex);
    const outgoingBearing = bearingBetween(vertex, after.coordinate);
    const turnAngle = signedAngleDifference(incomingBearing, outgoingBearing);
    const direction = classifyTurnDirection(turnAngle);
    // 直進 (緩やかなカーブ) は案内しない。
    if (direction === 'straight') continue;

    raw.push({
      vertexIndex: i,
      distanceAlong: at,
      incomingBearing,
      outgoingBearing,
      turnAngle,
      direction,
    });
  }

  /**
   * 近接 (15m 以内) の連続カーブを 1 つのターンに合算する。
   *
   * 合算ターンは「先頭の頂点」を場所とし、
   * 「先頭の進入方位 → 最後の退出方位」で改めて分類する。
   * S 字カーブのように差分が打ち消し合って直進に戻る列は案内から消す。
   */
  const merged: TurnPoint[] = [];
  for (const turn of raw) {
    const prev = merged[merged.length - 1];
    if (prev && turn.distanceAlong - prev.distanceAlong <= TURN_MERGE_GAP_M) {
      const turnAngle = signedAngleDifference(prev.incomingBearing, turn.outgoingBearing);
      const direction = classifyTurnDirection(turnAngle);
      if (direction === 'straight') {
        // 打ち消し合った (S 字で元の道に戻る)。合算中のターンを消す。
        merged.pop();
        continue;
      }
      merged[merged.length - 1] = {
        ...prev,
        outgoingBearing: turn.outgoingBearing,
        turnAngle,
        direction,
      };
      continue;
    }
    merged.push(turn);
  }

  turnCache.set(route, merged);
  return merged;
}
