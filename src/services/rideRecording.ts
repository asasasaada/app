import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { WATCH_POSITION_DISTANCE_M, WATCH_POSITION_INTERVAL_MS } from '../config';
import { getSurfaceRoughness } from './sensorFusion';
import { useAppStore } from '../store/useAppStore';
import type { RideLog, RideSummary, RideTrackPoint } from '../types';
import {
  applyRidePoint,
  initialRideRecorderState,
  manualStopRide,
  shouldAutoStopRide,
  shouldFinalizeStaleRide,
  type CompletedRide,
  type RideRecorderState,
} from '../utils/rideRecorder';
import {
  appendActiveTrackPoint,
  clearActiveState,
  loadActiveState,
  loadRideIndex,
  readActiveTrackPoints,
  saveActiveState,
  saveRide,
  saveRideIndex,
} from './rideStorage';
import { onRideCompletedForEta } from './personalEtaEngine';

/**
 * 自動走行レコーディングの実行部分。
 *
 * 画面表示の状態 (ストア) とは独立にこのサービス内で動かし、
 * 状態をファイルへ保存するので、
 * アプリがバックグラウンドへ落ちても記録は続く。
 */

/** バックグラウンド位置情報タスクの名前。 */
export const RIDE_TASK_NAME = 'personalnav-ride-recording';

/** Android 通知チャンネルの ID。 */
const RECORDING_CHANNEL_ID = 'ride-recording';

/** 記録中の通知の見出し。 */
const RECORDING_NOTIFICATION_TITLE = '🚴 走行を記録中...';

/** 位置情報サービスの通知 (バックグラウンド動作に必須)。 */
const FOREGROUND_NOTIFICATION_TITLE = 'VeloMap — 走行記録の監視中';
const FOREGROUND_NOTIFICATION_BODY = '移動すると自動で走行を記録します';

/** 記録状態の変化を購読する関数の型。 */
type RideStateListener = (state: RideRecorderState) => void;

/** 購読中のリスナー。 */
const listeners = new Set<RideStateListener>();

/** レコーダの状態のキャッシュ。 */
let cachedState: RideRecorderState | null = null;

/** 記録済みトレックの点数。 */
let cachedPointCount = 0;

/** 「走行を記録中」通知の識別子。 */
let cachedNotificationId: string | null = null;

/**
 * 記録を始めたときのルート名 (ナビ中の目的地名)。
 *
 * `completeRide` へ渡して RideLog.routeName として保存する。
 * 記録中にアプリが落ちて復帰したときは失われる (null になる) が、
 * 履歴では日付表示にフォールバックするので問題ない。
 */
let cachedRouteName: string | null = null;

/**
 * 処理の直列化用のキュー。
 *
 * 同じファイルへ同時に書き込まないように、測位ごとの処理を順番に流す。
 */
let queue: Promise<unknown> = Promise.resolve();

/**
 * 自動終了を確認する間隔 (ms)。
 *
 * 低速 (6km/h 未満) が 90 秒続いたら記録を終えるが、
 * その判定は「低速になり始めた時刻 (lowSpeedStartTime)」から
 * 実時間で行う。測位が途切れても確実に終了できるよう、
 * タイマーでも同じ判定を繰り返す。
 */
const AUTO_STOP_CHECK_INTERVAL_MS = 5_000;

/** 自動終了を確認するタイマー。 */
let autoStopTimer: ReturnType<typeof setInterval> | null = null;

/** 処理を直列化して実行する。 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** 記録状態の変化を通知する。 */
function emit(state: RideRecorderState): void {
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      // 購読側の例外で記録を止めない。
    }
  }
}

/** 記録状態の変化を購読する。戻り値を呼ぶと購読を解除する。 */
export function subscribeRideState(listener: RideStateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 測位をトラック点へ変換する。 */
function toTrackPoint(location: Location.LocationObject): RideTrackPoint {
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    timestamp: location.timestamp ?? Date.now(),
    speed: typeof location.coords.speed === 'number' ? location.coords.speed : null,
    elevation: typeof location.coords.altitude === 'number' ? location.coords.altitude : null,
    accuracy: typeof location.coords.accuracy === 'number' ? location.coords.accuracy : null,
    // センサー融合エンジンが動いていれば路面荒れスコアを添える
    // (待機中 / センサー無し環境では 0 = 滑らか扱い)。
    roughness: getSurfaceRoughness(),
  };
}

