import { useColorScheme } from 'react-native';
import { useSettingsStore } from '../store/useSettingsStore';
import {
  dark,
  light,
  liquidDark,
  liquidLight,
  type AppPalette,
  type ThemeName,
} from '../theme';

/**
 * いまの配色 (ライト / ダーク) を返す。
 *
 * 設定で「ライト」「ダーク」を指定されているときはその配色を使い、
 * 「システムに合わせる」なら OS の配色設定に追従する。
 */
export function useThemeName(): ThemeName {
  const preference = useSettingsStore((state) => state.settings.theme);
  const system = useColorScheme() === 'dark' ? 'dark' : 'light';

  if (preference === 'light' || preference === 'dark') return preference;
  return system;
}

/**
 * 現在のテーマの配色一式を返す。
 *
 * 画面を構成する各コンポーネントはこのフックから色を受け取る。
 */
export function useAppTheme(): AppPalette {
  const themeName = useThemeName();
  const liquidGlass = useLiquidGlassDesign();

  if (liquidGlass) return themeName === 'dark' ? liquidDark : liquidLight;
  return themeName === 'dark' ? dark : light;
}

/** 試験的機能「Liquid Glass デザイン」が有効かどうか。 */
export function useLiquidGlassDesign(): boolean {
  return useSettingsStore((state) => state.settings.liquidGlassDesign);
}
