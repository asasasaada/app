import type { ThemeName } from '../theme';

/** ナビ中の明るさ (ライトテーマ)。 */
export const NAV_BRIGHTNESS_LIGHT = 0.95;

/** ナビ中の明るさ (ダークテーマ)。 */
export const NAV_BRIGHTNESS_DARK = 0.65;

/** バッテリー低下 (省電力モード) 時の明るさの上限。 */
export const POWER_SAVE_BRIGHTNESS_LIMIT = 0.45;

/** バッテリー残量がこの値以下になったら省電力モードへ切り替える。 */
export const LOW_BATTERY_THRESHOLD = 0.2;

/**
 * ナビ中に使う明るさ。
 *
 * ライトテーマでは昼間に見やすい明るい値、
 * ダークテーマでは夜に眩しくない暗い値を使う。
 */
export function navBrightnessForTheme(theme: ThemeName): number {
  return theme === 'dark' ? NAV_BRIGHTNESS_DARK : NAV_BRIGHTNESS_LIGHT;
}

/**
 * バッテリー残量が低いかどうかを判定する。
 *
 * -1 (取得できない) や 0 未満の値は判定対象外とする。
 */
export function isLowBattery(level: number, threshold: number = LOW_BATTERY_THRESHOLD): boolean {
  if (!Number.isFinite(level) || level < 0) return false;
  return level <= threshold;
}

/**
 * 省電力モードのときの明るさ。
 *
 * 指定された明るさより明るくしない (上限で打ち切る)。
 */
export function powerSaveBrightness(base: number): number {
  if (!Number.isFinite(base)) return POWER_SAVE_BRIGHTNESS_LIMIT;
  return Math.min(base, POWER_SAVE_BRIGHTNESS_LIMIT);
}
