import type { Coordinate } from '../types';
import { haversine } from './geo';

/**
 * 「🎲 おまかせ周回コース (ループルート)」のウェイポイント生成。
 *
 * 現在地 (または指定スタート地点) の周囲に **疑似ランダムな多角形の
 * 頂点列** を作り、それを経由地としてルーティングエンジン (自転車
 * プロファイル・歩道優先) に渡すことで、別々の道を巡ってスタート地点
 * に戻る周回ルートを作る。
 *
 * - 基準半径 = 目標距離 ÷ 2π (円周と等しくなる半径)
 * - 頂点ごとに半径 ±20%・角度にゆらぎを入れて「毎回違う」周回にする
 * - 基準方角が指定されたときは最初の頂点をその方角に寄せる
 *   (「おまかせ」はランダムな回転)
 * - 返すのは **中間の経由地だけ** (始点〜終点は呼び出し側が
 *   `fetchRoute(start, start, ..., waypoints)` でつなぐ)
 */

/** 方角の指定。`auto` はランダム。 */
export type LoopBearing = 'auto' | 'north' | 'east' | 'south' | 'west';

/** 方角ごとの基準角度 (真北 = 0°・時計回り)。 */
const BEARING_DEG: Record<Exclude<LoopBearing, 'auto'>, number> = {
  north: 0,
  east: 90,
  south: 180,
  west: 270,
};

/** 周回の頂点数 (多角形の角の数)。少なすぎると直線的、多すぎると細切れ。 */
const LOOP_VERTEX_COUNT = 5;

/**
 * 緯度経度を指定距離だけ動かす (方角は真北 = 0°・時計回りの度数)。
 * 単純な平面近似 (纬度 1° ≈ 111km) で十分 — 数百 m のスケールのため。
 */
function offsetCoordinate(
  center: Coordinate,
  bearingDeg: number,
  meters: number,
): Coordinate {
  const rad = (bearingDeg * Math.PI) / 180;
  const dLat = (meters * Math.cos(rad)) / 111_320;
  const latRad = (center.latitude * Math.PI) / 180;
  const dLng = (meters * Math.sin(rad)) / (111_320 * Math.cos(latRad));
  return {
    latitude: center.latitude + dLat,
    longitude: center.longitude + dLng,
  };
}

/**
 * 周回コースの中間ウェイポイント列を生成する。
 *
 * @param center 出発地点 (現在地または指定スタート地点)。
 * @param targetKm 目標距離 (km)。円周がこれに近くなる半径を使う。
 * @param bearing 基準方角 (最初の頂点をこの方角に寄せる)。
 * @param radiusScale 前回の生成結果が目標距離から外れたときに
 *        半径を補正する倍率 (リトライ時に呼び出し側が渡す)。
 * @returns 中間ウェイポイント列 (始点を含まない。5 頂点)。
 */
export function generateLoopWaypoints(
  center: Coordinate,
  targetKm: number,
  bearing: LoopBearing = 'auto',
  radiusScale: number = 1,
): Coordinate[] {
  const targetMeters = Math.max(1_000, targetKm * 1000);
  // 円周 = 2πR を目標距離に合わせる。実際の道路は直進できないので
  // 道路係数 (約 1.15 倍に伸びる) を見込んで少し小さめにする。
  const radius = (targetMeters / (2 * Math.PI) / 1.15) * radiusScale;

  // 最初の頂点の角度 (真北 = 0°・時計回り)。
  const startDeg =
    bearing === 'auto'
      ? Math.random() * 360
      : BEARING_DEG[bearing] + (Math.random() * 30 - 15);

  const points: Coordinate[] = [];
  for (let i = 0; i < LOOP_VERTEX_COUNT; i += 1) {
    // 頂点の角度: 等間隔 ±22° のゆらぎ。
    const angleDeg =
      startDeg + (360 / LOOP_VERTEX_COUNT) * i + (Math.random() * 44 - 22);
    // 頂点の半径: 基準 ±20% のゆらぎ。
    const radiusJitter = radius * (0.8 + Math.random() * 0.4);
    points.push(offsetCoordinate(center, angleDeg, radiusJitter));
  }
  return points;
}

/**
 * 生成したウェイポイント列の直線周回長 (m) を概算する
 * (始点 → 頂点列 → 始点。ルーティング前の妥当性チェック用)。
 */
export function estimateLoopMeters(
  center: Coordinate,
  waypoints: Coordinate[],
): number {
  let total = 0;
  let previous = center;
  for (const point of waypoints) {
    total += haversine(previous, point);
    previous = point;
  }
  total += haversine(previous, center);
  return total;
}
