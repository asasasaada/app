import { create } from 'zustand';
import { useEffect } from 'react';
import {
  fetchExternalPlayback,
  isMediaControlAvailable,
} from '../services/mediaControl';
import type { ExternalPlaybackInfo } from '../../modules/media-controller/src/MediaController.types';

interface MediaPlaybackStore {
  /** 外部メディアアプリの再生状態。 */
  playback: ExternalPlaybackInfo;
  /** ネイティブモジュールが使える端末か。 */
  available: boolean;

  /** 再生状態を 1 回更新する。 */
  refresh: () => void;
}

/**
 * 外部メディアアプリの再生状態ストア。
 *
 * `useMediaPlaybackSync()` を 1 回マウントしておくと、
 * ポーリングで `playback` を更新し続ける。
 */
export const useMediaPlaybackStore = create<MediaPlaybackStore>((set) => ({
  playback: {
    isPlaying: false,
    albumArt: null,
    albumArtUri: null,
    title: null,
    artist: null,
    album: null,
    packageName: null,
  },
  available: isMediaControlAvailable(),

  refresh: () => {
    if (!isMediaControlAvailable()) return;
    set({ playback: fetchExternalPlayback() });
  },
}));

/** 再生状態のポーリング間隔 (ms)。ジャケットと再生マークの同期に十分な頻度。 */
const POLL_INTERVAL_MS = 2000;

/**
 * 外部メディアの再生状態を同期し続けるフック。
 *
 * アプリの起動時に 1 回だけマウントする (`app/_layout.tsx` など)。
 * メディア操作に対応しない端末では何もしない。
 */
export function useMediaPlaybackSync(): void {
  const available = useMediaPlaybackStore((s) => s.available);

  useEffect(() => {
    if (!available) return;

    // 最初に 1 回引いてから、2 秒ごとに更新する。
    useMediaPlaybackStore.getState().refresh();
    const timer = setInterval(() => {
      useMediaPlaybackStore.getState().refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [available]);
}
