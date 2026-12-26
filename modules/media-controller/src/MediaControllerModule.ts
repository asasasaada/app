import { NativeModule, requireOptionalNativeModule } from 'expo';
import type { ExternalPlaybackInfo, MediaCommand } from './MediaController.types';

/**
 * 外部メディア制御 (Spotify など) のネイティブモジュール。
 *
 * Android 専用。Expo Go や iOS などでは `null` になる。
 */
declare class MediaControllerModule extends NativeModule {
  /** メディアキー操作が利用できるか。 */
  isSupported(): boolean;
  /** メディアキーを 1 回送る。未知の操作名なら `false`。 */
  dispatchMediaKey(command: MediaCommand): boolean;
  /**
   * 外部メディアアプリの再生状態を取得する。
   *
   * 自アプリのセッションは除外される。
   * 権限が無い / 誰も再生していないときは空のマップになる。
   */
  getExternalPlayback(): Partial<ExternalPlaybackInfo>;
  /**
   * 通知リスナー権限 (「通知へのアクセス」) が許可済みか。
   *
   * 許可されていれば曲名・ジャケット画像が取得できる。
   */
  isNotificationAccessGranted(): boolean;
  /** 「通知へのアクセス」設定画面を開く。開けたら `true`。 */
  openNotificationListenerSettings(): boolean;
}

export default requireOptionalNativeModule<MediaControllerModule>('MediaController');
