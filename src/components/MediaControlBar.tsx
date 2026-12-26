import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import {
  dispatchMediaCommand,
  isMediaControlAvailable,
  isNotificationAccessGranted,
  openNotificationAccessSettings,
} from '../services/mediaControl';
import { useMediaPlaybackStore } from '../store/useMediaPlaybackStore';
import { glassBlur, radius, shadowFloating } from '../theme';
import type { MediaCommand } from '../../modules/media-controller/src/MediaController.types';

/**
 * 折りたたみ時の円形ボタンの直径。
 *
 * 他の丸ボタン (現在地・音声ガイド・PiP = 44px) と同じ外枠に統一してある。
 */
const COLLAPSED_SIZE = 44;

/** 折りたたみボタンの内側に置くジャケット画像の直径 (一回り小さめ)。 */
const COLLAPSED_ART_SIZE = 36;

/** メディア操作ボタンのアイコンサイズ。 */
const ICON_SIZE = 20;

/** 展開カード内の丸型ジャケットサムネイルの直径。 */
const CARD_ART_SIZE = 44;

/** ジャケット切替アニメの時間 (ms)。 */
const JACKET_FADE_MS = 320;

/**
 * ジャケット画像を**クロスフェード + 軽いスケール (0.88 → 1.0)** で切り替える。
 *
 * 前のジャケットを下敷きに残したまま、新しいジャケットを
 * 透明 + 縮小状態からフェードインさせるので、
 * 曲が変わっても一瞬白く飛んだりちらついたりしない。
 * アニメが終わったら下敷きを外してメモリを解放する。
 */
