import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { radius, shadow } from '../theme';

/**
 * 地図の左上に浮く戻るボタン。
 *
 * 目的地詳細画面から検索画面へ戻すときに使う。
 */
export function MapBackButton({ onPress }: { onPress: () => void }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();

  return (
    <View style={[styles.wrapper, { top: insets.top + 10 }]} pointerEvents="box-none">
      <Pressable
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: palette.glass, borderColor: palette.border },
          pressed && styles.pressed,
        ]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel="戻る"
      >
        <Ionicons name="chevron-back" size={22} color={palette.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 14,
  },
  button: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow(2),
  },
  pressed: {
    opacity: 0.7,
  },
});
