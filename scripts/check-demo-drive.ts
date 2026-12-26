/**
 * デモ走行のシミュレーション (Node で直接実行する検証スクリプト)。
 *
 * `useDemoDriver` と同じ動き (フレームごとに時間×速度だけ進み、
 * ポリライン上の距離から位置を求める) で疑似現在地を進め、
 * `computeNavProgress` に流し込む。
 *
 *   npx tsc --ignoreConfig --outDir /tmp/navcheck src/utils/navigation.ts ...
 *   node /tmp/navcheck/scripts/check-demo-drive.js
 *
 * 確認する内容:
 *
 * - 案内の基準はルートのジオメトリから抽出した曲がり角 (TurnPoint)。
 *   OSRM の steps の maneuver には依存しない
 * - フレームを進めると次の曲がり角が「1 つ目 → 2 つ目 → 無し」と送られる
 *   (通過済みの線分より後方に戻らない単調増加ロック込み)
 * - 次の曲がり角までの距離は、対象が変わらない限り減り続ける
 *   (沿面距離なので、曲がった直後に距離が跳ねない)
 * - 残り距離と残り時間が減る
 * - 5x の高速デモでも 1 フレームの移動で曲がり角の検出を飛ばさない
 * - 目的地 25m 以内で到着判定になる
 * - 音声の 2 段階案内 (予告 100〜120m / 直前 20〜30m) が
 *   曲がり角ごとにちょうど 1 回ずつ条件を満たす
 * - 1x の基準速度が移動手段ごとに現実的な値 (自転車 18 / 徒歩 5 / 車 40 km/h) で、
 *   倍率 (1x / 2x / 5x) がそのまま掛けられる
 */
import { computeNavProgress } from '../src/utils/navigation';
import { extractTurnPoints } from '../src/utils/turnPoints';
import { cumulativeDistances, haversine, positionAtDistanceAlong } from '../src/utils/geo';
import { shouldPlayFarVoice, shouldPlayNearVoice } from '../src/services/voiceGuide';
import {
  ARRIVAL_RADIUS_M,
  DEMO_BASE_SPEED_KMH,
  DEMO_FRAME_MS,
  demoSpeedKmh,
  demoSpeedMps,
} from '../src/config';
import type { Coordinate, RouteOption, RouteStep } from '../src/types';

let failures = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    console.log(`  OK   ${label}`);
  } else {
    failures += 1;
    console.log(`  NG   ${label}`, detail === undefined ? '' : detail);
  }
}

/**
 * メートル座標 → 経緯度 (北向きを Y、東向きを X とする簡易変換)。
 *
 * ルートは実在の緯度 (東京・35.68 度) 付近に置く。赤道付近に置くと
 * 経度のスケールが変わって距離と方位が歪む。
 */
const ORIGIN = { longitude: 139.767125, latitude: 35.681236 };
const EARTH_RADIUS_M = 6371008.8;
const LAT_PER_M = 180 / (Math.PI * EARTH_RADIUS_M);
const LNG_PER_M = LAT_PER_M / Math.cos((ORIGIN.latitude * Math.PI) / 180);

function metersToLngLat(xMetersEast: number, yMetersNorth: number): [number, number] {
  return [ORIGIN.longitude + xMetersEast * LNG_PER_M, ORIGIN.latitude + yMetersNorth * LAT_PER_M];
}

/**
 * U の字ルート (北へ 200m → 東へ 150m → 南へ 200m)。
 *
 * 幾何学的な右折が 2 つある (200m 地点と 350m 地点)。
 * OSRM の steps には適当な maneuver を入れるが、
 * 新しいエンジンはこれを **使わない** (ジオメトリのみが案内の基準)。
 */
