/**
 * 地図カメラの回転角 (degrees, 0 = 北) を React state の外で共有するストア。
 *
 * `onRegionIsChanging` はカメラが動いているあいだ毎フレーム届く。
 * 回転角を React state (`useState`) で持つと、地図を回すたびに
 * 全画面地図コンポーネント (`MapCanvas`, 数千行のツリー) が
 * 毎フレーム再レンダリングされて指の操作に引っかかっていた。
 *
 * そこで回転角はこのモジュール変数に置き、必要なごく小さい
 * コンポーネント (現在地マーカー) だけが `useSyncExternalStore`
 * で購読する。書き込み (`setCameraHeading`) は再レンダリングを
 * 一切引き起こさない。
 *
 * 値の意味は以前 MapCanvas の state だった `mapHeading` と同じ。
 */

/** 現在の地図の回転角 (degrees, 0 = 北)。 */
let cameraHeading = 0;

const listeners = new Set<() => void>();

/** 現在の地図の回転角を返す (`useSyncExternalStore` の getSnapshot 用)。 */
export function getCameraHeading(): number {
  return cameraHeading;
}

/** 地図の回転角の変更を購読する (`useSyncExternalStore` の subscribe 用)。 */
export function subscribeCameraHeading(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 地図の回転角を更新する。
 *
 * 前回と同じ値 (1 度未満の誤差を含む) のときは通知しないので、
 * `onRegionIsChanging` から毎フレーム呼んでも購読側が
 * 必要なときしか再レンダリングしない。
 *
 * @param heading 新しい回転角 (degrees, 0 = 北)。
 */
export function setCameraHeading(heading: number): void {
  if (!Number.isFinite(heading)) return;
  const normalized = ((heading % 360) + 360) % 360;
  // 1 度未満の変化は無視する (無駄な再描画を避ける)。
  const delta = Math.abs(((normalized - cameraHeading + 540) % 360) - 180);
  if (delta < 1) return;

  cameraHeading = normalized;
  for (const listener of listeners) {
    listener();
  }
}

/** 地図の回転角を 0 (北) に戻す。テーマ変更で地図を作り直すときに使う。 */
export function resetCameraHeading(): void {
  cameraHeading = 0;
  for (const listener of listeners) {
    listener();
  }
}
