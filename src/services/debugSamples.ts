/**
 * **Web 限定**デバッグ用のサンプルデータ生成。
 *
 * インドアマップ廃止 (v2.1.1) に伴い、テナントプレビュー系の
 * 生成関数は削除した。残すのは Web テストパネルの
 * 「③ 軌跡逆再生サンプル」で使う高知のサンプルコースのみ。
 */

import type { Coordinate } from '../types';
import type { GpxCourse } from '../utils/gpxParser';

/** 高知駅 (出発点)。 */
const KOCHI_STATION: Coordinate = { latitude: 33.56115, longitude: 133.54618 };

/** 鏡川左岸 (到達点)。 */
const KAGAMI_RIVER: Coordinate = { latitude: 33.58312, longitude: 133.52886 };

/** 高知駅 → 鏡川のサンプル軌跡を生成する。 */
export function buildKochiSampleCourse(): GpxCourse {
  const points: Coordinate[] = [];
  const steps = 48;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    // まっすぐ直線だと案内にならないため、街路に沿った緩い蛇行を加える。
    const wiggle = Math.sin(t * Math.PI * 6) * 0.0012;
    points.push({
      latitude: KOCHI_STATION.latitude + (KAGAMI_RIVER.latitude - KOCHI_STATION.latitude) * t + wiggle,
      longitude: KOCHI_STATION.longitude + (KAGAMI_RIVER.longitude - KOCHI_STATION.longitude) * t,
    });
  }

  // 標高は海抜 3m → 14m のゆるやかな上り。
  const elevations = points.map((_, i) => {
    const t = i / (points.length - 1);
    return Math.round((3 + 11 * t) * 10) / 10;
  });

  // 総距離 (m) — haversine で区間加算。
  const radius = 6371008.8;
  const rad = (deg: number): number => (deg * Math.PI) / 180;
  let totalDistanceMeters = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const dLat = rad(b.latitude - a.latitude);
    const dLon = rad(b.longitude - a.longitude);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
    totalDistanceMeters += 2 * radius * Math.asin(Math.sqrt(h));
  }

  // 獲得標高 (m) — 1.5m 未満の微細な上下動は無視。
  let elevationGainMeters = 0;
  let lastElevation = elevations[0];
  for (const elevation of elevations) {
    if (elevation - lastElevation >= 1.5) {
      elevationGainMeters += elevation - lastElevation;
      lastElevation = elevation;
    } else if (lastElevation - elevation >= 1.5) {
      lastElevation = elevation;
    }
  }

  // 所要時間 (秒) — 基準 10km/h + 獲得標高 10m あたり 22 秒。
  const estimatedDurationS =
    totalDistanceMeters / ((10 * 1000) / 3600) + (elevationGainMeters / 10) * 22;

  return {
    name: '高知駅 → 鏡川 (サンプル)',
    points,
    elevations,
    totalDistanceMeters,
    elevationGainMeters,
    estimatedDurationS,
  };
}
