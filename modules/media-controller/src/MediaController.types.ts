/** 外部メディアアプリへ送る操作。 */
export type MediaCommand =
  | 'playPause'
  | 'next'
  | 'previous'
  | 'play'
  | 'pause'
  | 'stop';

/** JS から渡せる操作の一覧。ネイティブ側と同じ順で並べる。 */
export const MEDIA_COMMANDS: readonly MediaCommand[] = [
  'playPause',
  'next',
  'previous',
  'play',
  'pause',
  'stop',
];

/**
 * 外部メディアアプリの再生状態。
 *
 * ネイティブの `getExternalPlayback` が返すマップと同じ形。
 * `albumArt` は Base64 エンコードした PNG (長辺 128px)。
 */
export interface ExternalPlaybackInfo {
  /** そのアプリがいま音楽を再生しているか。 */
  isPlaying: boolean;
  /** アルバムアート (Base64 PNG)。無いときは null。 */
  albumArt: string | null;
  /** アルバムアートの URI (あれば)。 */
  albumArtUri: string | null;
  /** 曲名。 */
  title: string | null;
  /** アーティスト名。 */
  artist: string | null;
  /** アルバム名。 */
  album: string | null;
  /** 再生しているアプリのパッケージ名。 */
  packageName: string | null;
}
