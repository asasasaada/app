import { Ionicons } from '@expo/vector-icons';
import React, { memo } from "react";
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { glassBlur, radius, shadow } from '../theme';

/**
 * 右上に浮く設定 (歯車) ボタン。
 *
 * ナビ中は案内バナーに重ならないよう非表示にする。
 * ホーム・検索中のみに表示する。
 */
export const SettingsButton = memo(function SettingsButton(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const openMenu = useAppStore((state) => state.openMenu);

  return (
    <View style={[styles.wrapper, { top: insets.top + 10 }]} pointerEvents="box-none">
      <Pressable
        style={({ pressed }) => [
          styles.button,
          glassBlur,
          { backgroundColor: palette.glass, borderColor: palette.border },
          pressed && styles.pressed,
        ]}
        onPress={openMenu}
        accessibilityRole="button"
        accessibilityLabel="設定メニューを開く"
      >
        <Ionicons name="settings-outline" size={21} color={palette.textSecondary} />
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
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow(2),
  },
  pressed: {
    opacity: 0.7,
  },
});
