import type { LocationObject } from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { ingestRideLocation, RIDE_TASK_NAME } from './rideRecording';
import { observeForSignalStops } from './signalSpots';

/**
 * バックグラウンドの位置情報タスク。
 *
 * `TaskManager.defineTask` はモジュールのトップレベルで呼ぶ必要がある
 * (関数の中やコンポーネントの中では登録できない)。
 * なので、このファイルはアプリの起動時に必ず読み込む。
 */

/**
 * タスクへ渡された測位を処理する。
 *
 *  Positions は配列で届くが、端末や SDK の差で 1 件だけになることもあるため、
 *  どちらの形でも同じ関数へ渡せるようにしておく。
 */
async function handleLocations(locations: LocationObject[]): Promise<void> {
  for (const location of locations) {
    await ingestRideLocation(location);
    // バックグラウンド中も信号待ちスポットを学習する
    // (フォアグラウンドの applyLocation と同じ判定機を使い二重計上しない)。
    await observeForSignalStops({
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      speed: location.coords.speed,
      timestamp: location.timestamp ?? Date.now(),
    });
  }
}

// バックグラウンドで位置情報を受け取る。
TaskManager.defineTask(RIDE_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn('[RideBackgroundTask] 位置情報の取得に失敗しました', error);
    return;
  }

  if (!data) return;

  const payload = data as {
    locations?: LocationObject[];
    coords?: LocationObject['coords'];
  };

  if (Array.isArray(payload.locations)) {
    await handleLocations(payload.locations);
    return;
  }

  // 1 件だけ (& locations なし) で届いた場合。
  if (payload.coords) {
    await handleLocations([payload as unknown as LocationObject]);
  }
});
