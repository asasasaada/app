/**
 * 高低差プロファイル (src/utils/elevation.ts) の動作確認。
 *
 * 実行: `npm run check:elevation` (package.json の scripts を参照)。
 * 東京駅付近を原点に、10m 間隔で東西に伸びるテストルートを作る。
 */

import {
  CLIMB_WARNING_AHEAD_MAX_M,
  STEEP_CLIMB_MIN_GRADE_PERCENT,
  hasRouteElevations,
  nextSteepClimbAhead,
  routeElevationProfile,
} from '../src/utils/elevation';
import type { RouteOption } from '../src/types';

/** テスト座標の原点 (東京駅)。 */
const ORIGIN = { latitude: 35.681236, longitude: 139.767125 };

/** 1 度の緯度が持つ距離 (m)。地球半径 6371008.8km ベース。 */
const LAT_PER_M = 180 / (Math.PI * 6371008.8);

/** 1 度の経度が持つ距離 (m)。原点の緯度での値。 */
const LNG_PER_M = LAT_PER_M / Math.cos((ORIGIN.latitude * Math.PI) / 180);

/** 検証カウンタ。 */
let passed = 0;

/** 検証ヘルパー。 */
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = actual === expected;
  if (!ok) {
    console.error(
      `✗ ${label}: expected ${String(expected)}, got ${String(actual)}`,
    );
    process.exitCode = 1;
  } else {
    passed += 1;
  }
}

/** 数値の近さを検証する。 */
function checkClose(label: string, actual: number, expected: number, tolerance: number): void {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) {
    console.error(
      `✗ ${label}: expected ${String(expected)} (±${String(tolerance)}), got ${String(actual)}`,
    );
    process.exitCode = 1;
  } else {
    passed += 1;
  }
}

/** 東向きに `spacingM` 間隔で `count` 点のルートを作る。 */
function makeRoute(elevations: (number | null)[]): RouteOption {
  const coords = elevations.map((_, index) => {
    const meters = index * 10;
    return [ORIGIN.longitude + meters * LNG_PER_M, ORIGIN.latitude] as [number, number];
  });
  const valid = elevations.every((value) => value != null);
  return {
    distance: 0,
    duration: 0,
    geometry: { type: 'LineString', coordinates: coords },
    steps: [],
    elevations: valid ? (elevations as number[]) : undefined,
  };
}

/**
 * 「10m 間隔で distanceAt まで平ら → そこから lengthM のあいだ
 * gradePercent の上り → 以後平ら」の標高列を作る。
 */
function rampElevations(
  count: number,
  distanceAt: number,
  lengthM: number,
  gradePercent: number,
): number[] {
  return Array.from({ length: count }, (_, index) => {
    const along = index * 10;
    if (along <= distanceAt) return 10;
    if (along <= distanceAt + lengthM) {
      return 10 + ((along - distanceAt) * gradePercent) / 100;
    }
    return 10 + (lengthM * gradePercent) / 100;
  });
}

/* --- 1. 標高データがないときは null --- */
{
  const route = makeRoute(new Array(50).fill(null));
  check('標高なし → hasRouteElevations false', hasRouteElevations(route), false);
  check('標高なし → プロファイル null', routeElevationProfile(route), null);
}

/* --- 2. 緩やかな平坦ルート: 坂なし・獲得標高ほぼ 0 --- */
{
  const elevations = Array.from({ length: 100 }, (_, index) => 10 + 0.05 * Math.sin(index));
  const route = makeRoute(elevations);
  const profile = routeElevationProfile(route);
  if (!profile) throw new Error('平坦ルートでプロファイルが null');
  checkClose('平坦: 獲得標高 0', profile.totalGainMeters, 0, 1.5);
  check('平坦: 激坂なし', profile.climbs.length, 0);
}

/* --- 3. 一様な 10% の坂: 獲得標高・最大斜度 --- */
{
  // 500m から 400m かけて 10% (40m 上がる)。
  const elevations = rampElevations(150, 500, 400, 10);
  const route = makeRoute(elevations);
  const profile = routeElevationProfile(route);
  if (!profile) throw new Error('10% 坂ルートでプロファイルが null');
  checkClose('10% 坂: 獲得標高 40m', profile.totalGainMeters, 40, 3);
  checkClose('10% 坂: 最大斜度 10%', profile.maxGradePercent, 10, 1.2);
  check('10% 坂: 激坂を 1 区間検出', profile.climbs.length, 1);
  const climb = profile.climbs[0];
  if (!climb) throw new Error('激坂が取れていない');
  checkClose('10% 坂: 開始距離 500m', climb.startDistance, 500, 40);
  checkClose('10% 坂: 終了距離 900m', climb.endDistance, 900, 40);
  checkClose('10% 坂: 平均斜度 10%', climb.averageGradePercent, 10, 1.2);
  checkClose('10% 坂: 獲得標高 40m', climb.gainMeters, 40, 3);
}

