import { Ionicons } from '@expo/vector-icons';
import React, { memo } from 'react';
import { Keyboard, Pressable, StyleSheet } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { useVoiceStore } from '../store/useVoiceStore';

interface MicButtonProps {
  /** アイコンの大きさ。 */
  size?: number;
  /** 押せないようにするかどうか。 */
  disabled?: boolean;
}

/**
 * 音声検索を始めるボタン。
 *
 * ホーム画面の検索バーと検索画面の入力欄の右端に置く。
 */
export const MicButton = memo(function MicButton({ size = 20, disabled = false }: MicButtonProps): React.JSX.Element {
  const palette = useAppTheme();
  const active = useVoiceStore((state) => state.active);
  const start = useVoiceStore((state) => state.start);

  return (
    <Pressable
      onPress={() => {
        // キーボードを開いたままでは音声認識のモーダルが見えないため閉じる。
        Keyboard.dismiss();
        start();
      }}
      disabled={disabled}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel="音声で検索"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.button,
        active && { backgroundColor: palette.accentSoft },
        pressed && styles.pressed,
      ]}
    >
      <Ionicons
        name={active ? 'mic' : 'mic-outline'}
        size={size}
        color={active ? palette.accent : palette.textMuted}
      />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  button: {
    width: 36,
    height: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
