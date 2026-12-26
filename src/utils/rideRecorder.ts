import type { RideTrackPoint } from '../types';
import { haversine } from './geo';

/**
 * 自動走行レコーディングの判定しきい値。
 *
 * - 時速 6.5km/h 以上を 10 秒続けて観測したら「走行中」とみなして記録を始める
 * - 6km/h 未満 (静止・徒歩を含む) を 90 秒続けて観測したら「終了」とみなして記録を終える
 * - 時速 38km/h 以上を 15 秒続けて観測したら「車・電車移動」とみなして
 *   自動停止し、履歴へは保存しない (除外する)
 */

/**
 * 走行とみなす速度のしきい値 (km/h)。
 *
 * 徒歩 (時速 5km 前後) では絶対に開始しないよう、余裕を持たせた値にしてある。
 * 6.5km/h を超えた状態が 10 秒続いたときだけ記録を始める。
 */
export const RECORDING_START_SPEED_KMH = 6.5;

/**
 * 記録を終了とみなす速度のしきい値 (km/h)。
 *
 * 自転車から降りて歩いているあいだ (時速 6km 未満) も
 * 「移動していない」状態として扱う。
 */
export const RECORDING_STOP_SPEED_KMH = 6;

/**
 * 「車・電車移動」とみなす速度のしきい値 (km/h)。
 *
 * 自転車が出せる速度を大きく超えるため、この速度が続く移動は
 * 自転車の走行記録から除外する。
 */
export const VEHICLE_SPEED_KMH = 38;

/** 走行開始を判定する速度の継続時間 (ms)。 */
export const RECORDING_START_HOLD_MS = 10_000;

/** 走行終了を判定する速度の継続時間 (ms)。 */
export const RECORDING_STOP_HOLD_MS = 90_000;

/** 「車・電車移動」と判定する速度の継続時間 (ms)。 */
export const VEHICLE_HOLD_MS = 15_000;

/**
 * 記録中のまま GPS 更新が途絶えたときの期限 (ms)。
 *
 * 低速判定 (90 秒) とは別の条件で、
 * 「アプリが閉じたまま位置情報が届かなかった」場合の救済に使う。
 */
const RECORDING_STALE_HOLD_MS = 5 * 60_000;

/**
 * 距離に加算する最低速度 (km/h)。
 *
 * 停止中の GPS ノイズを距離に含めないためのしきい値で、
 * 終了判定のしきい値 (6km/h) とは別の値にする。
 * ゆっくり歩いて移動しているあいだも実際の距離は加算する。
 */
const RIDE_MIN_DISTANCE_SPEED_KMH = 2;

/**
 * 正味走行時間に加算する最低速度 (km/h)。
 *
 * サイコンのオートポーズ (3km/h 未満で一時停止) と同じしきい値にして、
 * 「オートポーズ相当で止まっていた時間」を正味走行時間から除外する。
 */
const RIDE_MOVING_SPEED_KMH = 3;

/** 1 回の位置更新でこれ以上動いていたら異常として距離に加算しない (m)。 */
const MAX_RIDE_SEGMENT_METERS = 100;

/** これより長い空白があったときは、続きとして数えない (ms)。 */
const MAX_RIDE_GAP_MS = 60_000;

/** 昇降とみなす標高差 (m)。 */
const RIDE_ELEVATION_THRESHOLD_METERS = 2;

/** 速度として扱う上限 (km/h)。GPS の異常値を丸める。 */
const MAX_RIDE_SPEED_KMH = 120;

/** 記録中のデータ。 */
interface RideBuilder {
  /** 走行開始と判定した時刻 (epoch ms)。 */
  startedAt: number;
  /** 累積距離 (m)。 */
  distanceMeters: number;
  /** 正味走行時間 (ms・3km/h 未満 = オートポーズ相当を除く)。 */
  movingMs: number;
  /** 最高速度 (km/h)。 */
  maxSpeedKmh: number;
  /** 獲得標高 (m)。 */
  elevationGainMeters: number;
  /** 直前の標高 (m)。 */
  lastElevation: number | null;
}

