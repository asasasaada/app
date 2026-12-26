/**
 * `expo-location` の Web 版ラッパー。
 *
 * フォアグラウンドの測位 (getCurrentPositionAsync / watchPositionAsync /
 * watchHeadingAsync など) はブラウザの Geolocation API で動くので、
 * 本物のモジュールをそのまま再エクスポートする。
 *
 * ただし **バックグラウンド位置情報まわりだけは Web に実装が無く**、
 * 呼ぶと `hasStartedLocationUpdatesAsync is not a function` になる。
 * (rideRecording の try/catch 内とはいえ、毎回警告が出る)
 * そこで安全なスタブへ差し替える。走行記録は Web では
 * watchPositionAsync 経由 (フォアグラウンドのみ) で動く。
 *
 * Android ではこのファイルは使われない (metro.config.js の
 * resolveRequest が Web プラットフォームのときだけ差し替える)。
 */

/* eslint-disable import/export */
// 「複数エクスポート」になるのは意図的: `export *` で本物を再エクスポートした上で
// 下のスタブで上書きしている (ES モジュールの仕様上、明示的な export が優先される)。
export * from 'expo-location';

const WEB_UNSUPPORTED_MESSAGE =
  '[LocationWeb] バックグラウンドの位置情報監視は Web では使えません (フォアグラウンド測位のみ動きます)';

/** Web では常に「未開始」。 */
export async function hasStartedLocationUpdatesAsync(_taskName: string): Promise<boolean> {
  return false;
}

/** Web では何もしない (フォアグラウンドの watchPositionAsync で代替される)。 */
export async function startLocationUpdatesAsync(
  _taskName: string,
  _options?: Record<string, unknown>,
): Promise<void> {
  console.info(WEB_UNSUPPORTED_MESSAGE);
}

/** Web では何もしない。 */
export async function stopLocationUpdatesAsync(_taskName: string): Promise<void> {
  // 何もしない (開始していないため)。
}

// --- ジオフェンシング (Web 非対応・同じ理由でスタブ) -------------------------

