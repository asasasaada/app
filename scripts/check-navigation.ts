/**
 * ナビ案内エンジン (ジオメトリ基準) の単体確認。
 *
 *   npx tsc --ignoreConfig --outDir /tmp/navcheck src/utils/navigation.ts ...
 *   node /tmp/navcheck/scripts/check-navigation.js
 *
 * 確認する内容:
 *
 * - 曲がり角の抽出はルートの座標列 (ジオメトリ) だけから行う
 *   - 各頂点の「手前 20m の進入方位」と「通過後 20m の退出方位」の
 *     符号付き差分 (-180〜+180、右がプラス) で分類する
 *   - 分類の境界値 (25 / 55 / 125 / 160 度) は仕様どおり
 *   - |Δ| < 25° は直進として除外される (緩やかなカーブで誤案内しない)
 *   - 15m 以内の連続カーブは 1 ターンに合算される
 *     (S 字カーブのように打ち消し合うと案内から消える)
 * - スナップ (投影) は通過済みの線分より後方に戻らない
 *   (単調増加ロック)
 * - 次の曲がり角までの残り距離は **ルートに沿った累積距離** で算出される
 *   (現在地がルートから横にずれていても直線距離にならない)
 * - 曲がり角の通過で次の案内へ送る (沿面距離ベース)
 * - 音声の 2 段階案内は「およそ100メートル先 (100〜120m)」と
 *   「まもなく (20〜30m)」の距離帯で 1 回ずつ鳴る
 * - 逸脱のしきい値 (35m × 3 秒継続) と音声帯の定数が仕様どおり
 */
import {
  computeNavProgress,
} from '../src/utils/navigation';
import {
  classifyTurnDirection,
  extractTurnPoints,
  signedAngleDifference,
  turnDirectionLabel,
} from '../src/utils/turnPoints';
import { cumulativeDistances, haversine, positionAtDistanceAlong } from '../src/utils/geo';
import { isWaypointArrived } from '../src/utils/navigation';
import {
  directionAndThenVoiceKey,
  directionPrepareVoiceKey,
  directionVoiceKey,
  shouldPlayFarVoice,
  shouldPlayNearVoice,
} from '../src/services/voiceGuide';
import {
  ARRIVAL_RADIUS_M,
  OFF_ROUTE_SUSTAIN_MS,
  OFF_ROUTE_THRESHOLD_M,
  TURN_LOOKAROUND_M,
  TURN_MERGE_GAP_M,
  TURN_PASS_TOLERANCE_M,
  TURN_STRAIGHT_MAX_DEG,
  TURN_SLIGHT_MAX_DEG,
  TURN_UTURN_MIN_DEG,
  VOICE_FAR_MAX_M,
  VOICE_FAR_MIN_M,
  VOICE_NEAR_MAX_M,
  VOICE_NEAR_MIN_M,
} from '../src/config';
import type { Coordinate, RouteOption, RouteStep, TurnDirection } from '../src/types';

let failures = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    console.log(`  OK   ${label}`);
  } else {
    failures += 1;
    console.log(`  NG   ${label}`, detail === undefined ? '' : detail);
  }
}

/** 近似一致 (メートル・角度の誤差吸収用)。 */
function near(a: number, b: number, tolerance = 1.5): boolean {
  return Math.abs(a - b) <= tolerance;
}

/**
 * メートル座標 → 経緯度。
 *
 * 北向きを Y (緯度)、東向きを X (経度) とする簡易変換。
 * ルートは実在の緯度 (東京・35.68 度) 付近に置く。赤道付近に置くと
 * 経度のスケールが変わって方位が歪む (1 度あたりの経度距離は
 * 緯度の余弦に比例するため)。
 * 1m あたりの緯度は geo.ts の地球半径 (6371008.8m) から、
 * 経度はその緯度での余弦で補正する。
 */
const ORIGIN = { longitude: 139.767125, latitude: 35.681236 };
const EARTH_RADIUS_M = 6371008.8;
const LAT_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);
const LNG_PER_M = LAT_PER_M / Math.cos((ORIGIN.latitude * Math.PI) / 180);

function metersToLngLat(xMetersEast: number, yMetersNorth: number): [number, number] {
  return [ORIGIN.longitude + xMetersEast * LNG_PER_M, ORIGIN.latitude + yMetersNorth * LAT_PER_M];
}

