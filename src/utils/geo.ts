import type { Coordinate, SearchResult } from '../types';

const EARTH_RADIUS_M = 6371008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** 2 点間の大円距離 (m)。 */
export function haversine(a: Coordinate, b: Coordinate): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 2 点間の方位角 (degrees, 0 = 北)。 */
export function bearingBetween(a: Coordinate, b: Coordinate): number {
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const dLon = toRad(b.longitude - a.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** 線分上の点から点 p までの最短垂線距離 (m)。 */
function distanceToSegmentM(
  p: Coordinate,
  a: Coordinate,
  b: Coordinate,
): { distance: number; ratio: number } {
  const R = EARTH_RADIUS_M;
  // 経度方向の距離を緯度 1 度あたりに正規化する。
  const latRad = toRad((a.latitude + b.latitude) / 2);
  const ax = toRad(a.longitude) * Math.cos(latRad);
  const ay = toRad(a.latitude);
  const bx = toRad(b.longitude) * Math.cos(latRad);
  const by = toRad(b.latitude);
  const px = toRad(p.longitude) * Math.cos(latRad);
  const py = toRad(p.latitude);

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  let ratio = 0;
  if (lenSq > 0) {
    ratio = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    ratio = Math.max(0, Math.min(1, ratio));
  }

  const closestX = ax + ratio * dx;
  const closestY = ay + ratio * dy;
  const distance = R * Math.hypot(px - closestX, py - closestY);
  return { distance, ratio };
}

/** ポリラインの累積距離配列 (m) を返す。戻り値の先頭は 0。 */
export function cumulativeDistances(coords: [number, number][]): number[] {
  const out: number[] = new Array(coords.length);
  out[0] = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const prev: Coordinate = { longitude: coords[i - 1][0], latitude: coords[i - 1][1] };
    const curr: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };
    out[i] = out[i - 1] + haversine(prev, curr);
  }
  return out;
}

interface PolylineProjection {
  /** ルート始点からの距離 (m)。 */
  distanceAlong: number;
  /** ポリラインからの最短距離 (m)。 */
  distanceToLine: number;
  /** 最も近いポリラインの index。 */
  index: number;
  /** 最も近い点のある線分内での位置 (0〜1)。 */
  ratio: number;
  /** ポリライン上で最も近かった点そのもの。 */
  coordinate: Coordinate;
}

/**
 * ポリライン上で点 p に最も近い位置を投影する。
 *
 * `fromIndex` 以降の線分だけを探す。ナビ中は「すでに通過した区間」を
 * 渡すことで、後方の似た形状の道路へ誤って吸着するのを防ぐ
 * (単調増加ロックの一部。通過済み区間より後ろへは戻らない)。
 */
export function projectOntoPolylineFrom(
  coords: [number, number][],
  cumulative: number[],
  p: Coordinate,
  fromIndex = 0,
): PolylineProjection {
  if (coords.length === 0) {
    return {
      distanceAlong: 0,
      distanceToLine: Infinity,
      index: 0,
      ratio: 0,
      coordinate: { longitude: p.longitude, latitude: p.latitude },
    };
  }
  if (coords.length === 1) {
    const only: Coordinate = { longitude: coords[0][0], latitude: coords[0][1] };
    return {
      distanceAlong: 0,
      distanceToLine: haversine(only, p),
      index: 0,
      ratio: 0,
      coordinate: only,
    };
  }

  // fromIndex が範囲外のときは最後の線分に丸める (常に何かを返す)。
  const startIndex = Math.max(0, Math.min(fromIndex, coords.length - 2));

  let bestIndex = startIndex;
  let bestDistance = Infinity;
  let bestRatio = 0;

  for (let i = startIndex; i < coords.length - 1; i += 1) {
    const a: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };
    const b: Coordinate = { longitude: coords[i + 1][0], latitude: coords[i + 1][1] };
    const { distance, ratio } = distanceToSegmentM(p, a, b);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
      bestRatio = ratio;
    }
  }

  const segmentLength = cumulative[bestIndex + 1] - cumulative[bestIndex];
  const a: Coordinate = { longitude: coords[bestIndex][0], latitude: coords[bestIndex][1] };
  const b: Coordinate = {
    longitude: coords[bestIndex + 1][0],
    latitude: coords[bestIndex + 1][1],
  };

  return {
    distanceAlong: cumulative[bestIndex] + segmentLength * bestRatio,
    distanceToLine: bestDistance,
    index: bestIndex,
    ratio: bestRatio,
    coordinate: {
      longitude: a.longitude + (b.longitude - a.longitude) * bestRatio,
      latitude: a.latitude + (b.latitude - a.latitude) * bestRatio,
    },
  };
}

/**
 * ポリライン全体から点 p に最も近い位置を投影する (後方も含めて探す)。
 *
 * 単調増加ロックが不要な場所 (初期投影・全走査) で使う。
 * ナビ中の通過済み区間をまたがない探索は `projectOntoPolylineFrom` を使う。
 */
export function projectOntoPolyline(
  coords: [number, number][],
  cumulative: number[],
  p: Coordinate,
): PolylineProjection {
  return projectOntoPolylineFrom(coords, cumulative, p, 0);
}