/**
 * 保存済みの状態を現在の形へ移行する。
 *
 * 低速開始タイムスタンプのフィールド名が `stillSince` から
 * `lowSpeedStartTime` へ変更されたため、古いファイルを読むときは
 * 値を引き継ぐ。
 */
function migratePersistedState(state: RideRecorderState): RideRecorderState {
  const legacy = state as RideRecorderState & { stillSince?: number | null };

  const lowSpeedStartTime =
    typeof state.lowSpeedStartTime === 'number'
      ? state.lowSpeedStartTime
      : typeof legacy.stillSince === 'number'
        ? legacy.stillSince
        : null;

  return {
    recording: state.recording === true,
    lastPoint: state.lastPoint ?? null,
    movingSince: typeof state.movingSince === 'number' ? state.movingSince : null,
    lowSpeedStartTime,
    // 旧形式 (fastSince 無し) の続きから再開するときの保険。
    fastSince: typeof state.fastSince === 'number' ? state.fastSince : null,
    ride:
      state.ride != null
        ? {
            startedAt: state.ride.startedAt,
            distanceMeters: state.ride.distanceMeters,
            // 旧形式 (movingMs 無し) の続きから再開するときの保険。
            movingMs: typeof state.ride.movingMs === 'number' ? state.ride.movingMs : 0,
            maxSpeedKmh: state.ride.maxSpeedKmh,
            elevationGainMeters: state.ride.elevationGainMeters,
            lastElevation: state.ride.lastElevation,
          }
        : null,
  };
}

/** キャッシュが空なら、保存済みの状態を読み込む。 */
async function ensureStateLoaded(): Promise<RideRecorderState> {
  if (cachedState) return cachedState;

  const persisted = await loadActiveState();
  if (persisted) {
    cachedState = migratePersistedState(persisted.state);
    cachedPointCount = persisted.pointCount;
    cachedNotificationId = persisted.notificationId;
  } else {
    cachedState = initialRideRecorderState();
    cachedPointCount = 0;
    cachedNotificationId = null;
  }

  return cachedState;
}

/** 記録中の状態をファイルへ保存する。 */
async function persistState(state: RideRecorderState): Promise<void> {
  cachedState = state;
  await saveActiveState({
    state,
    pointCount: cachedPointCount,
    notificationId: cachedNotificationId,
  });
}

/** Android の通知チャンネルを用意する。 */
async function ensureNotificationChannel(): Promise<void> {
  try {
    await Notifications.setNotificationChannelAsync(RECORDING_CHANNEL_ID, {
      name: '走行記録',
      // `AndroidImportance` は `export *` 経由で公開されているため、
      // eslint の import/namespace が解決できない。
      // eslint-disable-next-line import/namespace
      importance: Notifications.AndroidImportance.LOW,
      vibrationPattern: [0],
      lightColor: '#DC2626',
      showBadge: false,
    });
  } catch (error) {
    console.warn('[RideRecording] 通知チャンネルの作成に失敗しました', error);
  }
}

/** 「走行を記録中」通知を出す。 */
async function showRecordingNotification(): Promise<string | null> {
  try {
    await ensureNotificationChannel();
    return await Notifications.scheduleNotificationAsync({
      content: {
        title: RECORDING_NOTIFICATION_TITLE,
        body: '移動を記録しています',
        color: '#DC2626',
        data: { kind: 'ride-recording' },
      },
      // trigger に channelId だけを渡すと、即時表示しつつ
      // Android の指定チャンネルを使う。
      trigger: { channelId: RECORDING_CHANNEL_ID },
    });
  } catch (error) {
    console.warn('[RideRecording] 通知を表示できませんでした', error);
    return null;
  }
}

/** 「走行を記録中」通知を消す。 */
async function hideRecordingNotification(notificationId: string | null): Promise<void> {
  if (!notificationId) return;
  try {
    await Notifications.dismissNotificationAsync(notificationId);
  } catch (error) {
    console.warn('[RideRecording] 通知を消せませんでした', error);
  }
}