/** ステップ列を作る (案内の基準ではなく残り時間の按分にだけ使う)。 */
function buildSteps(coords: [number, number][], labels: string[]): RouteStep[] {
  const cumulative = cumulativeDistances(coords);
  const steps: RouteStep[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };
    const b: Coordinate = { longitude: coords[i + 1][0], latitude: coords[i + 1][1] };
    const distance = haversine(a, b);
    steps.push({
      instruction: labels[Math.min(i, labels.length - 1)] ?? '',
      maneuverType: i === 0 ? 'depart' : 'turn',
      maneuverModifier: 'left',
      roadName: `道路${i}`,
      distance,
      duration: distance / 5, // 5 m/s
      location: a,
      startDistance: cumulative[i],
      endDistance: cumulative[i + 1],
    });
  }
  const last = coords[coords.length - 1];
  steps.push({
    instruction: '目的地に到着',
    maneuverType: 'arrive',
    distance: 0,
    duration: 0,
    location: { longitude: last[0], latitude: last[1] },
    startDistance: cumulative[cumulative.length - 1],
    endDistance: cumulative[cumulative.length - 1],
  });
  return steps;
}

function buildRoute(coords: [number, number][], labels: string[] = []): RouteOption {
  const cumulative = cumulativeDistances(coords);
  const total = cumulative[cumulative.length - 1];
  return {
    distance: total,
    duration: total / 5,
    geometry: { type: 'LineString', coordinates: coords },
    steps: buildSteps(coords, labels),
  };
}

/** ルート上の指定距離の座標 (テスト用の疑似現在地)。 */
function pointAt(route: RouteOption, along: number): Coordinate {
  return positionAtDistanceAlong(
    route.geometry.coordinates,
    cumulativeDistances(route.geometry.coordinates),
    along,
  )!.coordinate;
}

const destinationOf = (route: RouteOption): Coordinate =>
  route.steps[route.steps.length - 1].location;

/* ==================================================================
 * 1. 符号付き角度差と分類表
 * ================================================================== */

console.log('signedAngleDifference / classifyTurnDirection');

check('北 → 東 は +90 (右回りがプラス)', signedAngleDifference(0, 90) === 90);
check('東 → 北 は -90 (左回りがマイナス)', signedAngleDifference(90, 0) === -90);
check('350° → 10° は +20 (0°をまたぐ)', signedAngleDifference(350, 10) === 20);
check('10° → 350° は -20 (0°をまたぐ)', signedAngleDifference(10, 350) === -20);

check('|Δ| < 25° は直進 (0°)', classifyTurnDirection(0) === 'straight');
check('|Δ| < 25° は直進 (24.9°)', classifyTurnDirection(24.9) === 'straight');
check('|Δ| < 25° は直進 (-24.9°)', classifyTurnDirection(-24.9) === 'straight');
check('+25° は斜め右', classifyTurnDirection(25) === 'slight-right');
check('+55° は斜め右', classifyTurnDirection(55) === 'slight-right');
check('+55.1° は右折', classifyTurnDirection(55.1) === 'right');
check('+90° は右折', classifyTurnDirection(90) === 'right');
check('+125° は右折', classifyTurnDirection(125) === 'right');
check('+125.1° は大きく右', classifyTurnDirection(125.1) === 'sharp-right');
check('+160° は大きく右', classifyTurnDirection(160) === 'sharp-right');
check('+160.1° は U ターン', classifyTurnDirection(160.1) === 'uturn');
check('-25° は斜め左', classifyTurnDirection(-25) === 'slight-left');
check('-55° は斜め左', classifyTurnDirection(-55) === 'slight-left');
check('-55.1° は左折', classifyTurnDirection(-55.1) === 'left');
check('-90° は左折', classifyTurnDirection(-90) === 'left');
check('-125° は左折', classifyTurnDirection(-125) === 'left');
check('-125.1° は大きく左', classifyTurnDirection(-125.1) === 'sharp-left');
check('-160° は大きく左', classifyTurnDirection(-160) === 'sharp-left');
check('-160.1° は U ターン', classifyTurnDirection(-160.1) === 'uturn');
check('±180° は U ターン', classifyTurnDirection(180) === 'uturn' && classifyTurnDirection(-180) === 'uturn');

check('案内文言 (右折)', turnDirectionLabel('right') === '右折です');
check('案内文言 (大きく左)', turnDirectionLabel('sharp-left') === '大きく左に曲がります');
check('案内文言 (U ターン)', turnDirectionLabel('uturn') === 'Uターンです');
check('案内文言 (斜め右)', turnDirectionLabel('slight-right') === '斜め右方向です');

