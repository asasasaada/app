/**
 * 自動走行レコーディングの判定ロジックの単体確認
 * (Node で直接実行する検証スクリプト)。
 *
 *   npx tsc --ignoreConfig --outDir /tmp/ridecheck src/utils/rideRecorder.ts ...
 *
 * 対象:
 * - 6.5km/h 以上を 10 秒続けて観測したときの記録開始
 * - 徒歩速度 (6km/h 未満) では記録が始まらないこと
 * - 6km/h 未満 (静止・徒歩を含む) を 90 秒続けて観測したときの記録終了
 * - 低速 (6km/h 以上) に戻ったときに待ち時間がリセットされること
 * - 38km/h 以上を 15 秒続けて観測したときの車・電車判定と除外
 * - 走行中の距離・最高速度・獲得標高の積算
 * - 停止中の GPS ノイズを距離に含めないこと
 * - 手動停止と、保存前の状態判定
 */
import {
  applyRidePoint,
  estimateRideSpeedKmh,
  initialRideRecorderState,
  manualStopRide,
  shouldAutoStopRide,
  shouldFinalizeStaleRide,
  RECORDING_START_HOLD_MS,
  RECORDING_START_SPEED_KMH,
  RECORDING_STOP_HOLD_MS,
  RECORDING_STOP_SPEED_KMH,
  VEHICLE_HOLD_MS,
  VEHICLE_SPEED_KMH,
  type RideRecorderState,
} from '../src/utils/rideRecorder';
import type { RideTrackPoint } from '../src/types';

let failures = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    console.log(`  OK   ${label}`);
  } else {
    failures += 1;
    console.log(`  NG   ${label}`, detail === undefined ? '' : detail);
  }
}

/** 測位点を作る。 */
function point(
  timestamp: number,
  latitude: number,
  longitude: number,
  speedMps: number | null,
  altitude: number | null = null,
  accuracy: number | null = 5,
): RideTrackPoint {
  return {
    latitude,
    longitude,
    timestamp,
    speed: speedMps,
    elevation: altitude,
    accuracy,
  };
}

console.log('estimateRideSpeedKmh');

{
  const previous = point(0, 35.0, 139.0, 0);
  const current = point(10_000, 35.0, 139.001, null, null, 2);
  // 約 85m / 10 秒 = 8.5 m/s = 30.6 km/h。
  const speed = estimateRideSpeedKmh(previous, current);
  check('GPS の速度がないときは移動距離から推定する', speed > 25 && speed < 35, speed);

  const noisy = point(20_000, 35.0, 139.00101, null, null, 10);
  check('測位精度より小さい移動はノイズとして 0 にする',
    estimateRideSpeedKmh(current, noisy) === 0);

  const fast = point(30_000, 35.0, 139.0, 10);
  check('GPS の速度があればそれを使う', Math.abs(estimateRideSpeedKmh(null, fast) - 36) < 0.001);
}

console.log('記録開始の判定');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  // 6.5km/h 未満のあいだは何も起こらない。
  state = applyRidePoint(state, point(start, 35.0, 139.0, 1)).state;
  check('6.5km/h 未満では記録しない', state.recording === false);

  // 6.5km/h 以上 (約 18 km/h) を 10 秒未満だけ観測しても開始しない。
  let event = applyRidePoint(state, point(start + 3_000, 35.0, 139.0001, 5));
  check('6.5km/h 以上でも 10 秒未満なら記録しない', event.started === false);
  state = event.state;

  event = applyRidePoint(state, point(start + 12_000, 35.0, 139.0002, 5));
  check('9 秒ではまだ記録しない', event.started === false);
  state = event.state;

  // 10 秒続けて観測したら記録が始まる。
  event = applyRidePoint(state, point(start + 14_000, 35.0, 139.0003, 5));
  check('6.5km/h 以上を 10 秒続けて記録が始まる', event.started === true);
  check('記録開始の点がトラックに追加される', event.appendPoint === true);
  check('記録中の状態になる', event.state.recording === true);
  check('開始時刻が記録される', event.state.ride?.startedAt === start + 14_000);
}

console.log('徒歩では記録が始まらない');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  // 徒歩 (約 5km/h = 1.4 m/s) を長く続けても記録は始まらない。
  const walkMps = 5 / 3.6;
  let event = applyRidePoint(state, point(start, 35.0, 139.0, walkMps));
  state = event.state;
  event = applyRidePoint(state, point(start + 60_000, 35.0, 139.0005, walkMps));
  check('徒歩速度では記録が始まらない', event.started === false);
  check('記録中の状態にもならない', event.state.recording === false);
  check('低速開始タイムスタンプは未設定のまま',
    event.state.lowSpeedStartTime === null);
}

console.log('記録中の距離と速度');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  // 15 秒間 7km/h 以上で記録を開始させる。
  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  const started = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5));
  state = started.state;
  check('記録が始まる', started.started === true);

  // 15 秒間で約 100m 進む (36 km/h)。
  const moved = applyRidePoint(state, point(start + 25_000, 35.0, 139.0009, 10));
  const movedDistance = moved.state.ride?.distanceMeters ?? 0;
  check('移動した距離を加算する', movedDistance > 80, movedDistance);
  check('最高速度を記録する', moved.state.ride?.maxSpeedKmh === 36,
    moved.state.ride?.maxSpeedKmh);
}

