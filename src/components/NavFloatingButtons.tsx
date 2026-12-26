import { Ionicons } from '@expo/vector-icons';
import React, { memo, useMemo, useState } from "react";
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { usePictureInPictureSupported } from '../hooks/usePictureInPicture';
import { enterPictureInPictureMode } from '../services/pictureInPicture';
import { useSettingsStore } from '../store/useSettingsStore';
import { useToastStore } from '../store/useToastStore';
import { glassBlur, radius, shadowFloating } from '../theme';
import { MediaControlBar } from './MediaControlBar';
import { useMapControls } from './MapCanvas';

/**
 * メディアカードと下のボタン群のすき間 (dp)。
 * MediaControlBar のカードも同じ値をボタン直下のオフセットに使っている。
 */
const MEDIA_CARD_GAP = 8;

/**
 * 開閉を駆動するスプリング設定。
 *
 * メディアカード (opacity + scale) と右サイドボタン群 (translateY) の
 * **両方**がこの 1 つの `Animated.Value` から派生するので、
 * どの瞬間でも完全に同期して動く (カクつかない)。
 */
const MEDIA_SPRING_CONFIG = {
  damping: 22,
  stiffness: 240,
  mass: 0.9,
  useNativeDriver: true,
} as const;

/**
 * ナビ中に地図の右中央へ浮くボタン群。
 *
 * 上から順に、
 * メディア操作バー / 現在地追従 / 音声ガイドのミュート切り替え / PiP (小窓)。
 * (経由地追加は下部ステータスカードの「クイック操作」内へ移設した — v2.2.0)
 *
 * `mediaOnly` を付けると **メディア操作バーだけ** を別の位置に浮かべる
 * (v2.1.4)。ホーム画面では既存の右列ボタン (設定 / 走破マップ / 歩道 /
 * コンパス / 現在地) の下にメディアボタンだけを出し、ルート未設定でも
 * 曲送り・一時停止ができるようにする。
 *
 * メディアカードの開閉では、現在地〜PiP の 3 ボタンを 1 つの
 * `Animated.View` に包み、**カードと同じスプリングで `translateY` だけ**
 * 上下させる (`LayoutAnimation` や高さの再計算は使わない —
 * ネイティブドライバで 60/120fps 滑らかに追従する)。
 */