/* ==================================================================
 * 2. 曲がり角の抽出 (ジオメトリのみ・OSRM の steps に依存しない)
 * ================================================================== */

console.log('extractTurnPoints');

// 直線ルート (100m × 6 区間) には曲がり角が無い。
const straightRoute = buildRoute(
  [0, 100, 200, 300, 400, 500, 600].map((y) => metersToLngLat(0, y)),
);
check('直線ルートには曲がり角が無い', extractTurnPoints(straightRoute).length === 0);

// L 字ルート (北へ 100m → 東へ 100m): 頂点 1 で +90° の右折。
const lRouteCoords: [number, number][] = [
  metersToLngLat(0, 0),
  metersToLngLat(0, 100),
  metersToLngLat(100, 100),
];
const lRoute = buildRoute(lRouteCoords, ['出発', '曲がり角', '到着']);
const lTurns = extractTurnPoints(lRoute);
check('L 字ルートの曲がり角は 1 つ', lTurns.length === 1, lTurns.length);
check('L 字ルートは右折に分類される', lTurns[0]?.direction === 'right', lTurns[0]);
check('曲がり角の角度差は約 +90°', near(lTurns[0]?.turnAngle ?? 0, 90, 2), lTurns[0]?.turnAngle);
check('曲がり角の位置は約 100m', near(lTurns[0]?.distanceAlong ?? 0, 100, 1), lTurns[0]?.distanceAlong);
check('曲がり角の頂点 index は 1', lTurns[0]?.vertexIndex === 1);
check('進入方位は北 (約 0°)', near(lTurns[0]?.incomingBearing ?? -1, 0, 2), lTurns[0]?.incomingBearing);
check('退出方位は東 (約 90°)', near(lTurns[0]?.outgoingBearing ?? -1, 90, 2), lTurns[0]?.outgoingBearing);

// 左折。
const leftTurns = extractTurnPoints(
  buildRoute([
    metersToLngLat(0, 0),
    metersToLngLat(0, 100),
    metersToLngLat(-100, 100),
  ]),
);
check('左 L 字は左折に分類される', leftTurns.length === 1 && leftTurns[0].direction === 'left');
check('左折の角度差は約 -90°', near(leftTurns[0]?.turnAngle ?? 0, -90, 2));

/** 方位 bearing へ angle メートル進む座標。 */
function leg(x: number, y: number, bearingDeg: number, lengthM: number): [number, number] {
  const rad = (bearingDeg * Math.PI) / 180;
  return metersToLngLat(
    x + lengthM * Math.sin(rad),
    y + lengthM * Math.cos(rad),
  );
}

// 分類の中間の角度。
const slightRoute = buildRoute([metersToLngLat(0, 0), metersToLngLat(0, 100), leg(0, 100, 35, 100)]);
const slightTurns = extractTurnPoints(slightRoute);
check('35° の曲がりは斜め右', slightTurns.length === 1 && slightTurns[0].direction === 'slight-right', slightTurns[0]);

const sharpRoute = buildRoute([metersToLngLat(0, 0), metersToLngLat(0, 100), leg(0, 100, 130, 100)]);
const sharpTurns = extractTurnPoints(sharpRoute);
check('130° の曲がりは大きく右', sharpTurns.length === 1 && sharpTurns[0].direction === 'sharp-right', sharpTurns[0]);

const uturnRoute = buildRoute([metersToLngLat(0, 0), metersToLngLat(0, 100), leg(0, 100, 170, 100)]);
const uturnTurns = extractTurnPoints(uturnRoute);
check('170° の曲がりは U ターン', uturnTurns.length === 1 && uturnTurns[0].direction === 'uturn', uturnTurns[0]);

// 緩やかなカーブ (20°) は案内しない。
const gentleRoute = buildRoute([metersToLngLat(0, 0), metersToLngLat(0, 100), leg(0, 100, 20, 100)]);
check('20° の緩やかなカーブは案内しない', extractTurnPoints(gentleRoute).length === 0);

// 10m の小さなジョグ (北 → 東 10m → 北) も案内しない。
const jogRoute = buildRoute([
  metersToLngLat(0, 0),
  metersToLngLat(0, 100),
  metersToLngLat(10, 100),
  metersToLngLat(10, 190),
]);
check('10m の小さなジョグは案内しない', extractTurnPoints(jogRoute).length === 0);