console.log('停止中のノイズ');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  const before = state.ride?.distanceMeters ?? 0;

  // 停止 (& 2km/h 未満) のあいだは距離を足さない。
  const stopped = applyRidePoint(state, point(start + 25_000, 35.0, 139.00005, 0));
  check('停止中の移動は距離に加えない',
    (stopped.state.ride?.distanceMeters ?? -1) === before,
    stopped.state.ride?.distanceMeters);
}

console.log('獲得標高');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5, 100)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5, 100)).state;

  // 2m 未満の差は獲得忽略する。
  const small = applyRidePoint(state, point(start + 25_000, 35.0, 139.0001, 5, 101));
  check('2m 未満の標高差は無視する', (small.state.ride?.elevationGainMeters ?? -1) === 0,
    small.state.ride?.elevationGainMeters);

  // 5m 上がると獲得する。
  const up = applyRidePoint(small.state, point(start + 35_000, 35.0, 139.0002, 5, 105));
  check('5m 上がると獲得標高に加算する',
    Math.abs((up.state.ride?.elevationGainMeters ?? 0) - 5) < 0.001,
    up.state.ride?.elevationGainMeters);

  // 下ったぶんは獲得標高に数えない (基準だけを下げる)。
  const down = applyRidePoint(up.state, point(start + 45_000, 35.0, 139.0003, 5, 95));
  check('下っても獲得標高は減らない',
    (down.state.ride?.elevationGainMeters ?? 0) === 5,
    down.state.ride?.elevationGainMeters);
}

console.log('記録終了の判定');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  // 停止 (& 6km/h 未満) が 90 秒未満なら記録は続く。
  let event = applyRidePoint(state, point(start + 25_000, 35.0, 139.0, 0));
  check('停止が 90 秒未満なら記録は続く', event.finished === false);
  check('低速開始タイムスタンプを記録する',
    event.state.lowSpeedStartTime === start + 25_000, event.state.lowSpeedStartTime);
  state = event.state;

  event = applyRidePoint(event.state, point(start + 25_000 + RECORDING_STOP_HOLD_MS - 1000, 35.0, 139.0, 0));
  check('停止が 90 秒に達する前なら記録は続く', event.finished === false);
  state = event.state;

  event = applyRidePoint(state, point(start + 25_000 + RECORDING_STOP_HOLD_MS, 35.0, 139.0, 0));
  check('停止が 90 秒続いたら記録が終わる', event.finished === true);
  check('終了時の走行データが作られる', event.completed !== null);
  check('記録中でなくなる', event.state.recording === false);
  check('平均速度が設定される',
    typeof (event.completed?.averageSpeedKmh ?? NaN) === 'number');
}

console.log('徒歩での移動でも記録が終わる');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  // 4km/h (約 1.1 m/s) は 6km/h 未満なので「低速」扱い。
  const walkMps = 4 / 3.6;

  let event = applyRidePoint(state, point(start + 25_000, 35.0, 139.0, walkMps));
  check('徒歩速度ではすぐには記録が終わらない', event.finished === false);
  state = event.state;

  // 低速のまま 90 秒に達する前なら、待ち時間はリセットされず積み上がる。
  event = applyRidePoint(
    state,
    point(start + 25_000 + RECORDING_STOP_HOLD_MS - 1000, 35.0, 139.0, walkMps),
  );
  check('徒歩のまま 90 秒に達する前なら記録は続く', event.finished === false);
  state = event.state;

  event = applyRidePoint(
    state,
    point(start + 25_000 + RECORDING_STOP_HOLD_MS, 35.0, 139.0, walkMps),
  );
  check('徒歩で 90 秒続いたら記録が終わる', event.finished === true);
  check('終了時の走行データが作られる', event.completed !== null);
  check('記録中でなくなる', event.state.recording === false);
}

console.log('低速からの復帰で待ち時間がリセットされる');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  // 低速才开始。
  let event = applyRidePoint(state, point(start + 25_000, 35.0, 139.0, 0));
  check('低速開始タイムスタンプが設定される',
    event.state.lowSpeedStartTime === start + 25_000, event.state.lowSpeedStartTime);
  state = event.state;

  // 6km/h 以上に戻ると待ち時間がリセットされる。
  event = applyRidePoint(state, point(start + 40_000, 35.0, 139.0, 5));
  check('6km/h 以上に戻ると低速開始タイムスタンプは null になる',
    event.state.lowSpeedStartTime === null, event.state.lowSpeedStartTime);
  check('記録は続く', event.finished === false);
  state = event.state;

  // リセット後は、次の低速の観測から 90 秒を数え直す。
  //
  // 復帰 (6km/h 以上) と次の低速のあいだは走行中なので、
  // その時間を低速の待ち時間には数えない。
  const lowSpeedAgain = start + 40_000 + RECORDING_STOP_HOLD_MS - 1000;
  event = applyRidePoint(state, point(lowSpeedAgain, 35.0, 139.0, 0));
  check('リセット後は 90 秒間記録は続く', event.finished === false);
  check('低速開始タイムスタンプが作り直される',
    event.state.lowSpeedStartTime === lowSpeedAgain, event.state.lowSpeedStartTime);
  state = event.state;

  event = applyRidePoint(state, point(lowSpeedAgain + RECORDING_STOP_HOLD_MS, 35.0, 139.0, 0));
  check('リセット後 90 秒で記録が終わる', event.finished === true);
  check('終了時の走行データが作られる', event.completed !== null);
}