/** レコーダの状態。 */
export interface RideRecorderState {
  /** 記録中か。 */
  recording: boolean;
  /** 直前の測位。速度の推定と区間距離の計算に使う。 */
  lastPoint: RideTrackPoint | null;
  /** 走行速度 (6.5km/h 以上) が続けて観測されている開始時刻 (epoch ms)。 */
  movingSince: number | null;
  /**
   * 低速 (6km/h 未満) が続けて観測されている開始時刻 (epoch ms)。
   *
   * バックグラウンドタスクや画面再レンダリングでタイマーが
   * リセットされないよう、レコーダ状態として保持する。
   * このファイル (`active.json`) へ保存されるため、
   * アプリが終了されても値は残る。
   */
  lowSpeedStartTime: number | null;
  /**
   * 車・電車級の速度 (38km/h 以上) が続けて観測されている開始時刻 (epoch ms)。
   *
   * 記録中のみ数え、15 秒続いた時点で「車・電車移動」と判定して
   * 記録を自動停止・除外する。
   */
  fastSince: number | null;
  /** 記録中のデータ。 */
  ride: RideBuilder | null;
}

/** 記録が終わったときの走行データ (座標トラックは含まない)。 */
export interface CompletedRide {
  /** 走行開始時刻 (epoch ms)。 */
  startedAt: number;
  /** 走行終了時刻 (epoch ms)。 */
  endedAt: number;
  /** 総距離 (m)。 */
  distanceMeters: number;
  /** 走行時間 (ms・総経過時間)。 */
  durationMs: number;
  /** 正味走行時間 (ms・オートポーズ相当を除く)。 */
  movingMs: number;
  /** 平均速度 (km/h・正味走行時間ベース)。 */
  averageSpeedKmh: number;
  /** 最高速度 (km/h)。 */
  maxSpeedKmh: number;
  /** 獲得標高 (m)。 */
  elevationGainMeters: number;
  /**
   * 車・電車移動 (38km/h 以上が 15 秒連続) による自動停止か。
   * `true` の走行は履歴へ保存しない (除外する)。
   */
  excludedByVehicle?: boolean;
}

/** 1 件の測位を適用した結果。 */
interface RideRecorderEvent {
  /** 適用後の状態。 */
  state: RideRecorderState;
  /** この測位で記録が始まったか。 */
  started: boolean;
  /** この測位で記録が終わったか。 */
  finished: boolean;
  /** 記録が終わったときの走行データ (`finished` のときだけ値がある)。 */
  completed: CompletedRide | null;
  /** この測位で推定した速度 (km/h)。 */
  speedKmh: number;
  /** この測位が座標トラックへ追加されたか。 */
  appendPoint: boolean;
}

/** レコーダの初期状態。 */
export function initialRideRecorderState(): RideRecorderState {
  return {
    recording: false,
    lastPoint: null,
    movingSince: null,
    lowSpeedStartTime: null,
    fastSince: null,
    ride: null,
  };
}

/** 速度を上限で丸める。異常値 (−や NaN) は 0 にする。 */
function clampSpeed(speedKmh: number): number {
  if (!Number.isFinite(speedKmh) || speedKmh < 0) return 0;
  return Math.min(speedKmh, MAX_RIDE_SPEED_KMH);
}

/**
 * 測位から速度 (km/h) を求める。
 *
 * - GPS の速度が使えるときはそれを使う
 * - 取得できないときだけ、直前の測位からの移動距離と経過時間から推定する
 *   (測位精度より小さい移動はノイズとみなして 0 とする)
 */
export function estimateRideSpeedKmh(
  previous: RideTrackPoint | null,
  point: RideTrackPoint,
): number {
  if (point.speed != null && point.speed >= 0) {
    return clampSpeed(point.speed * 3.6);
  }

  if (!previous) return 0;

  const elapsedMs = point.timestamp - previous.timestamp;
  if (elapsedMs <= 0) return 0;

  const segmentMeters = haversine(previous, point);
  // 測位精度より小さい移動はノイズとみなす。
  if (point.accuracy != null && segmentMeters < point.accuracy) return 0;

  return clampSpeed((segmentMeters / (elapsedMs / 1000)) * 3.6);
}

/** 走行データから平均速度 (km/h) を求める。 */
function averageSpeedKmh(distanceMeters: number, durationMs: number): number {
  if (durationMs <= 0) return 0;
  return clampSpeed((distanceMeters / (durationMs / 1000)) * 3.6);
}

/**
 * 1 件の測位を適用して、次の状態を返す。
 *
 * 状態遷移は次の 4 つ。
 *
 * 1. 6.5km/h 以上が 10 秒続いたら記録を始める
 * 2. 記録中は距離・最高速度・獲得標高を積算する
 * 3. 6km/h 未満 (静止・徒歩) が 90 秒続いたら記録を終了する
 * 4. 38km/h 以上が 15 秒続いたら「車・電車移動」と判定して
 *    自動停止し、履歴へは保存しない (除外)
 *
 * 副作用はないので、バックグラウンドタスクと画面上のどちらから呼んでも同じ結果になる。
 */