/* --- 4. 警告ウィンドウ: 前方 150〜300m (検出した坂の始点基準) --- */
{
  // 1000m 地点から 200m・6% の坂。
  const elevations = rampElevations(200, 1000, 200, STEEP_CLIMB_MIN_GRADE_PERCENT);
  const route = makeRoute(elevations);
  const profile = routeElevationProfile(route);
  if (!profile) throw new Error('6% 坂ルートでプロファイルが null');
  check('6% 坂: 検出される', profile.climbs.length, 1);

  const climb = profile.climbs[0];
  if (!climb) throw new Error('激坂が取れていない');
  checkClose(
    '6% 坂: 平均斜度 6%',
    climb.averageGradePercent,
    STEEP_CLIMB_MIN_GRADE_PERCENT,
    1.2,
  );

  // 坂の始まりのちょうど 300m 手前 (ウィンドウの上限・境界含む)。
  const at300 = nextSteepClimbAhead(profile, climb.startDistance - CLIMB_WARNING_AHEAD_MAX_M);
  check('前方ちょうど 300m → 警告あり', at300 != null, true);

  // 200m 手前。
  const at200 = nextSteepClimbAhead(profile, climb.startDistance - 200);
  check('前方 200m → 警告あり', at200 != null, true);

  // 400m 手前 (遠すぎる)。
  const at400 = nextSteepClimbAhead(profile, climb.startDistance - 400);
  check('前方 400m → 警告なし', at400, null);

  // 100m 手前 (近すぎる)。
  const at100 = nextSteepClimbAhead(profile, climb.startDistance - 100);
  check('前方 100m → 警告なし', at100, null);

  // 坂の中にいるときも警告対象外 (前方に別の坂がない)。
  const onClimb = nextSteepClimbAhead(profile, climb.startDistance + 50);
  check('坂の最中 → 警告なし', onClimb, null);
}

/* --- 5. 4% の緩い坂は激坂として検出されない --- */
{
  const elevations = rampElevations(120, 400, 300, 4);
  const route = makeRoute(elevations);
  const profile = routeElevationProfile(route);
  if (!profile) throw new Error('4% 坂ルートでプロファイルが null');
  checkClose('4% 坂: 最大斜度は約 4%', profile.maxGradePercent, 4, 1.2);
  check('4% 坂: 激坂リストは空', profile.climbs.length, 0);
}

/* --- 6. プロファイルのキャッシュ (同一参照なら同じ結果) --- */
{
  const elevations = rampElevations(80, 300, 200, 8);
  const route = makeRoute(elevations);
  const first = routeElevationProfile(route);
  const second = routeElevationProfile(route);
  check('キャッシュ: 同一オブジェクトを返す', first === second, true);
}

/* --- 7. 頂点数と標高数が一致しない場合は無効 --- */
{
  const route = makeRoute(rampElevations(50, 200, 100, 7));
  route.elevations = new Array(route.elevations!.length - 1).fill(10);
  check('長さ不一致 → hasRouteElevations false', hasRouteElevations(route), false);
  check('長さ不一致 → プロファイル null', routeElevationProfile(route), null);
}

/* --- 8. 短い急な凹み (50m 未満) は激坂にしない --- */
{
  // 300m 地点から 40m かけて 12% で上がり、すぐ下がる。
  const base = new Array(80).fill(10) as number[];
  for (let i = 30; i < 34; i += 1) base[i] = 10 + (i - 30 + 1) * 1.2;
  for (let i = 34; i < 38; i += 1) base[i] = 10 + (37 - i + 1) * 1.2;
  const route = makeRoute(base);
  const profile = routeElevationProfile(route);
  if (!profile) throw new Error('短い凹みルートでプロファイルが null');
  check('短い凹み: 激坂リストは空', profile.climbs.length, 0);
}

console.log(`check-elevation: ${passed} assertions passed`);