// 15m 以内の連続カーブは 1 ターンに合算される。
// 北 100m → 方位 60° へ 10m → 方位 120° へ 100m。
const mergeRoute = buildRoute([
  metersToLngLat(0, 0),
  metersToLngLat(0, 100),
  leg(0, 100, 60, 10),
  leg(0 + 10 * Math.sin((60 * Math.PI) / 180), 100 + 10 * Math.cos((60 * Math.PI) / 180), 120, 100),
]);
const mergeTurns = extractTurnPoints(mergeRoute);
check('15m 以内の連続カーブは 1 つに合算される', mergeTurns.length === 1, mergeTurns.length);
check(
  '合算ターンは進入方位と最終退出方位の差で再分類される (+120° → 右折)',
  mergeTurns[0]?.direction === 'right' && near(mergeTurns[0]?.turnAngle ?? 0, 120, 2),
  mergeTurns[0],
);
check('合算ターンの位置は先頭の頂点 (約 100m)', near(mergeTurns[0]?.distanceAlong ?? 0, 100, 1));

// S 字カーブ (15m 以内で左右が打ち消し合う) は案内から消える。
const sRouteCoords: [number, number][] = [
  metersToLngLat(0, 0),
  metersToLngLat(0, 100),
  metersToLngLat(15, 100),
  metersToLngLat(15, 200),
];
const sTurns = extractTurnPoints(buildRoute(sRouteCoords));
check('S 字カーブ (打ち消し合う) は案内しない', sTurns.length === 0, sTurns.length);

// 15m を超えて離れた 2 つの曲がり角は合算されない。
// 北 100m → 東 100m → 南 100m (U の字)。
const uRouteCoords: [number, number][] = [
  metersToLngLat(0, 0),
  metersToLngLat(0, 100),
  metersToLngLat(100, 100),
  metersToLngLat(100, 0),
];
const uRoute = buildRoute(uRouteCoords, ['出発', '右折1', '右折2', '到着']);
const uTurns = extractTurnPoints(uRoute);
check('離れた 2 つの曲がり角は 2 つのまま', uTurns.length === 2, uTurns.length);
check('1 つ目も 2 つ目も右折', uTurns.every((t) => t.direction === 'right'));
check('曲がり角は距離の昇順', uTurns[0].distanceAlong < uTurns[1].distanceAlong);

/* ==================================================================
 * 3. computeNavProgress (ジオメトリ基準の進行状況)
 * ================================================================== */

console.log('computeNavProgress');

// --- 出発直後: 次の曲がり角までの沿面距離 ---
const start = computeNavProgress(lRoute, pointAt(lRoute, 0), destinationOf(lRoute), 0, undefined, 1_000_000)!;
check('出発直後の次の曲がり角は L 字の頂点', start.progress.nextTurn?.direction === 'right');
check('出発直後の曲がり角までの距離は約 100m (沿面距離)', near(start.progress.distanceToManeuver, 100, 2), start.progress.distanceToManeuver);
check('出発直後の currentStepIndex は 0', start.progress.currentStepIndex === 0);
check('次の曲がり角から始まる区間は steps[1] (曲がったあとの道)', start.progress.nextStepIndex === 1, start.progress.nextStepIndex);
check('「その先」が無いときは到着ステップを指す', start.progress.afterStepIndex === lRoute.steps.length - 1);
check('出発直後の残り距離はルート全体', near(start.progress.remainingDistance, lRoute.distance, 2));

// --- 走行中: 沿面距離は直線距離にならない ---
// 現在地を最初の区間から 20m 東へずらす (ルートから 20m のオフ)。
const along = 50;
const base = pointAt(lRoute, along);
const offPosition: Coordinate = {
  longitude: base.longitude + 20 * LNG_PER_M,
  latitude: base.latitude,
};
const offResult = computeNavProgress(lRoute, offPosition, destinationOf(lRoute), 0, undefined, 1_000_000)!;
check('横にずれた位置でも曲がり角までの距離は沿面距離 (約 50m)', near(offResult.progress.distanceToManeuver, 50, 2), offResult.progress.distanceToManeuver);
check('横にずれた位置では直線距離 (約 53.9m) にならない', Math.abs(offResult.progress.distanceToManeuver - 53.9) > 1.5, offResult.progress.distanceToManeuver);