/** 走行記録を要約 (RideSummary) の形へ変換する。 */
function toSummary(ride: RideLog): RideSummary {
  const { track: _track, ...summary } = ride;
  return summary;
}

/**
 * 極短距離の誤記録を除外するしきい値。
 *
 * 総距離 200m 未満、または正味走行時間 60 秒未満の移動は
 * 「布団と玄関の間の移動」のような誤検知として破棄する。
 */
const MIN_SAVE_DISTANCE_METERS = 200;
const MIN_SAVE_MOVING_MS = 60_000;

/**
 * 記録を終えて保存する。
 *
 * 座標トラックを読み込み、走行記録 1 件として保存し、
 * インデックスへ追加する。
 *
 * 総距離 200m 未満 または 正味走行時間 60 秒未満の極短い移動は
 * 誤記録として破棄する (履歴を汚さない)。デモ走行はそもそも
 * `ingestRideLocation` の冒頭で除外されるので保存されない。
 */
async function completeRide(
  completed: CompletedRide,
  routeName: string | null,
): Promise<void> {
  const track = await readActiveTrackPoints();
  const id = `ride-${completed.startedAt}`;

  // 車・電車移動 (38km/h 以上が 15 秒連続) と判定された走行は履歴へ保存しない。
  if (completed.excludedByVehicle === true) {
    console.info(
      '[RideRecording] 車・電車移動と判定したため記録を除外しました ' +
        `(${Math.round(completed.distanceMeters)}m / 最高 ${Math.round(completed.maxSpeedKmh)}km/h)`,
    );
    await clearActiveState();
    cachedState = initialRideRecorderState();
    cachedPointCount = 0;
    stopAutoStopWatchdog();
    await hideRecordingNotification(cachedNotificationId);
    cachedNotificationId = null;
    return;
  }

  if (
    completed.distanceMeters < MIN_SAVE_DISTANCE_METERS ||
    completed.movingMs < MIN_SAVE_MOVING_MS
  ) {
    console.info(
      `[RideRecording] 極短距離のため記録を破棄しました ` +
        `(${Math.round(completed.distanceMeters)}m / ${Math.round(completed.movingMs / 1000)}s)`,
    );
    await clearActiveState();
    cachedState = initialRideRecorderState();
    cachedPointCount = 0;
    stopAutoStopWatchdog();
    await hideRecordingNotification(cachedNotificationId);
    cachedNotificationId = null;
    return;
  }

  const ride: RideLog = {
    id,
    startedAt: completed.startedAt,
    endedAt: completed.endedAt,
    distanceMeters: completed.distanceMeters,
    durationMs: completed.durationMs,
    movingMs: completed.movingMs,
    averageSpeedKmh: completed.averageSpeedKmh,
    maxSpeedKmh: completed.maxSpeedKmh,
    elevationGainMeters: completed.elevationGainMeters,
    routeName,
    // 保存時点の移動手段を記録する (一覧バッジ / カロリー / 色分け用)。
    travelMode: useAppStore.getState().travelMode,
    track,
  };

  await saveRide(ride);

  // インデックスを更新する (同じ記録は先頭へ移動)。
  const index = await loadRideIndex();
  await saveRideIndex([
    toSummary(ride),
    ...index.filter((item) => item.id !== id),
  ]);

  // パーソナル ETA (脚力学習): 新しい走行ログで学習し直す (裏で静かに)。
  onRideCompletedForEta();

  await clearActiveState();
  cachedState = initialRideRecorderState();
  cachedPointCount = 0;

  // 記録が終わったので、自動終了を確認するタイマーを止める。
  stopAutoStopWatchdog();

  await hideRecordingNotification(cachedNotificationId);
  cachedNotificationId = null;
}

/**
 * 低速 (6km/h 未満) が 90 秒続いたら、記録を終了して保存する。
 *
 * 判定に使うのは「低速になり始めた時刻 (lowSpeedStartTime)」と
 * 現在時刻の差なので、バックグラウンドタスクや画面再レンダリングで
 * タイマーがリセットされても終了は確実。
 *
 * 測位が届かないあいだ (トンネルや屋内で止まっているとき) にも
 * タイマーから呼ばれるため、記録が放置されたままにならない。
 */
