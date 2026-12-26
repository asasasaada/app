import * as Brightness from 'expo-brightness';
import { Platform } from 'react-native';

/**
 * 画面輝度の制御。
 *
 * Android では「アプリごとの明るさ」を上書きする方式なので、
 * ナビが終わると `restoreSystemBrightnessAsync()` で
 * 端末設定の明るさへ戻す。
 */

/** 変更前の明るさ。元の値へ戻すために覚えておく。 */
let originalBrightness: number | null = null;

/** いまこのアプリが明るさを上書きしているかどうか。 */
let overridden = false;

/**
 * 画面輝度の上書きを解除して、元の明るさへ戻す。
 *
 * Android は端末設定へ戻し、iOS は変更前の値を書き戻す
 * (iOS には restoreSystemBrightnessAsync がないため)。
 */
export async function restoreBrightness(): Promise<void> {
  if (!overridden) return;

  const original = originalBrightness;
  overridden = false;
  originalBrightness = null;

  try {
    if (Platform.OS === 'android') {
      await Brightness.restoreSystemBrightnessAsync();
    } else if (original != null) {
      await Brightness.setBrightnessAsync(original);
    }
  } catch (error) {
    console.warn('[Brightness] 元の明るさへ戻せませんでした', error);
  }
}

/**
 * 画面輝度を設定する。
 *
 * 最初に呼んだときだけ変更前の明るさを覚えておく。
 */
export async function applyBrightness(level: number): Promise<void> {
  const clamped = Math.max(0, Math.min(1, level));

  try {
    if (!overridden) {
      const current = await Brightness.getBrightnessAsync();
      // Android で端末設定に従っているときは -1 が返る。
      // その場合は「元の値」として書き戻さない。
      originalBrightness = typeof current === 'number' && current >= 0 ? current : null;
      overridden = true;
    }

    await Brightness.setBrightnessAsync(clamped);
  } catch (error) {
    console.warn('[Brightness] 明るさを変更できませんでした', error);
  }
}