console.log('手動停止');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  const completed = manualStopRide(state, start + 45_000);
  check('記録中なら手動停止できる', completed !== null);
  check('手動停止の終了時刻が引かれる', completed?.endedAt === start + 45_000);
  check('手動停止でも走行時間が計算される', completed?.durationMs === 30_000);

  const notRecording = manualStopRide(initialRideRecorderState(), start);
  check('記録中でなければ手動停止できない', notRecording === null);
}

console.log('自動終了のトリガー');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  check('記録中は低速開始タイムスタンプが無いので自動終了しない',
    shouldAutoStopRide(state, start + 1_000_000) === false);

  const slow = applyRidePoint(state, point(start + 25_000, 35.0, 139.0, 0));
  check('低速開始 90 秒前は自動終了しない',
    shouldAutoStopRide(slow.state, start + 25_000 + RECORDING_STOP_HOLD_MS - 1000) === false);
  check('低速開始 90 秒後は自動終了する',
    shouldAutoStopRide(slow.state, start + 25_000 + RECORDING_STOP_HOLD_MS) === true);
}

console.log('保存前の状態判定');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  state = applyRidePoint(state, point(start + 15_000, 35.0, 139.0, 5)).state;

  check('記録が新しければ保存しない',
    shouldFinalizeStaleRide(state, start + 15_000 + 60_000) === false);
  check('記録中でなければ保存しない',
    shouldFinalizeStaleRide(initialRideRecorderState(), start + 10_000_000) === false);

  // 低速状態が続いていれば、測位が古くても保存する。
  const slow = applyRidePoint(state, point(start + 25_000, 35.0, 139.0, 0));
  check('低速 90 秒に達していれば保存する',
    shouldFinalizeStaleRide(slow.state, start + 25_000 + RECORDING_STOP_HOLD_MS) === true);
}

console.log('車・電車での自動除外');

{
  let state: RideRecorderState = initialRideRecorderState();
  const start = 1_700_000_000_000;

  // 10 秒以上 18km/h で記録を開始させる。
  state = applyRidePoint(state, point(start, 35.0, 139.0, 5)).state;
  const started = applyRidePoint(state, point(start + 12_000, 35.0, 139.0, 5));
  state = started.state;
  check('記録が始まる', started.started === true);

  // 車・電車級の速度 (43.2km/h = 12m/s) に乗る。
  const fast = applyRidePoint(state, point(start + 20_000, 35.0, 139.001, 12));
  state = fast.state;
  check('38km/h でも 15 秒未満なら記録は続く', fast.finished === false);
  check('高速観測の開始時刻を保持する',
    fast.state.fastSince === start + 20_000, fast.state.fastSince);

  // 15 秒連続した時点で「車・電車移動」と判定して終了する。
  const vehicle = applyRidePoint(state, point(start + 20_000 + VEHICLE_HOLD_MS, 35.0, 139.002, 12));
  check('38km/h が 15 秒続いたら自動停止する', vehicle.finished === true);
  check('車・電車移動として除外フラグが付く',
    vehicle.completed?.excludedByVehicle === true);
  check('記録中の状態は解除される', vehicle.state.recording === false);
  check('高速観測の状態もリセットされる', vehicle.state.fastSince === null);

  // 少し走って判定が外れたあと (38km/h 未満に戻る) は除外されない。
  let state2: RideRecorderState = initialRideRecorderState();
  state2 = applyRidePoint(state2, point(start, 35.0, 139.0, 5)).state;
  state2 = applyRidePoint(state2, point(start + 12_000, 35.0, 139.0, 5)).state;
  const fast2 = applyRidePoint(state2, point(start + 20_000, 35.0, 139.001, 12));
  const recovered = applyRidePoint(fast2.state, point(start + 30_000, 35.0, 139.002, 5));
  check('38km/h 未満に戻ったら高速観測はリセットされる',
    recovered.state.fastSince === null && recovered.finished === false);
}

console.log('しきい値');

{
  check('開始の速度のしきい値は 6.5km/h', RECORDING_START_SPEED_KMH === 6.5);
  check('開始の待ち時間は 10 秒', RECORDING_START_HOLD_MS === 10_000);
  check('終了の待ち時間は 90 秒', RECORDING_STOP_HOLD_MS === 90_000);
  check('終了の速度のしきい値は 6km/h', RECORDING_STOP_SPEED_KMH === 6);
  check('車・電車判定の速度のしきい値は 38km/h', VEHICLE_SPEED_KMH === 38);
  check('車・電車判定の待ち時間は 15 秒', VEHICLE_HOLD_MS === 15_000);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
