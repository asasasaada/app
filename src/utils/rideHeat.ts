import type { RideLog } from '../types';
import { boundsOf } from './geo';

/**
 * 走破マップ (パーソナル・ヒートマップ) のデータ生成。
 *
 * すべての走行ログの軌跡を 1 枚の地図に重ねて描くための
 * ヒートライン表現は「セル密度 → 線の濃さ」で実現する:
 *
 * 1. 全ライドの全記録点を約 40m 四方のグリッドセルに集計し、
 *    セルごとの通過回数 (密度) を数える。
 * 2. 各区間 (隣接 2 点) の重み = 両端セルの密度の平均。
 * 3. 重みが大きい (何度も通った) 区間ほど濃く・太い線で描く。
 *
 * 単一レイヤーで完結するので、ライド数が増えても描画コストは
 * ほぼ一定 (GPS の揺れにもセル単位で耐える)。
 */

/** 密度集計のセル幅 (度)。0.0004° ≈ 緯度 44m。 */
const CELL_DEGREES = 0.0004;

/** 重みごとの線色 (不透明度を段階的に上げる)。 */
export function heatColor(weight: number): string {
  if (weight >= 6) return 'rgba(10, 132, 255, 0.92)';
  if (weight >= 4) return 'rgba(10, 132, 255, 0.78)';
  if (weight >= 3) return 'rgba(10, 132, 255, 0.62)';
  if (weight >= 2) return 'rgba(10, 132, 255, 0.46)';
  return 'rgba(10, 132, 255, 0.32)';
}

/** 重みごとの線幅 (px)。 */
export function heatWidth(weight: number): number {
  if (weight >= 6) return 7;
  if (weight >= 4) return 5.5;
  if (weight >= 3) return 4.5;
  if (weight >= 2) return 3.5;
  return 2.5;
}

/** ヒートライン用に組み立てた GeoJSON と全体範囲。 */
export interface RideHeatData {
  /** 重み付き区間 (LineString) の FeatureCollection。 */
  collection: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  /** 全座標を囲む矩形 [west, south, east, north]。点が足りないときは null。 */
  bounds: [number, number, number, number] | null;
  /** 区間重みの最大値 (凡例表示の参考)。 */
  maxWeight: number;
}

/**
 * 全ライドの軌跡からヒートライン用 GeoJSON を組み立てる。
 *
 * 区間はライドごと (時系列順) に隣接点同士をつなぎ、
 * 重みはセル密度から求める (同じ道を多く通るほど濃くなる)。
 */
export function buildRideHeatData(rides: RideLog[]): RideHeatData {
  // Pass 1: セルごとの通過回数を数える。
  const density = new Map<string, number>();
  const cellOf = (lat: number, lon: number): string =>
    `${Math.round(lat / CELL_DEGREES)}:${Math.round(lon / CELL_DEGREES)}`;

  for (const ride of rides) {
    for (const point of ride.track) {
      const key = cellOf(point.latitude, point.longitude);
      density.set(key, (density.get(key) ?? 0) + 1);
    }
  }

  // Pass 2: 区間ごとに重み付き LineString を作る。
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const allCoords: [number, number][] = [];
  let maxWeight = 0;

  for (const ride of rides) {
    for (let i = 1; i < ride.track.length; i += 1) {
      const a = ride.track[i - 1];
      const b = ride.track[i];
      const weightA = density.get(cellOf(a.latitude, a.longitude)) ?? 1;
      const weightB = density.get(cellOf(b.latitude, b.longitude)) ?? 1;
      const weight = (weightA + weightB) / 2;
      maxWeight = Math.max(maxWeight, weight);

      features.push({
        type: 'Feature',
        properties: {
          color: heatColor(weight),
          width: heatWidth(weight),
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [a.longitude, a.latitude],
            [b.longitude, b.latitude],
          ],
        },
      });
      allCoords.push([a.longitude, a.latitude], [b.longitude, b.latitude]);
    }
  }

  return {
    collection: { type: 'FeatureCollection', features },
    bounds: allCoords.length >= 2 ? boundsOf(allCoords) : null,
    maxWeight,
  };
}
