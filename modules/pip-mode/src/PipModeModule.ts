import { NativeModule, requireOptionalNativeModule } from 'expo';

/**
 * ピクチャーインピクチャー (PiP) のネイティブモジュール。
 *
 * Android 12 (API 31) 以降で使える。Expo Go や iOS などでは `null` になる。
 */
declare class PipModeModule extends NativeModule {
  /** この端末が PiP に対応しているか。 */
  isSupported(): boolean;
  /** いま小窓 (PiP) 表示中かどうか。 */
  isInPictureInPictureMode(): boolean;
  /**
   * 小窓への移行・復帰を通知するイベント。
   * `event.isInPictureInPictureMode` が現在の状態。
   */
  addListener(
    eventName: 'onPipModeChanged',
    listener: (event: { isInPictureInPictureMode: boolean }) => void,
  ): { remove: () => void };
  /**
   * 小窓モードへ移行する。
   *
   * @param aspectRatio 小窓の画面比 (横/縦)。省略時は 16:9。
   * @returns 移行できたか。
   */
  enterPictureInPictureMode(aspectRatio?: number): Promise<boolean>;
}

export default requireOptionalNativeModule<PipModeModule>('PipMode');
