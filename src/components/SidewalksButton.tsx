import { Ionicons } from '@expo/vector-icons';
import React, { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useSettingsStore } from '../store/useSettingsStore';
import { glassBlur, radius, shadow } from '../theme';

/**
 * 右上に浮く「歩道表示」トグルボタン。
 *
 * ON のとき、地図のズーム 14.5 以上で歩道・自転車道・河川敷遊歩道を
 * エメラルドグリーンで強調表示する (MapCanvas の実行時レイヤー)。
 * 設定ボタン・走破マップボタンの下に置く (同じグラススタイル)。
 * ホーム画面でのみ表示する。
 */
export const SidewalksButton = memo(function SidewalksButton(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const showSidewalks = useSettingsStore((state) => state.settings.showSidewalks);
  const toggleShowSidewalks = useSettingsStore((state) => state.toggleShowSidewalks);

  /** 歩行者・自転車の両方を表すアイコンを並べて出す。 */
  const iconColor = showSidewalks ? palette.accent : palette.textSecondary;

  return (
    <View style={[styles.wrapper, { top: insets.top + 114 }]} pointerEvents="box-none">
      <Pressable
        style={({ pressed }) => [
          styles.button,
          glassBlur,
          { backgroundColor: palette.glass, borderColor: palette.border },
          showSidewalks && styles.active,
          showSidewalks && { backgroundColor: palette.accentSoft, borderColor: palette.accent },
          pressed && styles.pressed,
        ]}
        onPress={toggleShowSidewalks}
        accessibilityRole="button"
        accessibilityLabel="歩道表示を切り替える"
        accessibilityHint="歩道・自転車道・河川敷の道を地図に強調表示します"
        accessibilityState={{ selected: showSidewalks }}
      >
        <Ionicons name="walk" size={14} color={iconColor} />
        <Ionicons name="bicycle" size={17} color={iconColor} />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    right: 14,
  },
  button: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    ...shadow(2),
  },
  active: {
    borderWidth: 1.5,
  },
  pressed: {
    opacity: 0.7,
  },
});
