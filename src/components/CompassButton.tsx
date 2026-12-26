import React, { memo, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMapControls } from './MapCanvas';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import {
  getCameraHeading,
  subscribeCameraHeading,
} from '../utils/cameraHeading';
import { glassBlur, radius, shadow } from '../theme';

/**
 * Apple Maps 風コンパスボタン。
 *
 * - 針は **地図の回転角に連動して回る**: 地図が回ると赤い針 (北) が
 *   実際の北の方向を常に指す (`-heading` の回転)。
 * - タップすると地図の向きを **真北 (heading 0)・水平 (pitch 0)** へ
 *   滑らかにリセットする。
 * - **ナビ中は「進行方向アップ / 北固定」のトグル** (v2.1.4):
 *   進行方向アップのときにタップすると北固定へ切り替わり
 *   (カメラは真北のまま位置だけ追従)、もう一度タップすると
 *   進行方向アップへ戻る。
 *
 * 回転角は `cameraHeading` 外部ストア購読 (useSyncExternalStore) なので、
 * 地図を回しているあいだもこの小さなボタンだけが再描画され、
 * 全画面地図の再レンダリングは起きない (60fps 維持)。
 */
export const CompassButton = memo(function CompassButton(): React.JSX.Element {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const { resetNorth } = useMapControls();
  /** 地図の回転角 (degrees, 0 = 北)。1 度未満の変化は間引かれる。 */
  const heading = useSyncExternalStore(subscribeCameraHeading, getCameraHeading);
  // ナビ中だけ「進行方向アップ / 北固定」トグルになる。
  const isNavigating = useAppStore((state) => state.mode === 'navigating');
  const navHeadingUp = useAppStore((state) => state.navHeadingUp);

  /** 針の向き: 地図が右へ回ったぶんだけ針は左へ回る (北を指し続ける)。 */
  const needleRotation = `${-heading}deg`;

  const handlePress = (): void => {
    if (isNavigating) {
      // ナビ中: 進行方向アップ ↔ 北固定を切り替える。
      // カメラ effect がこの値を見て bearing を 0 に保つか追従するか決める。
      useAppStore.getState().setNavHeadingUp(!navHeadingUp);
      return;
    }
    resetNorth();
  };

  return (
    <View
      // ホーム画面の右列 (設定 +10 / 走破マップ +62 / 歩道 +114) の下、
      // ナビ中は風速ピルのサブ行の下あたりに置く。
      style={[styles.wrapper, { top: insets.top + 166 }]}
      pointerEvents="box-none"
    >
      <Pressable
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: palette.glass, borderColor: palette.border },
          glassBlur,
          shadow(1),
          pressed && styles.pressed,
        ]}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel={
          isNavigating
            ? navHeadingUp
              ? 'コンパス。地図の向きを北固定に切り替える (現在 進行方向アップ)'
              : 'コンパス。地図の向きを進行方向アップに切り替える (現在 北固定)'
            : `コンパス。地図の向きを北へ戻す (現在 ${Math.round(heading)} 度)`
        }
      >
        {/* 外周の N 目盛り: 地図と一緒に回る (北がどこにあるか示す)。 */}
        <View style={styles.dial}>
          <Text
            style={[
              styles.northLabel,
              // 北固定中は N を強調して「いま北が上」を示す (ナビ中のみ)。
              isNavigating && !navHeadingUp && styles.northLabelActive,
              { color: isNavigating && !navHeadingUp ? palette.accent : palette.textSecondary },
            ]}
          >
            N
          </Text>
          {/* 赤い北針 (白い南針と対になる Apple Maps 風の 2 色針)。
              進行方向アップ中 (ナビ中) は針を少し薄くして、
              「北固定ではない」ことを示す。 */}
          <View
            style={[
              styles.needle,
              { transform: [{ rotate: needleRotation }] },
              isNavigating && navHeadingUp && styles.needleDimmed,
            ]}
          >
            <View style={styles.needleNorth} />
            <View style={[styles.needleSouth, { backgroundColor: palette.textMuted }]} />
          </View>
        </View>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    right: 16,
    zIndex: 20,
  },
  button: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pressed: {
    opacity: 0.72,
  },
  dial: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  northLabel: {
    position: 'absolute',
    top: 2,
    fontSize: 9,
    fontWeight: '800',
  },
  /** 北固定中 (ナビ中) の N 目盛りの強調。色は JSX 側で accent を渡す。 */
  northLabelActive: {
    fontWeight: '900',
  },
  /** 進行方向アップ中 (ナビ中) は針を薄くして北固定でないことを示す。 */
  needleDimmed: {
    opacity: 0.45,
  },
  needle: {
    width: 3,
    height: 26,
    alignItems: 'center',
  },
  /** 北側の赤い針 (上向き三角形)。 */
  needleNorth: {
    width: 0,
    height: 0,
    borderLeftWidth: 2.5,
    borderRightWidth: 2.5,
    borderBottomWidth: 11,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: '#E5484D',
  },
  /** 南側の針 (下向き三角形・淡色)。 */
  needleSouth: {
    width: 0,
    height: 0,
    borderLeftWidth: 2.5,
    borderRightWidth: 2.5,
    borderTopWidth: 11,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