/**
 * 経路表示に使える有効な座標だけを抽出する。
 *
 * ルート API の応答にはまれに無効座標 ([0, 0] の Null Island や、
 * 欠損値から来る NaN / Infinity) が混ざることがある。これらを含めた
 * bounding box は「地球全体」になり、fitBounds が異常ズームアウト
 * する原因になるため、ここで確実に除去する。
 */
export function validMapCoordinates(coords: [number, number][]): [number, number][] {
  const result: [number, number][] = [];
  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    // 緯度は ±85° (Web メルカトリの範囲)、経度は ±180°。
    if (Math.abs(lat) > 85 || Math.abs(lng) > 180) continue;
    // Null Island ([0, 0]) は「座標が取れなかった」意味なので除外。
    if (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01) continue;
    result.push([lng, lat]);
  }
  return result;
}

/** 座標列の bounding box を [west, south, east, north] で返す。 */
export function boundsOf(coords: [number, number][]): [number, number, number, number] {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;

  // 無効座標を混ぜると bbox 全体が NaN (→ 異常ズームアウト) になるため、
  // 有効な座標だけから計算する。
  for (const [lng, lat] of validMapCoordinates(coords)) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }

  if (!Number.isFinite(west)) {
    return [DEFAULT_FALLBACK_BOUNDS[0], DEFAULT_FALLBACK_BOUNDS[1], DEFAULT_FALLBACK_BOUNDS[2], DEFAULT_FALLBACK_BOUNDS[3]];
  }
  return [west, south, east, north];
}

const DEFAULT_FALLBACK_BOUNDS: [number, number, number, number] = [139.7, 35.6, 139.8, 35.75];

/**
 * ポリライン上の指定した割合 (0〜1) の位置の座標を返す。
 *
 * 距離ベースで求めるので、点の密度に左右されず安定した位置になる。
 * 地図の上に置く所要時間バッジの位置に使う。
 */
export function coordinateAtRatio(
  coords: [number, number][],
  ratio: number,
): Coordinate | null {
  if (coords.length === 0) return null;

  if (coords.length === 1) {
    return { longitude: coords[0][0], latitude: coords[0][1] };
  }

  const clamped = Math.max(0, Math.min(1, ratio));
  const cumulative = cumulativeDistances(coords);
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) {
    return { longitude: coords[0][0], latitude: coords[0][1] };
  }

  const target = total * clamped;
  for (let i = 1; i < cumulative.length; i += 1) {
    if (cumulative[i] < target) continue;

    const span = cumulative[i] - cumulative[i - 1];
    const local = span > 0 ? (target - cumulative[i - 1]) / span : 0;
    return {
      longitude: coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * local,
      latitude: coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * local,
    };
  }

  const last = coords[coords.length - 1];
  return { longitude: last[0], latitude: last[1] };
}

/**
 * ポリライン上の指定距離 (m) の位置と、そこでの進行方向 (方位角) を返す。
 *
 * デモ走行で疑似現在地をポリラインに沿って動かすときに使う。
 * 距離が範囲外なら、始点・終点のいちばん近い位置を返す。
 */
export function positionAtDistanceAlong(
  coords: [number, number][],
  cumulative: number[],
  distanceMeters: number,
): { coordinate: Coordinate; bearing: number } | null {
  if (coords.length === 0) return null;

  if (coords.length === 1) {
    return {
      coordinate: { longitude: coords[0][0], latitude: coords[0][1] },
      bearing: 0,
    };
  }

  const total = cumulative[cumulative.length - 1];
  const target = Math.max(0, Math.min(total, distanceMeters));

  for (let i = 1; i < cumulative.length; i += 1) {
    if (cumulative[i] < target) continue;

    const span = cumulative[i] - cumulative[i - 1];
    const local = span > 0 ? (target - cumulative[i - 1]) / span : 0;
    const a: Coordinate = { longitude: coords[i - 1][0], latitude: coords[i - 1][1] };
    const b: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };

    return {
      coordinate: {
        longitude: a.longitude + (b.longitude - a.longitude) * local,
        latitude: a.latitude + (b.latitude - a.latitude) * local,
      },
      bearing: bearingBetween(a, b),
    };
  }

  // 終点より先を指された場合は終点を返す。
  const last = coords[coords.length - 1];
  const prev = coords[coords.length - 2];
  return {
    coordinate: { longitude: last[0], latitude: last[1] },
    bearing: bearingBetween(
      { longitude: prev[0], latitude: prev[1] },
      { longitude: last[0], latitude: last[1] },
    ),
  };
}

/**
 * 検索結果を指定地点からの直線距離の近い順に並べ替える。
 *
 * 各結果には現在地からの距離 (m) を `distance` として持たせる。
 * center が無い場合は並べ替えず、そのまま返す。
 */
export function sortByDistance(
  results: SearchResult[],
  center: Coordinate | null,
): SearchResult[] {
  if (!center) return results;

  return results
    .map((result) => ({
      ...result,
      distance: haversine(center, {
        latitude: result.latitude,
        longitude: result.longitude,
      }),
    }))
    .sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
}