async function finalizeAutoStopIfDue(): Promise<boolean> {
  return enqueue(async () => {
    // デモ走行 (ルートプレビュー再生) 中は実走の記録を凍結する。
    // (静止している実 GPS で本物の走行が「90 秒低速」扱いになって
    //  勝手に終了・保存されるのを防ぐ。デモ終了後に再開する)
    if (isDemoRideExcluded()) return false;
    const state = await ensureStateLoaded();
    if (!shouldAutoStopRide(state, Date.now())) return false;

    const completed = manualStopRide(state, Date.now());
    if (!completed) return false;

    await completeRide(completed, cachedRouteName);
    cachedRouteName = null;
    emit(cachedState ?? initialRideRecorderState());
    return true;
  });
}

/** 自動終了を確認するタイマーを動かす。 */
function ensureAutoStopWatchdog(): void {
  if (autoStopTimer) return;

  autoStopTimer = setInterval(() => {
    void finalizeAutoStopIfDue();
  }, AUTO_STOP_CHECK_INTERVAL_MS);
}

/** 自動終了を確認するタイマーを止める。 */
function stopAutoStopWatchdog(): void {
  if (!autoStopTimer) return;
  clearInterval(autoStopTimer);
  autoStopTimer = null;
}

/**
 * デモ走行 (シミュレーション) 中かどうか。
 *
 * デモ走行のあいだは走行記録へ一切書き込まない
 * (距離・時間・最高速度・平均速度・トレックの座標を保存しない)。
 * バックグラウンドタスクは実測 GPS を受け取るため、
 * 室内でのデモ中は「実測は静止したまま」になり、
 * 放置すると本物の走行記録が汚れたり自動終了したりする。
 */
function isDemoRideExcluded(): boolean {
  try {
    // 遅延 import を使わず直接参照する (store はプラットフォーム共通)。
    return useAppStore.getState().isDemoMode;
  } catch {
    return false;
  }
}

/**
 * 1 件の測位を処理する。
 *
 * バックグラウンドタスクから呼ばれる。
 * 記録の開始・終了の判定と、ファイルへの保存まで行う。
 */
export async function ingestRideLocation(
  location: Location.LocationObject,
): Promise<void> {
  // デモ走行中は何も記録しない (実走データの退避・復元は
  // サイクルコンピュータ側 `useCycleStore.stashForDemo()` が行う)。
  if (isDemoRideExcluded()) return;
  await enqueue(async () => {
    if (isDemoRideExcluded()) return;
    const state = await ensureStateLoaded();
    const point = toTrackPoint(location);
    const event = applyRidePoint(state, point);

    if (event.appendPoint) {
      await appendActiveTrackPoint(point);
      cachedPointCount += 1;
    }

    if (event.started) {
      // 記録を開始したので通知を出す。
      // ナビ中なら目的地 (ルート名) を記録しておき、履歴に表示する。
      cachedRouteName = useAppStore.getState().destination?.name ?? null;
      cachedNotificationId = await showRecordingNotification();
      ensureAutoStopWatchdog();
    }

    if (event.finished && event.completed) {
      await completeRide(event.completed, cachedRouteName);
      cachedRouteName = null;
      emit(cachedState ?? initialRideRecorderState());
      stopAutoStopWatchdog();
      return;
    }

    await persistState(event.state);
    emit(event.state);
  });
}

/**
 * 手動で記録を終了して保存する。
 *
 * 記録中でないときは false を返す。
 */
export async function stopRideRecording(): Promise<boolean> {
  return enqueue(async () => {
    const state = await ensureStateLoaded();
    const completed = manualStopRide(state, Date.now());
    if (!completed) return false;

    await completeRide(completed, cachedRouteName);
    cachedRouteName = null;
    emit(cachedState ?? initialRideRecorderState());
    return true;
  });
}

/**
 * 保存済みの記録状態を読み込んで、ストアへ反映する。
 *
 * アプリを開き直したあとに呼ぶ。
 * 記録中にアプリが閉じられていた場合は、停止判定の時間を超えていれば
 * 記録を終了として保存する。
 */