function FadingJacket({ uri, size }: { uri: string; size: number }): React.JSX.Element {
  const [frame, setFrame] = useState<{ uri: string; prev: string | null }>(() => ({ uri, prev: null }));
  const [progress] = useState(() => new Animated.Value(1));

  useEffect(() => {
    // 同じ画像なら何もしない (同期の再取得で uri が変わっていないとき)。
    if (uri === frame.uri) return undefined;

    // effect 内で同期的に setState しないため、マイクロタスクへ逃がす。
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setFrame((current) => ({ uri, prev: current.uri }));
      progress.setValue(0);
      Animated.timing(progress, {
        toValue: 1,
        duration: JACKET_FADE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (!finished) return;
        // 完了したら下敷き (前のジャケット) を外す。
        setFrame((current) => ({ uri: current.uri, prev: null }));
      });
    });

    return () => {
      cancelled = true;
    };
  }, [uri, frame.uri, progress]);

  return (
    <View style={[styles.jacketClip, { width: size, height: size }]}>
      {/* 下敷き: 前のジャケット (新しい画像のデコード中も色が消えない)。 */}
      {frame.prev ? <Image source={{ uri: frame.prev }} style={styles.jacketLayer} /> : null}
      <Animated.Image
        source={{ uri: frame.uri }}
        style={[
          styles.jacketLayer,
          {
            opacity: progress,
            transform: [
              { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

/**
 * 外部メディアアプリ (YouTube Music / Spotify など) の操作コントローラー。
 *
 * - **折りたたみ (既定)**: 直径 44px の白い丸ボタン (現在地・音声ボタンと
 *   同じ外枠)。その内側に直径 36px の円形ジャケットを中央配置する。
 *   音楽が完全に止まっているとき・画像が届く前は音符アイコン。
 * - **展開**: タップするとすりガラスカード (丸型ジャケット + 曲名 +
 *   アーティスト名 + 前へ / 再生・一時停止 / 次へ) がボタンの下に現れる。
 *   カードは**絶対配置**なので自分の高さでレイアウトを押し広げない —
 *   下のボタン群の移動は呼び出し側 (`NavFloatingButtons`) が
 *   **同じ `progress` (スプリング) で `translateY` 駆動**するため、
 *   カードとボタンが完全に同期してヌルッと動く (カクつかない)。
 *   通知リスナー権限が無いときは許可を促すリンクも出す。
 * - **ジャケットのキャッシュ**: 曲の切り替え直後に Android 側のメタデータが
 *   一瞬空になっても、直前のジャケットを保持して表示し続ける
 *   (音符アイコンへ戻すのは音楽が完全に停止したときだけ)。
 *   新しいジャケットへはクロスフェード + スケールで滑らかに切り替える
 *   ({@link FadingJacket})。
 * - 再生状態とジャケットは OS の MediaSession から 2 秒ごとに同期する
 *   (`useMediaPlaybackSync`) ので、押すたびに状態を反転させる
 *   楽観的な表示は不要になった。
 * - メディアキーに対応しない端末 (iOS / Expo Go) では描画しない。
 *
 * 開閉の状態とスプリング (`progress`) は呼び出し側が持ち、
 * カードの高さは `onCardLayout` で報告する。
 */
export function MediaControlBar({
  expanded,
  progress,
  mounted,
  onToggle,
  onCardLayout,
}: {
  /** 展開中か (呼び出し側が持つ状態)。 */
  expanded: boolean;
  /** 開閉を駆動する共有スプリング値 (0 = 折りたたみ, 1 = 展開)。 */
  progress: Animated.Value;
  /** 展開カードを実 DOM に載せているか (閉じアニメが終わってから外す)。 */
  mounted: boolean;
  /** 折りたたみボタン・閉じるボタンの押下。 */
  onToggle: () => void;
  /** 展開カードの高さが確定・変化したときに呼ばれる (ボタン移動量の計算用)。 */
  onCardLayout: (height: number) => void;
}): React.JSX.Element | null {
  const palette = useAppTheme();
  const playback = useMediaPlaybackStore((s) => s.playback);

  /** 通知リスナー権限 (「通知へのアクセス」) の許可状態。展開時に再確認する。 */
  const [notificationGranted, setNotificationGranted] = useState(false);

  // 開くたびに権限状態を取り直す (設定画面で許可して戻ってきた場合に対応)。
  useEffect(() => {
    if (!expanded) return undefined;
    // マイクロタスクへ逃がしてから確認する (effect 内の同期 setState を避ける)。
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setNotificationGranted(isNotificationAccessGranted());
    });
    return () => {
      cancelled = true;
    };
  }, [expanded]);

  // 直前に届いたジャケットを保持する (曲替わり直後の空メタデータで消えないように)。
  // ref ではなく state に持つ (描画中に参照してよい値であるため)。
  const [cachedArt, setCachedArt] = useState<string | null>(null);
  useEffect(() => {
    const albumArt = playback.albumArt;
    if (albumArt == null || albumArt.length === 0) return undefined;
    // マイクロタスクへ逃がしてから保存する (effect 内の同期 setState を避ける)。
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setCachedArt(albumArt);
    });
    return () => {
      cancelled = true;
    };
  }, [playback.albumArt]);

  // 表示に使うジャケット。再生中は空メタデータの瞬間もキャッシュで覆う。
  const isPlaying = playback.isPlaying;
  const art =
    playback.albumArt != null && playback.albumArt.length > 0
      ? playback.albumArt
      : isPlaying
        ? cachedArt
        : null;
  const hasArt = art != null && art.length > 0;

  const expandedOpacity = useMemo(
    () => progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0, 1] }),
    [progress],
  );
  const expandedScale = useMemo(
    () => progress.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }),
    [progress],
  );

  // メディアキー操作に対応しない端末では出さない。
  if (!isMediaControlAvailable()) return null;

  /** メディアキーを 1 回送る。 */
  const send = (command: MediaCommand): void => {
    dispatchMediaCommand(command);
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      {/* --- 折りたたみ: 白い丸ボタン (内側にジャケット / 音符) --- */}
      <Pressable
        style={({ pressed }) => [
          styles.circle,
          glassBlur,
          { backgroundColor: palette.glass, borderColor: palette.border },
          pressed && styles.pressed,
        ]}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={
          playback.title
            ? `再生中のメディア ${playback.title}。操作を表示する`
            : 'メディア操作を表示する'
        }
      >
        {/* 音楽が完全に止まっているとき / 画像が届く前は音符アイコン。
            再生中は空メタデータの瞬間もキャッシュしたジャケットを維持する。 */}
        {hasArt && isPlaying ? (
          <FadingJacket uri={`data:image/png;base64,${art}`} size={COLLAPSED_ART_SIZE} />
        ) : (
          <Ionicons name="musical-notes" size={22} color={palette.text} />
        )}
        {/* 再生中は右下に小さな再生マークを出す。 */}
        {isPlaying ? (
          <View style={[styles.playingDot, { backgroundColor: palette.accent }]}>
            <Ionicons name="play" size={9} color={palette.onAccent} />
          </View>
        ) : null}
      </Pressable>

      {/* --- 展開: すりガラスカード (ジャケット + 曲名 + 操作) ---
          絶対配置なのでレイアウトを押し広げない。下のボタン群は
          呼び出し側が同じスプリングで translateY して追従する。 */}
      {mounted ? (
        <Animated.View
          onLayout={(event) => onCardLayout(event.nativeEvent.layout.height)}
          style={[
            styles.card,
            glassBlur,
            { backgroundColor: palette.glass, borderColor: palette.border },
            { opacity: expandedOpacity, transform: [{ scale: expandedScale }] },
          ]}
          pointerEvents={expanded ? 'auto' : 'none'}
          accessibilityElementsHidden={!expanded}
          importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
        >
          {/* 1 段目: 丸型ジャケット + 曲名 / アーティスト名 */}
          <View style={styles.cardInfoRow}>
            {hasArt ? (
              <FadingJacket uri={`data:image/png;base64,${art}`} size={CARD_ART_SIZE} />
            ) : (
              <View style={[styles.cardArtFallback, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name="musical-notes" size={18} color={palette.textMuted} />
              </View>
            )}
            <View style={styles.cardText}>
              <Text style={[styles.cardTitle, { color: palette.text }]} numberOfLines={1}>
                {playback.title ?? '再生中の曲はありません'}
              </Text>
              <Text style={[styles.cardArtist, { color: palette.textSecondary }]} numberOfLines={1}>
                {playback.artist ?? (hasArt || playback.title ? 'アーティスト不明' : 'メディアアプリで再生してください')}
              </Text>
            </View>
          </View>

          {/* 2 段目: 前へ / 再生・一時停止 / 次へ / 閉じる */}
          <View style={styles.cardButtonsRow}>
            <MediaButton
              icon="play-back"
              label="前の曲へ"
              color={palette.text}
              onPress={() => send('previous')}
            />
            <MediaButton
              icon={isPlaying ? 'pause' : 'play'}
              label={isPlaying ? '一時停止' : '再生'}
              color={palette.accent}
              onPress={() => send('playPause')}
            />
            <MediaButton
              icon="play-forward"
              label="次の曲へ"
              color={palette.text}
              onPress={() => send('next')}
            />
            <MediaButton
              icon="chevron-down"
              label="メディア操作を閉じる"
              color={palette.textMuted}
              onPress={onToggle}
            />
          </View>

          {/* 通知リスナー権限が無いときだけ出す導線リンク。 */}
          {!notificationGranted ? (
            <Pressable
              style={({ pressed }) => [styles.permissionLink, pressed && styles.pressed]}
              onPress={() => {
                openNotificationAccessSettings();
              }}
              accessibilityRole="link"
              accessibilityLabel="通知アクセスの許可設定を開く"
            >
              <Text style={[styles.permissionText, { color: palette.textSecondary }]} numberOfLines={2}>
                ジャケット画像・曲名を表示するには通知アクセスを許可 ＞
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

/** メディア操作バーの中の 1 つのボタン。 */
function MediaButton({
  icon,
  label,
  color,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  color: string;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <Ionicons name={icon} size={ICON_SIZE} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  /** 折りたたみボタンを置く枠。カードは絶対配置なので高さは固定。 */
  wrapper: {
    width: 248,
    height: COLLAPSED_SIZE,
    alignItems: 'flex-end',
  },
  /** 折りたたみボタン (現在地・音声ボタンと同じ 44px の白い丸)。 */
  circle: {
    width: COLLAPSED_SIZE,
    height: COLLAPSED_SIZE,
    borderRadius: COLLAPSED_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowFloating,
  },
  playingDot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** 展開時のすりガラスカード。ボタンの直下 (8dp 間隔) に絶対配置する。 */
  card: {
    position: 'absolute',
    top: COLLAPSED_SIZE + 8,
    right: 0,
    width: 248,
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.card,
    borderWidth: 1,
    ...shadowFloating,
  },
  cardInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardArtFallback: {
    width: CARD_ART_SIZE,
    height: CARD_ART_SIZE,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardText: {
    flex: 1,
    gap: 1,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  cardArtist: {
    fontSize: 11,
  },
  cardButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  permissionLink: {
    alignSelf: 'flex-start',
  },
  permissionText: {
    fontSize: 11,
    textDecorationLine: 'underline',
  },
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
  /** ジャケットを丸くクリップする器。 */
  jacketClip: {
    borderRadius: 999,
    overflow: 'hidden',
  },
  /** クロスフェードの画像レイヤー共通。 */
  jacketLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
  },
});
