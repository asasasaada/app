import * as Battery from 'expo-battery';
import { useEffect, useState } from 'react';
import { applyBrightness, restoreBrightness } from '../services/brightness';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useToastStore } from '../store/useToastStore';
import {
  POWER_SAVE_BRIGHTNESS_LIMIT,
  isLowBattery,
  navBrightnessForTheme,
  powerSaveBrightness,
} from '../utils/brightness';
import { useThemeName } from './useAppTheme';

/** 省電力モードへ切り替えたときの通知。 */
const POWER_SAVE_MESSAGE = 'バッテリー残量低下のため省電力モードに切り替えました';

/**
 * 画面輝度の自動調整。
 *
 * - 設定の「ナビ中の画面輝度自動調整」が ON で、ナビ中のあいだは
 *   視認しやすい明るさ (ライト 0.95 / ダーク 0.65) へ調整する。
 * - ナビが終わると元の明るさへ戻す。
 * - バッテリー残量が 20% 以下になったら、明るさを抑えて
 *   省電力モードへ切り替える。
 */
export function useScreenBrightness(): void {
  const mode = useAppStore((state) => state.mode);
  const themeName = useThemeName();
  const autoBrightness = useSettingsStore((state) => state.settings.autoBrightness);
  const hydrated = useSettingsStore((state) => state.hydrated);

  /** 省電力モードに移行したかどうか。 */
  const [powerSave, setPowerSave] = useState(false);

  const navigating = mode === 'navigating';
  const navLevel = navBrightnessForTheme(themeName);

  // バッテリー残量を監視する。
  useEffect(() => {
    const evaluate = (level: number) => {
      if (!isLowBattery(level)) return;
      setPowerSave(true);
    };

    // 起動時はまず現在の残量を確認してから、購読を始める。
    void (async () => {
      try {
        evaluate(await Battery.getBatteryLevelAsync());
      } catch {
        // 残量を取得できないときは何もしない。
      }
    })();

    const subscription = Battery.addBatteryLevelListener((event) => {
      evaluate(event.batteryLevel);
    });

    return () => {
      subscription.remove();
    };
  }, []);

  // 省電力モードへ切り替えたら利用者へ知らせる。
  useEffect(() => {
    if (!powerSave) return;
    useToastStore.getState().show(POWER_SAVE_MESSAGE);
  }, [powerSave]);

  // 画面輝度を実際の値へ反映する。
  useEffect(() => {
    if (!hydrated) return;

    // ナビ中 (かつ設定が ON) なら、視認しやすい明るさへ調整する。
    if (navigating && autoBrightness) {
      void applyBrightness(powerSave ? powerSaveBrightness(navLevel) : navLevel);
      return;
    }

    // バッテリー残量が低いあいだは省電力モードとして明るさを抑える。
    if (powerSave) {
      void applyBrightness(POWER_SAVE_BRIGHTNESS_LIMIT);
      return;
    }

    // ナビが終わったら元の明るさへ戻す。
    void restoreBrightness();
  }, [hydrated, navigating, autoBrightness, navLevel, powerSave]);
}
