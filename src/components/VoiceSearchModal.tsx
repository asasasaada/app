import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useVoiceStore } from '../store/useVoiceStore';
import { absoluteFill, radius, shadow } from '../theme';

/** 波紋の数。 */
const RIPPLE_COUNT = 3;

/** 波紋をひとつずつ遅らせる時間 (0〜1 の割合)。 */
const RIPPLE_DELAY = 0.22;

/** 波紋が広がるにかかる時間 (0〜1 の割合)。 */
const RIPPLE_SPAN = 0.56;

/**
 * 音声認識のモーダル。
 *
 * マイクの波紋アニメーションと、認識中のテキストをリアルタイムで見せる。
 */
export const VoiceSearchModal = memo(function VoiceSearchModal(): React.JSX.Element | null {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const active = useVoiceStore((state) => state.active);
  const status = useVoiceStore((state) => state.status);
  const transcript = useVoiceStore((state) => state.transcript);
  const stop = useVoiceStore((state) => state.stop);
  const cancel = useVoiceStore((state) => state.cancel);

  // 描画ごとに新しい Animated.Value を作らず、保持したいので state の初期値にする。
  const [pulse] = useState(() => new Animated.Value(0));

  // 認識中は波紋を鳴らし続ける。
  useEffect(() => {
    if (!active) {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }

    const animation = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1800,
        useNativeDriver: true,
      }),
    );
    animation.start();

    return () => {
      animation.stop();
    };
  }, [active, pulse]);

  if (!active) return null;

  const hint =
    status === 'starting'
      ? '音声認識を準備しています…'
      : status === 'stopping'
        ? '認識しています…'
        : '施設名や住所を話してください';

  return (
    <View style={[styles.wrapper, { paddingBottom: insets.bottom + 24 }]} pointerEvents="box-none">
      <View style={[styles.backdrop, { backgroundColor: palette.overlay }]} pointerEvents="none" />

      <View style={styles.center} pointerEvents="box-none">
        <View style={[styles.card, { backgroundColor: palette.surface }, shadow(3)]}>
          {/* マイクの周りを回る波紋。 */}
          <View style={styles.micArea}>
            {Array.from({ length: RIPPLE_COUNT }, (_, index) => {
              const delay = index * RIPPLE_DELAY;
              return (
                <Animated.View
                  key={index}
                  style={[
                    styles.ripple,
                    {
                      backgroundColor: palette.accent,
                      opacity: pulse.interpolate({
                        inputRange: [delay, delay + 0.12, delay + RIPPLE_SPAN],
                        outputRange: [0.45, 0.3, 0],
                        extrapolate: 'clamp',
                      }),
                      transform: [
                        {
                          scale: pulse.interpolate({
                            inputRange: [delay, delay + RIPPLE_SPAN],
                            outputRange: [0.75, 1.9],
                            extrapolate: 'clamp',
                          }),
                        },
                      ],
                    },
                  ]}
                />
              );
            })}

            <View style={[styles.micCore, { backgroundColor: palette.accent }]}>
              <Ionicons name="mic" size={30} color={palette.onAccent} />
            </View>
          </View>

          <Text style={[styles.title, { color: palette.text }]}>お話しください...</Text>
          <Text style={[styles.hint, { color: palette.textMuted }]}>{hint}</Text>

          {/* 認識中のテキスト。 */}
          {transcript.length > 0 ? (
            <View style={[styles.transcriptBox, { backgroundColor: palette.chip }]}>
              <Text style={[styles.transcript, { color: palette.text }]}>{transcript}</Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              onPress={cancel}
              accessibilityRole="button"
              accessibilityLabel="音声検索を取り消す"
              style={({ pressed }) => [
                styles.secondaryButton,
                { backgroundColor: palette.chip },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.secondaryButtonText, { color: palette.textSecondary }]}>
                キャンセル
              </Text>
            </Pressable>

            <Pressable
              onPress={stop}
              accessibilityRole="button"
              accessibilityLabel="音声認識を止める"
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: palette.accent },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.primaryButtonText, { color: palette.onAccent }]}>停止</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    ...absoluteFill,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...absoluteFill,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24,
    paddingVertical: 28,
    borderRadius: radius.lg,
  },
  micArea: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  ripple: {
    position: 'absolute',
    width: 84,
    height: 84,
    borderRadius: 42,
  },
  micCore: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
  },
  hint: {
    fontSize: 13,
  },
  transcriptBox: {
    width: '100%',
    marginTop: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.md,
  },
  transcript: {
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
  actions: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  secondaryButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: radius.md,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  primaryButton: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    borderRadius: radius.md,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.7,
  },
});