export function applyRidePoint(
  state: RideRecorderState,
  point: RideTrackPoint,
): RideRecorderEvent {
  const previous = state.lastPoint;
  const speedKmh = estimateRideSpeedKmh(previous, point);

  // ------------------------------------------------------------------
  // 記録していないあいだ: 走行開始の継続時間を数える
  // ------------------------------------------------------------------
  if (!state.recording || !state.ride) {
    // 6.5km/h 以上が続いた最初の時刻だけ保持する。
    // 速度が一度でも 6.5km/h を下回ったら、連続記録は途切れたものとして戻す。
    const movingSince =
      speedKmh >= RECORDING_START_SPEED_KMH
        ? (state.movingSince ?? point.timestamp)
        : null;

    const heldMs = movingSince != null ? point.timestamp - movingSince : 0;

    if (movingSince != null && heldMs >= RECORDING_START_HOLD_MS) {
      // 10 秒続けて走っていたので、記録を始める。
      return {
        state: {
          recording: true,
          lastPoint: point,
          movingSince: null,
          lowSpeedStartTime: null,
          fastSince: null,
          ride: {
            startedAt: point.timestamp,
            distanceMeters: 0,
            movingMs: 0,
            maxSpeedKmh: speedKmh,
            elevationGainMeters: 0,
            lastElevation: point.elevation,
          },
        },
        started: true,
        finished: false,
        completed: null,
        speedKmh,
        appendPoint: true,
      };
    }

    return {
      state: { ...state, lastPoint: point, movingSince, fastSince: null },
      started: false,
      finished: false,
      completed: null,
      speedKmh,
      appendPoint: false,
    };
  }

  // ------------------------------------------------------------------
  // 記録中: 走行データを積算する
  // ------------------------------------------------------------------
  const ride = state.ride;
  let distanceMeters = ride.distanceMeters;
  // 旧形式の active.json (movingMs 無し) で再開したときの保険。
  let movingMs = ride.movingMs ?? 0;
  let maxSpeedKmh = Math.max(ride.maxSpeedKmh, speedKmh);
  let elevationGainMeters = ride.elevationGainMeters;
  let lastElevation = ride.lastElevation;

  // 区間距離を加算する。
  if (previous) {
    const elapsedMs = point.timestamp - previous.timestamp;
    const segmentMeters = haversine(previous, point);
    const plausible =
      elapsedMs > 0 &&
      elapsedMs <= MAX_RIDE_GAP_MS &&
      segmentMeters <= MAX_RIDE_SEGMENT_METERS;

    // 停止中の GPS ノイズは距離に加算しない。
    if (plausible && speedKmh >= RIDE_MIN_DISTANCE_SPEED_KMH) {
      distanceMeters += segmentMeters;
    }

    // 正味走行時間。オートポーズ相当 (3km/h 未満) の区間は除く。
    if (plausible && speedKmh >= RIDE_MOVING_SPEED_KMH) {
      movingMs += elapsedMs;
    }
  }

  // 獲得標高。2m 以上の差で判定するヒステリシス方式。
  if (point.elevation != null) {
    if (lastElevation == null) {
      lastElevation = point.elevation;
    } else if (point.elevation > lastElevation + RIDE_ELEVATION_THRESHOLD_METERS) {
      elevationGainMeters += point.elevation - lastElevation;
      lastElevation = point.elevation;
    } else if (point.elevation < lastElevation - RIDE_ELEVATION_THRESHOLD_METERS) {
      // 下ったぶんは獲得標高に数えない (基準だけを下げる)。
      lastElevation = point.elevation;
    }
  }

  // 終了判定。
  //
  // 低速 (6km/h 未満 = 静止も徒歩も) の状態が 90 秒続いたら記録を終える。
  //
  // 低速になり始めた時刻 (`lowSpeedStartTime`) はレコーダ状態として保持する。
  // バックグラウンドタスクや画面再レンダリングでタイマーが
  // リセットされないためで、この値は `active.json` へも保存される。
  // 待ち時間は 6km/h 以上に戻ったときだけリセットするので、
  // ゆっくり歩きながら移動しているあいだも待ち時間は積み上がる。
  let lowSpeedStartTime = state.lowSpeedStartTime;
  let finished = false;
  let completed: CompletedRide | null = null;

  // 車・電車級の速度 (38km/h 以上) の連続観測を数える。
  // 15 秒続いた時点で「車・電車移動」とみなし、記録を終えて履歴から除外する。
  let fastSince = speedKmh >= VEHICLE_SPEED_KMH ? (state.fastSince ?? point.timestamp) : null;
  const vehicleExcluded =
    fastSince != null && point.timestamp - fastSince >= VEHICLE_HOLD_MS;
  if (vehicleExcluded) {
    finished = true;
  }

  if (speedKmh < RECORDING_STOP_SPEED_KMH) {
    const since = lowSpeedStartTime ?? point.timestamp;
    lowSpeedStartTime = since;

    if (point.timestamp - since >= RECORDING_STOP_HOLD_MS) {
      finished = true;
      const durationMs = Math.max(0, point.timestamp - ride.startedAt);
      completed = {
        startedAt: ride.startedAt,
        endedAt: point.timestamp,
        distanceMeters,
        durationMs,
        movingMs,
        averageSpeedKmh: averageSpeedKmh(distanceMeters, movingMs > 0 ? movingMs : durationMs),
        maxSpeedKmh,
        elevationGainMeters,
      };
    }
  } else {
    // 6km/h 以上に復帰した。
    lowSpeedStartTime = null;
  }

  if (finished) {
    return {
      state: {
        recording: false,
        lastPoint: point,
        movingSince: null,
        lowSpeedStartTime: null,
        fastSince: null,
        ride: null,
      },
      started: false,
      finished: true,
      completed: vehicleExcluded
        ? {
            startedAt: ride.startedAt,
            endedAt: point.timestamp,
            distanceMeters,
            durationMs: Math.max(0, point.timestamp - ride.startedAt),
            movingMs,
            averageSpeedKmh: averageSpeedKmh(distanceMeters, movingMs),
            maxSpeedKmh,
            elevationGainMeters,
            excludedByVehicle: true,
          }
        : completed,
      speedKmh,
      appendPoint: true,
    };
  }

  return {
    state: {
      recording: true,
      lastPoint: point,
      movingSince: null,
      lowSpeedStartTime,
      fastSince,
      ride: {
        startedAt: ride.startedAt,
        distanceMeters,
        movingMs,
        maxSpeedKmh,
        elevationGainMeters,
        lastElevation,
      },
    },
    started: false,
    finished: false,
    completed: null,
    speedKmh,
    appendPoint: true,
  };
}

