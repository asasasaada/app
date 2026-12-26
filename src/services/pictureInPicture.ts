import { Platform } from 'react-native';
import PipMode from '../../modules/pip-mode/src/PipModeModule';

/**
 * ピクチャーインピクチャー (PiP) への移行。
 *
 * Android 12 (API 31) 以降で使える。
 * `AndroidManifest.xml` の MainActivity には
 * `android:supportsPictureInPicture="true"` が設定されている
 * (`modules/pip-mode/app.plugin.js` が担当)。
 *
 * ```ts
 * await enterPictureInPictureMode();
 * ```
 */

/** この端末が PiP に対応しているか。 */
export function isPictureInPictureSupported(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return PipMode?.isSupported() ?? false;
  } catch {
    return false;
  }
}

/**
 * 現在の画面を小窓 (PiP) へ移行する。
 *
 * @param aspectRatio 小窓の画面比 (横/縦)。省略時は 16:10 (ナビの
 * 「地図 + 上部ピル」が収まりやすい比)。
 * @returns 移行できたか。
 */
export async function enterPictureInPictureMode(
  aspectRatio?: number,
): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return (await PipMode?.enterPictureInPictureMode(aspectRatio)) ?? false;
  } catch {
    return false;
  }
}

/**
 * ネイティブ側から通知される「いま小窓表示中か」を購読する。
 *
 * `onPipModeChanged` イベントは Android 12 以降の実機でのみ届く。
 * 対応していない環境 (Web / iOS / Expo Go) では解除関数を返すだけ。
 *
 * @returns 購読を解除する関数。
 */
export function subscribePictureInPictureMode(
  onChange: (isInPictureInPictureMode: boolean) => void,
): () => void {
  if (Platform.OS !== 'android' || !PipMode) return () => undefined;
  try {
    const subscription = PipMode.addListener('onPipModeChanged', (event) => {
      onChange(event.isInPictureInPictureMode);
    });
    return () => subscription.remove();
  } catch {
    return () => undefined;
  }
}

/** ネイティブ側の現在状態を 1 回取得する (取得できない環境では false)。 */
export function isPictureInPictureModeActive(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return PipMode?.isInPictureInPictureMode() ?? false;
  } catch {
    return false;
  }
}
