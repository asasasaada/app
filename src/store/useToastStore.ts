import { create } from 'zustand';

/** トーストを表示する時間 (ms)。 */
const TOAST_DURATION_MS = 2200;

interface ToastStore {
  /** 表示中のメッセージ。null なら非表示。 */
  message: string | null;
  /** 自動消去のタイマー。 */
  timer: ReturnType<typeof setTimeout> | null;

  /** トーストを表示する。 */
  show: (message: string) => void;
  /** トーストを消す。 */
  hide: () => void;
}

/**
 * 画面下部の短いお知らせ (トースト) の状態。
 *
 * 住所をコピーしたときなど、ネイティブのトーストに代えて
 * アプリの配色に合わせた表示を出すために使う。
 */
export const useToastStore = create<ToastStore>((set, get) => ({
  message: null,
  timer: null,

  show: (message) => {
    const previous = get().timer;
    if (previous) clearTimeout(previous);

    const timer = setTimeout(() => {
      useToastStore.getState().hide();
    }, TOAST_DURATION_MS);

    set({ message, timer });
  },

  hide: () => {
    const { timer } = get();
    if (timer) clearTimeout(timer);
    set({ message: null, timer: null });
  },
}));
