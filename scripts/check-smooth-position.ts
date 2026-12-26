/**
 * 60fps 位置補間 (requestAnimationFrame によるリニア補間) の単体確認。
 *
 *   npx tsc --ignoreConfig --outDir /tmp/smoothcheck --types node \
 *     --module commonjs --moduleResolution node10 --ignoreDeprecations 6.0 \
 *     src/utils/smoothPosition.ts src/utils/routeSnap.ts src/utils/geo.ts \
 *     src/config.ts src/types.ts scripts/check-smooth-position.ts
 *   node /tmp/smoothcheck/scripts/check-smooth-position.js
 *
 * 対象:
 * - 最初の位置は補間せずそのまま表示する
 * - 目標位置へ 950ms かけて等速で補間する
 * - 補間の途中に新しい目標が来ても、现在开始時刻を取り直す
 *   (取り直さないと 1 フレームで大きく飛ぶ)
 * - 1 フレームあたりの移動量は連続的である
 * - 方位も同時に補間される (0 度を挟んで逆回転しない)
 */
import type { Coordinate } from '../src/types';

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
 * `requestAnimationFrame` を手動で進めるための差し替え。
 *
 * モジュールを読み込む **前** に入れ替える必要があるため、
 * 下記の `require` の前に実行する。
 */
type FrameCallback = (time: number) => void;

let nextFrameId = 1;
let clock = 0;
const scheduled = new Map<number, FrameCallback>();

const globalAny = globalThis as unknown as {
  requestAnimationFrame: (cb: FrameCallback) => number;
  cancelAnimationFrame: (id: number) => void;
};

globalAny.requestAnimationFrame = (cb: FrameCallback): number => {
  const id = nextFrameId;
  nextFrameId += 1;
  scheduled.set(id, cb);
  return id;
};

globalAny.cancelAnimationFrame = (id: number): void => {
  scheduled.delete(id);
};

/**
 * `Date.now()` も同じ時計に差し替える。
 *
 * 補間エンジンは「目標が動いた速さ」を `Date.now()` で推定している。
 * 実時間だと、テスト中の呼び出しがほぼ同時刻になるため
 * 20ms 未満になって speed の推定が一度も成立しない。
 * フレーム時計に合わせて進めておけば、デモ走行と同じ間隔で
 * 速度の推定が効く (追いかける速度の検証)。
 */
Date.now = (): number => clock;

/** 1 フレーム進める (既定は 60fps 相当)。 */
function advanceFrame(ms = 1000 / 60): void {
  clock += ms;
  const pending = Array.from(scheduled.values());
  scheduled.clear();
  for (const cb of pending) cb(clock);
}

/** 指定時間ぶんフレームを進める。 */
function advanceFrames(count: number, ms = 1000 / 60): void {
  for (let i = 0; i < count; i += 1) advanceFrame(ms);
}

// 補間モジュールは差し替えの後で読み込む。
// (静的 import だと差し替えより先に読み込まれてしまうため `require` を使う)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getSmoothPosition, setSmoothTarget, resetSmoothPosition } = require('../src/utils/smoothPosition');