// --- 曲がり角の通過 ---
// 頂点 (100m) の 3m 手前まで来たら通過済みとして扱う。
const atCorner = computeNavProgress(lRoute, pointAt(lRoute, 98), destinationOf(lRoute), 0, undefined, 1_000_000)!;
check('曲がり角の 3m 手前は通過済み扱い', atCorner.progress.nextTurn === null, atCorner.progress.nextTurn);
check('通過済みのときは目的地までの沿面距離を表示する', near(atCorner.progress.distanceToManeuver, lRoute.distance - 98, 2), atCorner.progress.distanceToManeuver);
check('通過済みのときは到着ステップを指す', atCorner.progress.nextStepIndex === lRoute.steps.length - 1);

// --- 曲がり角の手前ではまだ次の案内へ送らない ---
const beforeCorner = computeNavProgress(lRoute, pointAt(lRoute, 90), destinationOf(lRoute), 0, undefined, 1_000_000)!;
check('曲がり角の 10m 手前はまだ次の案内', beforeCorner.progress.nextTurn?.direction === 'right');
check('曲がり角の 10m 手前の距離は約 10m', near(beforeCorner.progress.distanceToManeuver, 10, 2), beforeCorner.progress.distanceToManeuver);

// --- 複数の曲がり角: 通過したら次の曲がり角へ送る ---
const uAlong0 = computeNavProgress(uRoute, pointAt(uRoute, 0), destinationOf(uRoute), 0, undefined, 1_000_000)!;
check('U 字ルートの出発直後は 1 つ目の右折を指す', uAlong0.progress.nextTurn?.distanceAlong === uTurns[0].distanceAlong);
check('「その先」は 2 つ目の右折', uAlong0.progress.afterTurn?.distanceAlong === uTurns[1].distanceAlong);
check('「その先」の区間は steps[2] (2 つ目に曲がったあとの道)', uAlong0.progress.afterStepIndex === 2, uAlong0.progress.afterStepIndex);

const uAfterFirst = computeNavProgress(uRoute, pointAt(uRoute, 102), destinationOf(uRoute), 0, undefined, 1_000_000)!;
check('1 つ目の曲がり角を通過したら 2 つ目へ送る', uAfterFirst.progress.nextTurn?.distanceAlong === uTurns[1].distanceAlong);
check('2 つ目の曲がり角までの沿面距離は約 98m', near(uAfterFirst.progress.distanceToManeuver, 98, 2), uAfterFirst.progress.distanceToManeuver);

// --- 単調増加ロック: 通過済みの線分より後方に戻らない ---
// 線分 1 以降だけを探すので、線分 0 上の点を渡しても後方へは戻らない。
const locked = computeNavProgress(uRoute, pointAt(uRoute, 10), destinationOf(uRoute), 1, undefined, 1_000_000)!;
check('ロック後は後方の線分へ戻らない', locked.segmentIndex >= 1, locked.segmentIndex);
check('ロック後の沿面距離は後方へ戻らない', locked.progress.distanceAlong >= 100 - 1, locked.progress.distanceAlong);

// --- 残り時間・到着 ---
const total = uRoute.distance;
const nearEnd = computeNavProgress(uRoute, pointAt(uRoute, total - 30), destinationOf(uRoute), 2, undefined, 1_000_000)!;
check('終盤の残り距離は約 30m', near(nearEnd.progress.remainingDistance, 30, 2), nearEnd.progress.remainingDistance);
check('終盤の残り時間は約 6 秒 (5m/s)', near(nearEnd.progress.remainingDuration, 6, 1), nearEnd.progress.remainingDuration);
check('到着予定時刻は now + 残り時間', near(nearEnd.progress.eta, 1_000_000 + nearEnd.progress.remainingDuration * 1000, 1));
check('目的地の 30m 手前は未到着', nearEnd.progress.arrived === false);

const arrivedResult = computeNavProgress(
  uRoute,
  // 目的地から 10m 手前 (到着半径 12m 以内 + 残り距離 20m 未満)。
  pointAt(uRoute, total - 10),
  destinationOf(uRoute),
  2,
  undefined,
  1_000_000,
)!;
check(`目的地の ${ARRIVAL_RADIUS_M}m 以内で到着扱い`, arrivedResult.progress.arrived === true);

