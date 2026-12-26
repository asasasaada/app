import { Ionicons } from '@expo/vector-icons';
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useClimbWarning } from '../hooks/useClimbWarning';
import { useThemeName } from '../hooks/useAppTheme';
import { glassBlur, radius, shadow } from '../theme';

/**
 * ナビ中の「この先 急な上り坂」警告ピル。
 *
 * 前方 150〜300m 以内に平均斜度 6% 以上の上り坂があるときだけ、
 * 上部バナーの下に控えめに出る (グラス風の半透明アンバー)。
 * 車・徒歩のナビ、PiP 小窓では出さない。
 */

/** アンバー (注意) の色。テーマの palette には無いので意味色として固定する。 */
const AMBER = {
  icon: '#F59E0B',
  light: {
    background: 'rgba(254, 249, 231, 0.90)',
    border: 'rgba(217, 119, 6, 0.32)',
    text: '#92400E',
  },
  dark: {
    background: 'rgba(69, 41, 8, 0.82)',
    border: 'rgba(251, 191, 36, 0.35)',
    text: '#FCD34D',
  },
};

export const ClimbWarningPill = memo(function ClimbWarningPill(): React.JSX.Element | null {
  const themeName = useThemeName();
  const insets = useSafeAreaInsets();
  const climb = useClimbWarning();

  if (!climb) return null;

  const grade = Math.round(climb.averageGradePercent);
  const colors = themeName === 'dark' ? AMBER.dark : AMBER.light;

  return (
    <View pointerEvents="none" style={[styles.wrapper, { top: insets.top + 90 }]}>
      <View
        style={[
          styles.pill,
          glassBlur,
          { backgroundColor: colors.background, borderColor: colors.border },
        ]}
        accessibilityLiveRegion="polite"
        accessibilityLabel={`この先急な上り坂、斜度${grade}パーセント`}
      >
        <Ionicons name="trending-up" size={15} color={AMBER.icon} />
        <Text style={[styles.text, { color: colors.text }]}>
          {`この先 急な上り坂（斜度 ${grade}%）`}
        </Text>
      </View>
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
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    borderWidth: 1,
    ...shadow(2),
  },
  text: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