export const NavFloatingButtons = memo(function NavFloatingButtons({
  mediaOnly = false,
}: {
  /** メディア操作バーだけを出す (ホーム画面用)。 */
  mediaOnly?: boolean;
}): React.JSX.Element {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const { focusCurrentLocation, isCameraFollowing } = useMapControls();
  // ミュート状態は設定 (設定画面) と共有している。
  const voiceMuted = useSettingsStore((state) => state.settings.voiceMuted);
  const toggleVoiceMute = useSettingsStore((state) => state.toggleVoiceMute);
  // PiP ボタンも設定画面から表示 / 非表示を切り替えられる。
  const showPipButton = useSettingsStore((state) => state.settings.showPipButton);
  const pipSupported = usePictureInPictureSupported();
  // メディア操作バーも設定画面から表示 / 非表示を切り替えられる。
  const showMediaControls = useSettingsStore((state) => state.settings.showMediaControls);

  // メディアカードの開閉状態と共有スプリング。カード (MediaControlBar) と
  // ボタン群の translateY が同じ値から派生するため、開閉の全瞬間で同期する。
  const [mediaExpanded, setMediaExpanded] = useState(false);
  /** 展開カードを実 DOM に載せているか (閉じスプリングが収まってから外す)。 */
  const [mediaCardMounted, setMediaCardMounted] = useState(false);
  /** 展開カードの実測高さ (onLayout で受ける)。ボタンの移動量に使う。 */
  const [mediaCardHeight, setMediaCardHeight] = useState(0);
  const [mediaProgress] = useState(() => new Animated.Value(0));

  /** メディアカードの開閉を切り替え、共有スプリングを 1 回だけ発火させる。 */
  const toggleMedia = (): void => {
    const next = !mediaExpanded;
    setMediaExpanded(next);
    Animated.spring(mediaProgress, {
      toValue: next ? 1 : 0,
      ...MEDIA_SPRING_CONFIG,
    }).start(({ finished }) => {
      // 閉じスプリングが収まってからカードを DOM から外す (ちらつき防止)。
      if (!next && finished) setMediaCardMounted(false);
    });
    if (next) setMediaCardMounted(true);
  };

  /** 展開カードの高さ確定時 (権限リンクの出入りでも呼ばれる)。 */
  const handleMediaCardLayout = (height: number): void => {
    setMediaCardHeight(height);
  };

  /**
   * ボタン群の上下移動量。カードの実測高さ + すき間ぶん下へ滑る。
   *
   * スプリングの**前半 (p = 0 → 0.5) で移動を終え、後半は待機**する
   * 高原カーブにしてある。カードは p = 0.6 まで完全透明なので、
   * ボタン群がカードの上を通過する瞬間が視覚的に発生しない
   * (開閉のどの瞬間でもカードとボタンが重ならない)。
   * カードが未計測 (0) のうちは動かさないので段差は出ない。
   */
  const buttonsShift = useMemo(
    () =>
      mediaProgress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [0, mediaCardHeight + MEDIA_CARD_GAP, mediaCardHeight + MEDIA_CARD_GAP],
      }),
    [mediaProgress, mediaCardHeight],
  );

  // 追従が切れているときはアイコンを淡い色にして、
  // 「今は現在地を追っていない」ことが分かるようにする。
  const locateColor = isCameraFollowing ? palette.accent : palette.textMuted;

  /**
   * PiP (小窓) へ移行する。画面比は 16:10 (地図 + 上部ピルが収まりやすい)。
   * 失敗したときは理由をトーストで伝える (サイレント失敗の解消)。
   */
  const enterPip = (): void => {
    void enterPictureInPictureMode(16 / 10).then((entered) => {
      if (!entered) {
        useToastStore
          .getState()
          .show('小窓 (PiP) を開けませんでした。端末の設定をご確認ください');
      }
    });
  };

  return (
    <View
      // ホーム画面 (mediaOnly) では右列のコンパス (insets.top + 166) の下、
      // +222 の位置にメディアボタンだけを浮かべる (v2.1.4)。
      style={[styles.wrapper, mediaOnly && { top: insets.top + 222 }]}
      pointerEvents="box-none"
    >
      {showMediaControls ? (
        <MediaControlBar
          expanded={mediaExpanded}
          progress={mediaProgress}
          mounted={mediaCardMounted}
          onToggle={toggleMedia}
          onCardLayout={handleMediaCardLayout}
        />
      ) : null}

      {mediaOnly ? null : (
        <>
          {/* 現在地・音声・PiP の 3 ボタン。メディアカードと同じスプリングで
              translateY するだけなので、展開 / 折りたたみでカクつかない。 */}

      {/* 現在地・音声・PiP の 3 ボタン。メディアカードと同じスプリングで
          translateY するだけなので、展開 / 折りたたみでカクつかない。 */}
      <Animated.View style={{ transform: [{ translateY: buttonsShift }] }}>
        <Pressable
          style={({ pressed }) => [
            styles.button,
            glassBlur,
            { backgroundColor: palette.glass, borderColor: palette.border },
            pressed && styles.buttonPressed,
          ]}
          onPress={focusCurrentLocation}
          accessibilityRole="button"
          accessibilityState={{ selected: isCameraFollowing }}
          accessibilityLabel={
            isCameraFollowing ? '現在地に追従しています' : '現在地へ移動して追従を再開'
          }
        >
          <Ionicons name="locate" size={20} color={locateColor} />
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.button,
            styles.buttonGap,
            glassBlur,
            { backgroundColor: palette.glass, borderColor: palette.border },
            pressed && styles.buttonPressed,
          ]}
          onPress={toggleVoiceMute}
          accessibilityRole="button"
          accessibilityState={{ selected: voiceMuted }}
          accessibilityLabel={voiceMuted ? '音声ガイドをオンにする' : '音声ガイドをミュートにする'}
        >
          <Ionicons
            name={voiceMuted ? 'volume-mute' : 'volume-high'}
            size={20}
            color={voiceMuted ? palette.textMuted : palette.text}
          />
        </Pressable>

        {showPipButton && pipSupported ? (
          <Pressable
            style={({ pressed }) => [
              styles.button,
              styles.buttonGap,
              glassBlur,
              { backgroundColor: palette.glass, borderColor: palette.border },
              pressed && styles.buttonPressed,
            ]}
            onPress={enterPip}
            accessibilityRole="button"
            accessibilityLabel="小窓 (ピクチャーインピクチャー) で表示する"
          >
            <Ionicons name="tablet-landscape-outline" size={20} color={palette.text} />
          </Pressable>
        ) : null}
      </Animated.View>
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    right: 16,
    top: '40%',
    // ボタンは右端にそろえ、幅の広いメディア操作バーだけ左へ広げる。
    alignItems: 'flex-end',
    gap: 14,
  },
  button: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowFloating,
  },
  /** 2 個目以降のボタンのすき間 (親の gap は Animated.View の外側にしか効かない)。 */
  buttonGap: {
    marginTop: 14,
  },
  buttonPressed: {
    opacity: 0.75,
  },
});