// 直線距離が半径以内でも、ルート終点までの残り距離が 20m 以上なら未到着
// (隣の道での誤到着防止 — v2.1.1)。
const notYetResult = computeNavProgress(
  uRoute,
  pointAt(uRoute, total - 20),
  destinationOf(uRoute),
  2,
  undefined,
  1_000_000,
)!;
check('ルート終点まで 20m 以上残っているなら未到着', notYetResult.progress.arrived === false);


// --- 経由地到着判定 (isWaypointArrived — v2.1.2) ---
// 南北の直進ルート (y が増えるほど北へ進む)。
const wpRoute = buildRoute([0, 100, 200, 300, 400].map((y) => metersToLngLat(0, y)));
const wpCumulative = cumulativeDistances(wpRoute.geometry.coordinates);
// 経由地はルート終点から東へ 30m 離れた建物の中 (敷地の奥)。
const waypointEast30: Coordinate = (() => {
  const [lng, lat] = metersToLngLat(30, 400);
  return { longitude: lng, latitude: lat };
})();

// 条件 1: 経由地ピンから 25m 以内に進入したら到着 (速度が速くても)。
check(
  '経由地ピンから 25m 以内で到着扱い (直進経過)',
  isWaypointArrived(waypointEast30, (() => {
    const [lng, lat] = metersToLngLat(10, 395);
    return { longitude: lng, latitude: lat };
  })(), 5, wpRoute, wpCumulative) === true,
);

// 25m より遠くて走行中 (5m/s) なら未到着。
check(
  '経由地ピンから 25m 超で走行中なら未到着',
  isWaypointArrived(waypointEast30, (() => {
    const [lng, lat] = metersToLngLat(0, 200);
    return { longitude: lng, latitude: lat };
  })(), 5, wpRoute, wpCumulative) === false,
);

// 条件 2: 最寄り到達点 (経由地をルートへ投影した点) 付近で
// ほぼ停止 (0.4 m/s = 1.44km/h < 2.0km/h) したら到着。
// 経由地から 30m 離れた駐輪場に止めたケース (直線距離は 25m 超)。
check(
  '最寄り到達点付近でほぼ停止なら到着扱い (駐輪)',
  isWaypointArrived(waypointEast30, (() => {
    const [lng, lat] = metersToLngLat(0, 400);
    return { longitude: lng, latitude: lat };
  })(), 0.4, wpRoute, wpCumulative) === true,
);

// 最寄り到達点付近でも速度が出ていれば (走行中) 未到着。
check(
  '最寄り到達点付近でも走行中なら未到着',
  isWaypointArrived(waypointEast30, (() => {
    const [lng, lat] = metersToLngLat(0, 400);
    return { longitude: lng, latitude: lat };
  })(), 5, wpRoute, wpCumulative) === false,
);

// 最寄り到達点より 20m より手前 (例えば 150m 地点) で止まっても未到着
// (同じ道の「行き」で停まったケースの除外)。
check(
  '最寄り到達点の 20m 手前より前で停止しても未到着',
  isWaypointArrived(waypointEast30, (() => {
    const [lng, lat] = metersToLngLat(0, 150);
    return { longitude: lng, latitude: lat };
  })(), 0.4, wpRoute, wpCumulative) === false,
);

// --- 逸脱の瞬間値 (確定は useAutoReroute の 3 秒継続判定) ---
const longStraight = buildRoute(
  [0, 150, 300, 450, 600].map((y) => metersToLngLat(0, y)),
);
const onRouteResult = computeNavProgress(
  longStraight,
  { ...pointAt(longStraight, 300), longitude: pointAt(longStraight, 300).longitude + 20 * LNG_PER_M },
  destinationOf(longStraight),
  0,
  undefined,
  1_000_000,
)!;
check('ルートから 20m は逸脱しない', onRouteResult.progress.offRoute === false);

const offRouteResult = computeNavProgress(
  longStraight,
  { ...pointAt(longStraight, 300), longitude: pointAt(longStraight, 300).longitude + 60 * LNG_PER_M },
  destinationOf(longStraight),
  0,
  undefined,
  1_000_000,
)!;
check('ルートから 60m は逸脱 (瞬間値)', offRouteResult.progress.offRoute === true);

/* ==================================================================
 * 4. 音声の 2 段階案内 (予告 100〜120m / 直前 20〜30m)
 * ================================================================== */

console.log('voiceGuide (距離帯と音声キー)');