/**
 * 手動で記録を終了したときの走行データを作る。
 *
 * 記録中でないときは null を返す。
 */
export function manualStopRide(
  state: RideRecorderState,
  endedAt: number,
): CompletedRide | null {
  if (!state.recording || !state.ride) return null;

  const ride = state.ride;
  const durationMs = Math.max(0, endedAt - ride.startedAt);

  return {
    startedAt: ride.startedAt,
    endedAt,
    distanceMeters: ride.distanceMeters,
    durationMs,
    movingMs: ride.movingMs,
    averageSpeedKmh: averageSpeedKmh(
      ride.distanceMeters,
      ride.movingMs > 0 ? ride.movingMs : durationMs,
    ),
    maxSpeedKmh: ride.maxSpeedKmh,
    elevationGainMeters: ride.elevationGainMeters,
  };
}

/**
 * 低速状態 (6km/h 未満) が 90 秒以上続いたかの判定。
 *
 * 低速になり始めた時刻 (`lowSpeedStartTime`) は
 * レコーダ状態として保持しているため、バックグラウンドタスクでも
 * 画面再レンダリングでも途切れない。
 *
 * 測位が届かなくなったときでも、この判定を定期実行すれば
 * 確実に記録を終了できる。
 */
export function shouldAutoStopRide(
  state: RideRecorderState,
  now: number,
): boolean {
  if (!state.recording || !state.ride) return false;
  if (state.lowSpeedStartTime == null) return false;

  return now - state.lowSpeedStartTime >= RECORDING_STOP_HOLD_MS;
}

/**
 * 記録中にアプリが閉じられていた場合の判定。
 *
 * - 低速 (6km/h 未満) が 90 秒続いているなら記録は終了扱い
 * - 最後の測位から 5 分も更新が無いなら記録は事実上終了しているので保存してよい
 */
export function shouldFinalizeStaleRide(
  state: RideRecorderState,
  now: number,
): boolean {
  if (!state.recording || !state.ride) return false;

  if (shouldAutoStopRide(state, now)) return true;

  const last = state.lastPoint;
  if (!last) return true;

  return now - last.timestamp >= RECORDING_STALE_HOLD_MS;
}
