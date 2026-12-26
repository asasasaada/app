import { create } from 'zustand';

/**
 * Web デバッグシミュレーターのプレビュー状態。
 *
 * **Web 限定** (`Platform.OS === 'web'`) の「🧪 機能テスト・プレビュー」
 * パネルからだけ操作する。各フラグを参照する UI 側も必ず
 * `Platform.OS === 'web'` を確認してから読むため、
 * Android ネイティブの画面には一切影響しない。
 *
 * - `signalPreview` : 🚦 信号予告ピルの強制表示
 * - `rainPreview`   : ☔ 雨予報バッジの強制表示
 * - `hudPreview`    : 走行 HUD (速度 24.8km/h / 勾配 +5.4% / 路面ガタガタ) の強制再現
 * - 軌跡逆再生 (③) はトグルではなくワンショット実行なので状態を持たない。
 */
interface DebugPreviewState {
  signalPreview: boolean;
  rainPreview: boolean;
  hudPreview: boolean;
  /** フラグを切り替える (パネルの ON / OFF トグル)。 */
  toggle: (key: 'signalPreview' | 'rainPreview' | 'hudPreview') => void;
  /** すべて OFF に戻す。 */
  reset: () => void;
}

export const useDebugPreviewStore = create<DebugPreviewState>((set) => ({
  signalPreview: false,
  rainPreview: false,
  hudPreview: false,
  toggle: (key) =>
    set((state) => ({ [key]: !state[key] }) as Partial<DebugPreviewState>),
  reset: () => set({ signalPreview: false, rainPreview: false, hudPreview: false }),
}));
