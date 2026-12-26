import { Ionicons } from '@expo/vector-icons';
import React, { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { glassBlur, radius, shadow } from '../theme';

/**
 * 右上に浮く「走破マップ」トグルボタン。
 *
 * ON にすると過去のライドログ (走行履歴) の軌跡を地図に重ねて
 * 表示する。設定ボタンの真下に置く (同じグラススタイル)。
 * ホーム画面でのみ表示する。
 */
export const RideTracksButton = memo(function RideTracksButton(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const showRideTracks = useAppStore((state) => state.showRideTracks);
  const toggleShowRideTracks = useAppStore((state) => state.toggleShowRideTracks);

  return (
    <View style={[styles.wrapper, { top: insets.top + 62 }]} pointerEvents="box-none">
      <Pressable
        style={({ pressed }) => [
          styles.button,
          glassBlur,
          { backgroundColor: palette.glass, borderColor: palette.border },
          showRideTracks && styles.active,
          showRideTracks && { backgroundColor: palette.accentSoft, borderColor: palette.accent },
          pressed && styles.pressed,
        ]}
        onPress={toggleShowRideTracks}
        accessibilityRole="button"
        accessibilityLabel="走破マップを切り替える"
        accessibilityHint="過去の走行履歴の軌跡を地図に表示します"
        accessibilityState={{ selected: showRideTracks }}
      >
        <Ionicons
          name="footsteps-outline"
          size={21}
          color={showRideTracks ? palette.accent : palette.textSecondary}
        />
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
  active: {
    borderWidth: 1.5,
  },
  pressed: {
    opacity: 0.7,
  },
});
