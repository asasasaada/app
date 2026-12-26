import { Platform } from 'react-native';
import MediaController from '../../modules/media-controller/src/MediaControllerModule';
import type {
  ExternalPlaybackInfo,
  MediaCommand,
} from '../../modules/media-controller/src/MediaController.types';

/**
 * 外部メディアアプリ (Spotify など) の再生操作。
 *
 * Android の `AudioManager.dispatchMediaKeyEvent()` にメディアキーを流し、
 * OS 側が接続中のメディアアプリへ操作を送る。
 *
 * ネイティブモジュールは Android 専用なので、
 * Expo Go や iOS で呼んでも例外は出ない (false を返す)。
 *
 * ```ts
 * dispatchMediaCommand('playPause');
 * dispatchMediaCommand('next');
 * ```
 */

/** メディアキー操作が利用できるか。 */
export function isMediaControlAvailable(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return MediaController?.isSupported() ?? false;
  } catch {
    return false;
  }
}

/**
 * 再生・停止・曲送りなどの操作を 1 回送る。
 *
 * @returns 操作を送れたか (端末が対応していない場合は false)。
 */
export function dispatchMediaCommand(command: MediaCommand): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return MediaController?.dispatchMediaKey(command) ?? false;
  } catch {
    return false;
  }
}

/** 誰も再生していないときの空の状態。 */
const EMPTY_PLAYBACK: ExternalPlaybackInfo = {
  isPlaying: false,
  albumArt: null,
  albumArtUri: null,
  title: null,
  artist: null,
  album: null,
  packageName: null,
};

/**
 * 通知リスナー権限 (「通知へのアクセス」) が許可済みか。
 *
 * 許可されていれば MediaSessionManager で曲名・ジャケット画像が
 * 取れる。対応していない環境 (iOS / Web) では false。
 */
export function isNotificationAccessGranted(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return MediaController?.isNotificationAccessGranted() ?? false;
  } catch {
    return false;
  }
}

/**
 * 「通知へのアクセス」設定画面を開く。
 *
 * ジャケット画像・曲名の表示にはこの許可が必要。
 * 展開カード内のリンクから呼ぶ導線用。
 *
 * @returns 設定画面を開けたか。
 */
export function openNotificationAccessSettings(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return MediaController?.openNotificationListenerSettings() ?? false;
  } catch {
    return false;
  }
}

/**
 * 外部メディアアプリの再生状態を 1 回取得する。
 *
 * 自アプリのセッションはネイティブ側で除外されているので、
 * 返ってきた情報は必ず「他のアプリ」のもの。
 * 取得に失敗した / 対応していない端末では空の状態を返す。
 */
export function fetchExternalPlayback(): ExternalPlaybackInfo {
  if (Platform.OS !== 'android') return EMPTY_PLAYBACK;
  try {
    const raw = MediaController?.getExternalPlayback();
    if (!raw || Object.keys(raw).length === 0) return EMPTY_PLAYBACK;
    return {
      isPlaying: raw.isPlaying ?? false,
      albumArt: raw.albumArt ?? null,
      albumArtUri: raw.albumArtUri ?? null,
      title: raw.title ?? null,
      artist: raw.artist ?? null,
      album: raw.album ?? null,
      packageName: raw.packageName ?? null,
    };
  } catch {
    return EMPTY_PLAYBACK;
  }
}
