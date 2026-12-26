import React, { memo, useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useToastStore } from '../store/useToastStore';
import { glassBlur, shadowFloating } from '../theme';

/** トーストのアニメーションに使う値。 */
interface ToastAnimation {
  opacity: Animated.Value;
  offset: Animated.Value;
}

/**
 * 画面上部に表示される短いお知らせ (トースト)。
 *
 * 住所をコピーしたときなど、短いメッセージ而知らせる。
 * 下部のシートに隠れないよう、画面上部に表示する。
 */
export const ToastHost = memo(function ToastHost(): React.JSX.Element | null {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const message = useToastStore((state) => state.message);

  // 描画ごとに新しい Animated.Value を作らず、保持したいので state の初期値にする。
  const [animation] = useState<ToastAnimation>(() => ({
    opacity: new Animated.Value(0),
    offset: new Animated.Value(-12),
  }));

  useEffect(() => {
    if (!message) return;

    // 表示 → 消えるをアニメーションでつなぐ。
    Animated.parallel([
      Animated.timing(animation.opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.timing(animation.offset, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }, [message, animation]);

  if (!message) return null;

  return (
    <View style={[styles.wrapper, { top: insets.top + 12 }]} pointerEvents="none">
      <Animated.View
        style={[
          styles.toast,
          glassBlur,
          {
            backgroundColor: palette.glass,
            borderColor: palette.border,
            opacity: animation.opacity,
            transform: [{ translateY: animation.offset }],
          },
        ]}
      >
        <Text style={[styles.text, { color: palette.text }]}>{message}</Text>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  toast: {
    maxWidth: '86%',
    paddingHorizontal: 18,
    paddingVertical: 12,
    // トーストは完全カプセルではなく 20〜28 の大角丸でまとめる。
    borderRadius: 22,
    borderWidth: 1,
    ...shadowFloating,
  },
  text: {
    fontSize: 13,
    fontWeight: '600',
  },
});
