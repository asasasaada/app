import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';

/**
 * 画面スリープ防止のタグ。
 *
 * `expo-keep-awake` はタグごとにロックを数えるので、
 * ナビ中だけ有効にするために専用のタグを使う。
 */
const KEEP_AWAKE_TAG = 'personalnav-navigation';

/**
 * 走行中の画面スリープを防ぐ。
 *
 * - ナビ中 (`navigating`) かつ設定の「画面スリープ防止」が ON のあいだ、
 *   `activateKeepAwakeAsync()` で画面を消灯させないようにする。
 * - ナビを終える・設定で OFF にするときは `deactivateKeepAwake()` で解除する。
 */
export function useKeepScreenAwake(): void {
  const mode = useAppStore((state) => state.mode);
  const preventScreenSleep = useSettingsStore((state) => state.settings.preventScreenSleep);

  const shouldKeepAwake = mode === 'navigating' && preventScreenSleep;

  useEffect(() => {
    if (!shouldKeepAwake) return;

    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch((error) => {
      console.warn('[KeepAwake] 画面スリープ防止を有効にできませんでした', error);
    });

    return () => {
      void deactivateKeepAwake(KEEP_AWAKE_TAG).catch((error) => {
        // 解除に失敗しても、ナビ中以外はロックが残らないことを期待する。
        console.warn('[KeepAwake] 画面スリープ防止を解除できませんでした', error);
      });
    };
  }, [shouldKeepAwake]);
}