/** 2 つの座標の距離 (m)。 */
function distance(a: Coordinate, b: Coordinate): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const dLat = lat2 - lat1;
  const dLon = toRad(b.longitude - a.longitude);
  const x = dLon * Math.cos((lat1 + lat2) / 2);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(x / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

console.log('60fps 補間');

{
  resetSmoothPosition();

  // 最初の位置は (0, 0) から補間せず、そのまま表示する。
  const first: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  setSmoothTarget(first, 0);
  const shown = getSmoothPosition();
  check('最初の位置はその場で表示される', distance(shown.coordinate, first) < 0.01, shown.coordinate);
  check('最初の位置では補間しない', shown.initialized === true);
}

{
  // 100m 先の目標へ補間する。
  resetSmoothPosition();
  const start: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  const goal: Coordinate = { latitude: 35.682136, longitude: 139.767125 };
  setSmoothTarget(start, 0);
  setSmoothTarget(goal, 0);

  // 最初のフレームではまだ開始位置。
  advanceFrame();
  check(
    '補間の最初のフレームは開始位置のまま',
    distance(getSmoothPosition().coordinate, start) < 0.5,
    getSmoothPosition().coordinate,
  );

  // 半分の時間まで進んだところ。
  advanceFrames(28);
  const half = getSmoothPosition().coordinate;
  const halfDistance = distance(start, half);
  check('半分の時間で半分くらい進む', halfDistance > 40 && halfDistance < 60, halfDistance);

  // 950ms 経ったら目標に届く。
  advanceFrames(35);
  check(
    '950ms 経ったら目標に届く',
    distance(getSmoothPosition().coordinate, goal) < 1,
    getSmoothPosition().coordinate,
  );
}

{
  // 補間の途中に新しい目標が来たとき、開始時刻を取り直すこと。
  resetSmoothPosition();
  const start: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  const goal: Coordinate = { latitude: 35.682136, longitude: 139.767125 };
  setSmoothTarget(start, 0);
  setSmoothTarget(goal, 0);

  // 300ms くらい進めたところで別の目標へ切り替える。
  advanceFrames(18);
  const before = getSmoothPosition().coordinate;

  const next: Coordinate = { latitude: 35.682236, longitude: 139.767125 };
  setSmoothTarget(next, 0);
  advanceFrame();
  const after = getSmoothPosition().coordinate;

  check(
    '目標が切り替わっても 1 フレームで飛ばない',
    distance(before, after) < 3,
    distance(before, after),
  );

  // 新しい窓でも 950ms かけて目標へ届く。
  advanceFrames(57);
  check(
    '切り替えたあとも 950ms かけて目標に届く',
    distance(getSmoothPosition().coordinate, next) < 1,
    getSmoothPosition().coordinate,
  );
}

{
  // 1 フレームあたりの移動量が連続的であること。
  resetSmoothPosition();
  const start: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  const goal: Coordinate = { latitude: 35.682136, longitude: 139.767125 };
  setSmoothTarget(start, 0);
  setSmoothTarget(goal, 0);

  let previous = getSmoothPosition().coordinate;
  let maxJump = 0;
  for (let i = 0; i < 60; i += 1) {
    advanceFrame();
    const now = getSmoothPosition().coordinate;
    maxJump = Math.max(maxJump, distance(previous, now));
    previous = now;
  }
  // 100m を 950ms で動かすので 1 フレームあたり約 1.6m。
  check('1 フレームあたりの移動量が小さい', maxJump < 4, maxJump);
}

{
  // 方位も同時に補間される。
  resetSmoothPosition();
  const start: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  const goal: Coordinate = { latitude: 35.682136, longitude: 139.767125 };
  setSmoothTarget(start, 350);
  setSmoothTarget(goal, 10);

  advanceFrames(30);
  const bearing = getSmoothPosition().bearing;
  // 350 → 10 は 0 度を挟んで 20 度だけ回す (逆回転しない)。
  check('方位は 0 度を挟んで近道で補間される', bearing > 355 || bearing < 5, bearing);
}

{
  // デモ走行のように 30fps で目標が更新される場合にもマーカーが動くこと。
  //
  // 目標が来るたびに 950ms の窓を作り直して「そのフレームでは動かない」
  // 実装だと、位置が半分の速度でしか進まず、
  // デモ車から大きく遅れて画面外へ出てしまう。
  //
  // ここではデモの更新間隔 (33ms) と描画フレーム (16.7ms) を
  // 別々に進ませて realistic な状況を再現する。
  resetSmoothPosition();
  const start: Coordinate = { latitude: 35.681236, longitude: 139.767125 };
  setSmoothTarget(start, 0);

  const SPEED_MPS = 5; // 18 km/h
  const DEMO_UPDATE_MS = 33; // デモの疑似位置の更新間隔 (約 30fps)
  const FRAME_MS = 1000 / 60; // 描画フレーム
  const DEG_PER_METER = 1 / 111320;

  let frameElapsedMs = 0;
  let lastUpdateMs = 0;

  for (let i = 0; i < 300; i += 1) {
    // 描画フレームを進める。
    frameElapsedMs += FRAME_MS;
    advanceFrame(FRAME_MS);

    // デモの疑似位置は 33ms ごとに更新される。
    while (frameElapsedMs - lastUpdateMs >= DEMO_UPDATE_MS) {
      lastUpdateMs += DEMO_UPDATE_MS;
      const target: Coordinate = {
        latitude: start.latitude + SPEED_MPS * (lastUpdateMs / 1000) * DEG_PER_METER,
        longitude: start.longitude,
      };
      setSmoothTarget(target, 0);
    }
  }

  const expected: Coordinate = {
    latitude: start.latitude + SPEED_MPS * (lastUpdateMs / 1000) * DEG_PER_METER,
    longitude: start.longitude,
  };
  const shown = getSmoothPosition().coordinate;
  const lag = distance(shown, expected);
  // 追いかけるので数 m 程度の遅れは許すが、50m 以上遅れると
  // 地図の上ではマーカーがデモ車とまったく別の位置に居る。
  check('30fps で更新される目標を追いかける', lag < 10, lag);
  check('デモ走行でもマーカーが動き続ける', distance(shown, start) > 10, distance(shown, start));
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
