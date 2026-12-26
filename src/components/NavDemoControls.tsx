import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComponentProps } from 'react';
import { DEMO_SPEEDS } from '../config';
import { useAppTheme } from '../hooks/useAppTheme';
import { stopVoice } from '../services/voice';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { glassBlur, radius } from '../theme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

interface ChipProps {
  label: string;
  icon: IoniconName;
  /** 選択中のときアクセント色で塗る。 */
  active: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}

/** 小さな丸いチップ。デモ走行の操作に使う。 */
function Chip({ label, icon, active, onPress, accessibilityLabel }: ChipProps): React.JSX.Element {
  const palette = useAppTheme();
  const color = active ? palette.onAccent : palette.textSecondary;

  return (
    <Pressable
      style={({ pressed }) => [
        styles.chip,
        glassBlur,
        { backgroundColor: active ? palette.accent : palette.glass, borderColor: palette.border },
        pressed && styles.chipPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={accessibilityLabel}
    >
      <Ionicons name={icon} size={13} color={color} />
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * ナビ画面上部のデモ走行コントロール。
 *
 * - 「デモ」: デモ走行モードの ON / OFF を切り替える
 * - 「一時停止 / 再開」: 疑似現在地の移動を止める・再開する
 * - 「1x / 2x / 5x」: 疑似現在地が動く速さを切り替える
 *
 * GPS が効かない室内でも、ルート上の疑似位置を動かして
 * ナビの動作 (自動ステップ送り・残り距離・到着判定) を確認できる。
 */
export function NavDemoControls(): React.JSX.Element {
  const isDemoMode = useAppStore((state) => state.isDemoMode);
  const isDemoPaused = useAppStore((state) => state.isDemoPaused);
  // 速度倍率は設定 (設定画面) と共有している。
  const demoSpeed = useSettingsStore((state) => state.settings.demoSpeed);

  /** デモ走行の ON / OFF を切り替える。 */
  const toggleDemoMode = () => {
    // デモを止めたときは鳴っている音声も止める。
    if (isDemoMode) stopVoice();
    useAppStore.getState().setDemoMode(!isDemoMode);
  };

  /** デモ走行を一時停止 / 再開する。 */
  const togglePause = () => {
    // 一時停止したときは鳴っている音声も止める。
    if (!isDemoPaused) stopVoice();
    useAppStore.getState().toggleDemoPause();
  };

  return (
    <View style={styles.row} pointerEvents="box-none">
      <Chip
        label="デモ"
        icon={isDemoMode ? 'flask' : 'flask-outline'}
        active={isDemoMode}
        onPress={toggleDemoMode}
        accessibilityLabel="デモ走行モードを切り替える"
      />

      {isDemoMode ? (
        <>
          <Chip
            label={isDemoPaused ? '再開' : '一時停止'}
            icon={isDemoPaused ? 'play' : 'pause'}
            active={isDemoPaused}
            onPress={togglePause}
            accessibilityLabel={isDemoPaused ? 'デモ走行を再開する' : 'デモ走行を一時停止する'}
          />

          {DEMO_SPEEDS.map((speed) => (
            <Chip
              key={speed}
              label={`${speed}x`}
              icon="speedometer-outline"
              active={demoSpeed === speed}
              onPress={() => useSettingsStore.getState().setDemoSpeed(speed)}
              accessibilityLabel={`デモ走行の速度を ${speed} 倍にする`}
            />
          ))}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // 縦位置は NavBanner のサブ行 (subRow) がそろえるため、
  // ここでは余白を持たない (チップの横並びだけを担当する)。
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chip: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipPressed: {
    opacity: 0.7,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