check('予告は 100〜120m の帯で鳴る (110m, 初回)', shouldPlayFarVoice(110, Infinity) === true);
check('帯を飛び越えてちょうど 100m に着いたら鳴らす', shouldPlayFarVoice(100, 130) === true);
check('予告は同じ帯の中の 2 度目の判定では条件を満たさない (フラグで防ぐ)', shouldPlayFarVoice(100, 101) === false);
check('予告は 120m を切った瞬間も帯 (115m)', shouldPlayFarVoice(115, 130) === true);
check('予告は帯を飛び越えたときも補充する (95m)', shouldPlayFarVoice(95, 200) === true);
check('予告は帯を飛び越えたときも補充する (60m)', shouldPlayFarVoice(60, 130) === true);
check('予告は帯の間 (90m, 前回も帯の間) では鳴らない', shouldPlayFarVoice(90, 95) === false);
check('直前案内の帯では予告しない (二重案内防止)', shouldPlayFarVoice(25, 40) === false);
check('予告は通過後 (0m) には鳴らない', shouldPlayFarVoice(0, 50) === false);

check('直前案内は 20〜30m の帯で鳴る (25m, 初回)', shouldPlayNearVoice(25, Infinity) === true);
check('直前案内は 20m 以下では帯外 (18m)', shouldPlayNearVoice(18, 28) === false);
check('直前案内は帯を飛び越えたときも補充する (15m)', shouldPlayNearVoice(15, 40) === true);
check('直前案内は通過後 (0m) には鳴らない', shouldPlayNearVoice(0, 40) === false);
check('直前案内は遠い距離では鳴らない (150m)', shouldPlayNearVoice(150, Infinity) === false);

check('左系は turn_left の実行指示', directionVoiceKey('left') === 'turn_left');
check('斜め右も turn_right の実行指示', directionVoiceKey('slight-right') === 'turn_right');
check('大きく左も turn_left の実行指示', directionVoiceKey('sharp-left') === 'turn_left');
check('U ターンは u_turn の実行指示', directionVoiceKey('uturn') === 'u_turn');
check('右系の予告は prepare_turn_right', directionPrepareVoiceKey('right') === 'prepare_turn_right');
check('左系の予告は prepare_turn_left', directionPrepareVoiceKey('slight-left') === 'prepare_turn_left');
check('U ターンの予告は u_turn で代用', directionPrepareVoiceKey('uturn') === 'u_turn');
check('右系の「その先」は and_then_turn_right', directionAndThenVoiceKey('sharp-right') === 'and_then_turn_right');
check('U ターンに「その先」の音声は無い', directionAndThenVoiceKey('uturn') === null);

/* ==================================================================
 * 5. 仕様定数
 * ================================================================== */

console.log('config (仕様定数)');

check('曲がり角の方位を見る距離は手前/通過後 20m', TURN_LOOKAROUND_M === 20);
check('直進とみなす角度差は 25° 未満', TURN_STRAIGHT_MAX_DEG === 25);
check('「斜め」の上限は 55°', TURN_SLIGHT_MAX_DEG === 55);
check('U ターンの下限は 160° 超', TURN_UTURN_MIN_DEG === 160);
check('連続カーブの合算は 15m 以内', TURN_MERGE_GAP_M === 15);
check('ターン通過の猶予は 3m', TURN_PASS_TOLERANCE_M === 3);
check(`逸脱のしきい値は ${OFF_ROUTE_THRESHOLD_M}m`, OFF_ROUTE_THRESHOLD_M === 35);
check('逸脱は 3 秒継続で確定', OFF_ROUTE_SUSTAIN_MS === 3000);
check('予告の帯は 100〜120m', VOICE_FAR_MIN_M === 100 && VOICE_FAR_MAX_M === 120);
check('直前の帯は 20〜30m', VOICE_NEAR_MIN_M === 20 && VOICE_NEAR_MAX_M === 30);

/* ==================================================================
 * 分類表が TurnDirection を網羅しているか (型の網羅チェック)
 * ================================================================== */

const allDirections: TurnDirection[] = [
  'slight-left',
  'slight-right',
  'left',
  'right',
  'sharp-left',
  'sharp-right',
  'uturn',
];
check('すべての曲がり方向にアイコン・音声・文言が対応する', allDirections.every((d) => {
  const label = turnDirectionLabel(d);
  const key = directionVoiceKey(d);
  return label.length > 0 && key.length > 0 && directionPrepareVoiceKey(d).length > 0;
}));

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