export async function restoreRideState(): Promise<RideRecorderState> {
  return enqueue(async () => {
    const state = await ensureStateLoaded();

    if (shouldFinalizeStaleRide(state, Date.now())) {
      const completed = manualStopRide(state, Date.now());
      if (completed) {
        await completeRide(completed, cachedRouteName);
        cachedRouteName = null;
        return cachedState ?? initialRideRecorderState();
      }
    }

    // 記録中なのに通知が無いとき (通知を消された等) は出し直す。
    if (state.recording && !cachedNotificationId) {
      cachedNotificationId = await showRecordingNotification();
      await persistState(state);
    }

    // 記録中であれば、低速 90 秒の自動終了を確認するタイマーを動かす。
    if (state.recording) {
      ensureAutoStopWatchdog();
    }

    emit(state);
    return state;
  });
}

/** バックグラウンドの位置情報監視を開始する。 */
export async function startRideMonitoring(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(RIDE_TASK_NAME);
    if (started) return;

    await Location.startLocationUpdatesAsync(RIDE_TASK_NAME, {
      // 走行判定の速度が正確になるように、測位精度を優先する。
      accuracy: Location.Accuracy.BestForNavigation,
      distanceInterval: WATCH_POSITION_DISTANCE_M,
      timeInterval: WATCH_POSITION_INTERVAL_MS,
      // iOS: 走行記録であることをシステムに伝えて、バックグラウンド更新を継続させる。
      activityType: Location.ActivityType.Fitness,
      // Android 14 以降は位置情報のフォアグラウンドサービスに通知が要る。
      foregroundService: {
        notificationTitle: FOREGROUND_NOTIFICATION_TITLE,
        notificationBody: FOREGROUND_NOTIFICATION_BODY,
        notificationColor: '#007AFF',
      },
      showsBackgroundLocationIndicator: false,
      pausesUpdatesAutomatically: false,
    });

  } catch (error) {
    console.warn('[RideRecording] 位置情報の監視を開始できませんでした', error);
  }
}

/** バックグラウンドの位置情報監視を止める。 */
export async function stopRideMonitoring(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(RIDE_TASK_NAME);
    if (!started) return;

    await Location.stopLocationUpdatesAsync(RIDE_TASK_NAME);
  } catch (error) {
    console.warn('[RideRecording] 位置情報の監視を停止できませんでした', error);
  }
}

/** 位置情報の権限状態。 */
export type RidePermissionState = 'unknown' | 'foreground' | 'background' | 'denied';

/** 現在の位置情報の権限状態を読む。 */
export async function getRidePermissionStateAsync(): Promise<RidePermissionState> {
  try {
    const foreground = await Location.getForegroundPermissionsAsync();
    if (foreground.status !== Location.PermissionStatus.GRANTED) return 'denied';

    const background = await Location.getBackgroundPermissionsAsync();
    if (background.status === Location.PermissionStatus.GRANTED) return 'background';

    return 'foreground';
  } catch {
    return 'unknown';
  }
}

/**
 * 位置情報の権限 (フォアグラウンド) だけをリクエストする。
 *
 * バックグラウンド権限を要求すると Android 11 以降はシステムの設定画面が開くため、
 * 案内を挟みたい場合はこの関数と
 * `requestRideBackgroundPermissionAsync` を分けて呼ぶ。
 */
export async function requestRideForegroundPermissionAsync(): Promise<boolean> {
  try {
    const foreground = await Location.requestForegroundPermissionsAsync();
    return foreground.status === Location.PermissionStatus.GRANTED;
  } catch {
    return false;
  }
}

/**
 * 位置情報のバックグラウンド権限をリクエストする。
 *
 * Android 11 以降は「位置情報の設定画面」が開き、
 * ユーザーが「常に許可」を選ぶまで結果は返りません。
 */
export async function requestRideBackgroundPermissionAsync(): Promise<RidePermissionState> {
  try {
    const background = await Location.requestBackgroundPermissionsAsync();
    if (background.status === Location.PermissionStatus.GRANTED) return 'background';
    return 'foreground';
  } catch {
    return 'unknown';
  }
}

/** 通知の権限をリクエストする (Android 13 以降で必要)。 */
export async function requestNotificationPermissionAsync(): Promise<boolean> {
  try {
    const status = await Notifications.requestPermissionsAsync();
    return status.granted;
  } catch {
    return false;
  }
}