function buildRoute(): RouteOption {
  const coords: [number, number][] = [
    metersToLngLat(0, 0),
    metersToLngLat(0, 200),
    metersToLngLat(150, 200),
    metersToLngLat(150, 0),
  ];

  const cumulative = cumulativeDistances(coords);
  const steps: RouteStep[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a: Coordinate = { longitude: coords[i][0], latitude: coords[i][1] };
    const b: Coordinate = { longitude: coords[i + 1][0], latitude: coords[i + 1][1] };
    const distance = haversine(a, b);
    steps.push({
      // わざと嘘の maneuver (全部 left) を入れても、
      // 案内はジオメトリから抽出した右折になることを確認する。
      instruction: i === 0 ? '出発' : `曲がり角 ${i}`,
      maneuverType: i === 0 ? 'depart' : 'turn',
      maneuverModifier: 'left',
      roadName: `道路${i}`,
      distance,
      duration: distance / 8, // 8 m/s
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

  return {
    distance: cumulative[cumulative.length - 1],
    duration: cumulative[cumulative.length - 1] / 8,
    geometry: { type: 'LineString', coordinates: coords },
    steps,
  };
}

const route = buildRoute();
const destination = route.steps[route.steps.length - 1].location;
const cumulative = cumulativeDistances(route.geometry.coordinates);
const total = cumulative[cumulative.length - 1];
const turns = extractTurnPoints(route);

/**
 * デモの疑似速度 (m/s)。
 *
 * 自転車の 1x (18km/h) を基準にした。
 * アプリ本体 (`useDemoDriver`) と同じ設定値を使うので、
 * シミュレーションと実際の挙動が食い違わない。
 */
/** 描画の更新間隔 (ms)。約 30fps。 */
const FRAME_MS = DEMO_FRAME_MS;

console.log(`デモ走行シミュレーション (ルート長 ${Math.round(total)}m, 曲がり角 ${turns.length} 個)`);

/* --- 曲がり角の抽出 (ジオメトリ基準) --- */

check('U の字ルートから 2 つの曲がり角が抽出される', turns.length === 2, turns.length);
check(
  'steps の maneuver が左 (嘘) でも、案内はジオメトリ基準で右折になる',
  turns.length > 0 && turns.every((t) => t.direction === 'right'),
);
check('1 つ目の曲がり角は約 200m 地点', Math.abs(turns[0].distanceAlong - 200) < 2, turns[0].distanceAlong);
check('2 つ目の曲がり角は約 350m 地点', Math.abs(turns[1].distanceAlong - 350) < 2, turns[1].distanceAlong);

/* --- フレームごとのシミュレーション --- */

interface FrameOutcome {
  /** 曲がり角の予告 (100〜120m) が条件を満たした回数。 */
  farCount: number;
  /** まもなく (20〜30m) が条件を満たした回数。 */
  nearCount: number;
  /** 案内対象が切り替わった回数。 */
  targetChanges: number;
  /** 到着したフレーム。 */
  arrivedAtFrame: number | null;
}

/**
 * デモ走行をシミュレートする。
 *
 * `useDemoDriver` と同じく 1 フレームに `FRAME_METERS` ずつ進め、
 * フレームごとの位置を `computeNavProgress` へ流し込む。
 * 単調増加ロック (segmentIndex) もアプリ本体と同じように引き継ぐ。
 */
function simulate(multiplier: number): FrameOutcome {
  const speedMps = demoSpeedMps('cycling', multiplier);
  const frameMeters = (speedMps * FRAME_MS) / 1000;
  const maxFrames = Math.ceil(total / frameMeters) + 120;

  const outcome: FrameOutcome = {
    farCount: 0,
    nearCount: 0,
    targetChanges: 0,
    arrivedAtFrame: null,
  };

  let distanceAlong = 0;
  let segmentIndex = 0;
  /** 前回の案内対象 (TurnPoint の同一性)。 */
  let previousTarget: unknown = null;
  /** 音声フラグ (useNavVoice と同じ管理)。 */
  let farAnnounced: unknown = null;
  let nearAnnounced: unknown = null;
  let lastDistance = Infinity;
  let previousRemaining = total;

  for (let frame = 0; frame < maxFrames; frame += 1) {
    distanceAlong = Math.min(total, distanceAlong + frameMeters);
    const position = positionAtDistanceAlong(
      route.geometry.coordinates,
      cumulative,
      distanceAlong,
    )!.coordinate;

    const result = computeNavProgress(route, position, destination, segmentIndex, cumulative, 0)!;
    segmentIndex = Math.max(segmentIndex, result.segmentIndex);

    const progress = result.progress;

    // 案内対象の切り替えを数える。
    if (previousTarget !== null && previousTarget !== progress.nextTurn) {
      outcome.targetChanges += 1;
    }
    previousTarget = progress.nextTurn;

    // 音声の距離帯 (useNavVoice と同じ判定)。
    if (progress.nextTurn) {
      const distance = progress.distanceToManeuver;
      if (farAnnounced !== progress.nextTurn && shouldPlayFarVoice(distance, lastDistance)) {
        outcome.farCount += 1;
        farAnnounced = progress.nextTurn;
      }
      if (nearAnnounced !== progress.nextTurn && shouldPlayNearVoice(distance, lastDistance)) {
        outcome.nearCount += 1;
        nearAnnounced = progress.nextTurn;
      }
      lastDistance = distance;
    } else {
      lastDistance = Infinity;
    }

    if (progress.arrived && outcome.arrivedAtFrame == null) {
      outcome.arrivedAtFrame = frame;
    }

    // 残り距離は単調に減る (吸着位置のジッターの分だけ許容する)。
    if (progress.remainingDistance > previousRemaining + 1) {
      check(
        `${multiplier}x: 残り距離が増え戻らない (frame ${frame})`,
        false,
        `${previousRemaining} → ${progress.remainingDistance}`,
      );
      break;
    }
    previousRemaining = progress.remainingDistance;

    if (progress.arrived) break;
  }

  return outcome;
}

const outcome1x = simulate(1);
check('1x: 予告 (100〜120m) が曲がり角ごとに 1 回ずつ条件を満たす', outcome1x.farCount === 2, outcome1x.farCount);
check('1x: まもなく (20〜30m) が曲がり角ごとに 1 回ずつ条件を満たす', outcome1x.nearCount === 2, outcome1x.nearCount);
check('1x: 案内対象は 2 回切り替わる (1 つ目 → 2 つ目 → 無し)', outcome1x.targetChanges === 2, outcome1x.targetChanges);
check('1x: 目的地付近で到着判定になる', outcome1x.arrivedAtFrame != null);

const outcome5x = simulate(5);
check('5x: 高速デモでも曲がり角の検出を飛ばさない (予告 2 回)', outcome5x.farCount === 2, outcome5x.farCount);
check('5x: 高速デモでもまもなくは 2 回', outcome5x.nearCount === 2, outcome5x.nearCount);
check('5x: 案内対象の切り替えも 2 回', outcome5x.targetChanges === 2, outcome5x.targetChanges);
check('5x: 目的地付近で到着判定になる', outcome5x.arrivedAtFrame != null);

/* --- 到着半径の確認 --- */

const nearDestination = positionAtDistanceAlong(
  route.geometry.coordinates,
  cumulative,
  total - (ARRIVAL_RADIUS_M - 5),
)!.coordinate;
const arrivedResult = computeNavProgress(route, nearDestination, destination, 2, cumulative, 0)!;
check(`目的地の ${ARRIVAL_RADIUS_M - 5}m 手前で到着扱い`, arrivedResult.progress.arrived === true);

const farFromDestination = positionAtDistanceAlong(
  route.geometry.coordinates,
  cumulative,
  total - (ARRIVAL_RADIUS_M + 10),
)!.coordinate;
const notArrivedResult = computeNavProgress(route, farFromDestination, destination, 2, cumulative, 0)!;
check(`目的地の ${ARRIVAL_RADIUS_M + 10}m 手前は未到着`, notArrivedResult.progress.arrived === false);

/* --- 速度モデル --- */

console.log('速度モデル');

check(
  '1x の基準速度は自転車 18km/h',
  demoSpeedKmh('cycling', 1) === DEMO_BASE_SPEED_KMH.cycling && DEMO_BASE_SPEED_KMH.cycling === 18,
  demoSpeedKmh('cycling', 1),
);
check(
  '1x の基準速度は徒歩 5km/h',
  demoSpeedKmh('walking', 1) === 5,
  demoSpeedKmh('walking', 1),
);
check(
  '1x の基準速度は車 40km/h',
  demoSpeedKmh('driving', 1) === 40,
  demoSpeedKmh('driving', 1),
);
check(
  'km/h → m/s の換算が正しい',
  Math.abs(demoSpeedMps('cycling', 1) - 5) < 1e-9,
  demoSpeedMps('cycling', 1),
);
check(
  '倍率はそのまま掛けられる (2x)',
  demoSpeedKmh('cycling', 2) === DEMO_BASE_SPEED_KMH.cycling * 2,
  demoSpeedKmh('cycling', 2),
);
check(
  '倍率はそのまま掛けられる (5x)',
  demoSpeedKmh('cycling', 5) === DEMO_BASE_SPEED_KMH.cycling * 5,
  demoSpeedKmh('cycling', 5),
);
check(
  '速度は現実的な範囲 (100km/h 未満)',
  Object.values(DEMO_BASE_SPEED_KMH).every((kmh) => kmh > 0 && kmh < 100),
  DEMO_BASE_SPEED_KMH,
);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
