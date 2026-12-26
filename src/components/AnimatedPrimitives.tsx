import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  PressableProps,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { radius, shadow } from '../theme';

/**
 * アプリ共通のアニメーションプリミティブ。
 *
 * **重要 (クラッシュ防止)**: すべてのアニメーションは
 * React Native 標準 `Animated` + `useNativeDriver: true` で統一し、
 * 動かすのは `transform` (translateY / translateX / scale) と
 * `opacity` だけ。`height` / `maxHeight` はネイティブドライバが
 * 対応しないため、このファイルでは決して動かさない
 * (過去の「Style property 'height' is not supported by native
 * animated module」エラーの再発防止)。
 *
 * ※ `react-native-reanimated` は使わない。開発クライアント APK に
 * ネイティブバイナリが同梱されておらず、import しただけで
 * 「[Worklets] Native part of Worklets doesn't seem to be initialized」
 * で起動時クラッシュするため (再発防止)。
 *
 * - `AnimatedPressable`  : 押し込み scale 反応 (spring 復帰)
 * - `AnimatedSwitch`     : ノブがスプリングで滑るトグルスイッチ
 * - `AnimatedSegmentedControl`: 白いピルが滑るセグメントタブ
 * - `LoadingPulse`       : 待ち表示の呼吸パルス
 * - `FadeUpIn`           : フェード + 微細スライドアップの登場
 * - `SpringIn`           : バネで弾ける登場 (HUD・ピン・カード用)
 */

/** タイミング系の共通イージング (220〜260ms の減速カーブ)。 */
const EASE_OUT_CUBIC = Easing.out(Easing.cubic);

/** 押し込み時の縮小率。 */
const PRESS_SCALE = 0.96;

// ---------------------------------------------------------------------------
// AnimatedPressable
// ---------------------------------------------------------------------------

interface AnimatedPressableProps extends Omit<PressableProps, 'style'> {
  children?: React.ReactNode;
  /** 押し込み時の縮小率 (既定 0.96)。 */
  scaleTo?: number;
  /** 静的スタイルまたは pressed 状態を受け取る関数スタイル。 */
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
}

/**
 * 押すと 0.96 倍に素早く縮み、離すとバネで戻る押下要素。
 *
 * 検索カード・クイック操作・メニュー項目・下部ボタンなど、
 * アプリ中の押せる要素に使う。scale だけを native driver で
 * 動かすので 60fps を維持する。
 *
 * 構造: 外側の Animated.View が見た目 (style) と scale を担い、
 * 内側の absoluteFill な Pressable がタップ面になる。
 * これにより Pressable の関数スタイル型と Animated の
 * style 型の衝突を避けつつ、pressed 連動のスタイルも保つ。
 */
export function AnimatedPressable({
  children,
  scaleTo = PRESS_SCALE,
  style,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: AnimatedPressableProps): React.JSX.Element {
  // 描画ごとに新しい Value を作らない (React Compiler の ref ルール回避)。
  const [scale] = useState(() => new Animated.Value(1));
  const [pressed, setPressed] = useState(false);

  const animateTo = (toValue: number, spring: boolean): void => {
    if (spring) {
      Animated.spring(scale, {
        toValue,
        useNativeDriver: true,
        damping: 13,
        stiffness: 280,
        mass: 0.7,
      }).start();
    } else {
      Animated.timing(scale, {
        toValue,
        duration: 110,
        easing: EASE_OUT_CUBIC,
        useNativeDriver: true,
      }).start();
    }
  };

  const resolvedStyle =
    typeof style === 'function' ? style({ pressed }) : style;

  return (
    <Animated.View style={[resolvedStyle, { transform: [{ scale }] }]}>
      {children}
      <Pressable
        {...rest}
        style={styles.pressFill}
        disabled={disabled}
        onPress={onPress}
        onPressIn={(event) => {
          if (!disabled) {
            setPressed(true);
            animateTo(scaleTo, false);
          }
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          if (!disabled) {
            setPressed(false);
            animateTo(1, true);
          }
          onPressOut?.(event);
        }}
      />
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------
// AnimatedSwitch
// ---------------------------------------------------------------------------

/** スイッチの寸法 (トラック / ノブ)。 */
const SWITCH_TRACK_W = 48;
const SWITCH_TRACK_H = 28;
const SWITCH_KNOB = 22;
const SWITCH_PAD = (SWITCH_TRACK_H - SWITCH_KNOB) / 2;

interface AnimatedSwitchProps {
  /** 現在のオン / オフ。 */
  value: boolean;
  /** 切り替え要求 (ユーザーがタップ)。 */
  onValueChange: (value: boolean) => void;
  /** 操作無効。 */
  disabled?: boolean;
  /** アクセシビリティ用ラベル。 */
  accessibilityLabel?: string;
}

/**
 * つまみがスプリングで左右に滑り、トラックの色が
 * オーバーレイの opacity でふんわり切り替わるスイッチ。
 *
 * 色は native driver で直接動かせないため、
 * 「オフ色ベース + オン色レイヤーの opacity」で表現する
 * (transform / opacity のみ、useNativeDriver: true で統一)。
 */
export function AnimatedSwitch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
}: AnimatedSwitchProps): React.JSX.Element {
  const palette = useAppTheme();
  const [progress] = useState(() => new Animated.Value(value ? 1 : 0));

  useEffect(() => {
    Animated.spring(progress, {
      toValue: value ? 1 : 0,
      useNativeDriver: true,
      damping: 17,
      stiffness: 260,
      mass: 0.8,
    }).start();
  }, [value, progress]);

  const knobTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, SWITCH_TRACK_W - SWITCH_KNOB - SWITCH_PAD * 2],
  });

  return (
    <Pressable
      onPress={() => {
        if (!disabled) onValueChange(!value);
      }}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      <View
        style={[
          styles.switchTrack,
          { backgroundColor: palette.chip },
          disabled && styles.switchDisabled,
        ]}
      >
        {/* オン色のオーバーレイ (opacity でふんわり切り替わる)。 */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: palette.accent, opacity: progress, borderRadius: SWITCH_TRACK_H / 2 },
          ]}
        />
        <Animated.View
          style={[
            styles.switchKnob,
            {
              backgroundColor: palette.surface,
              transform: [{ translateX: knobTranslateX }],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// AnimatedSegmentedControl
// ---------------------------------------------------------------------------

export interface SegmentedItem {
  /** 値 (onChange に渡る)。 */
  key: string;
  /** 表示ラベル。 */
  label: string;
  /** 先頭に付けるアイコン (省略可)。 */
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  /** 選択中の強調色 (省略時は palette.accent / ラベルは palette.text)。 */
  activeColor?: string;
  /** アクセシビリティ用ラベル (省略時は label)。 */
  accessibilityLabel?: string;
}

interface AnimatedSegmentedControlProps {
  /** 選択肢 (等幅で並ぶ)。 */
  segments: readonly SegmentedItem[];
  /** 現在の選択値。 */
  value: string;
  /** 選択が変わったとき。 */
  onChange: (key: string) => void;
  /** 高さ (px・既定 36)。 */
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * 選択中の白い背景ピルが左右に滑るセグメントタブ。
 *
 * ライドログの「履歴一覧 / 走破マップ」「今月 / 通算」、
 * ルート確認の「移動手段」「ルートモード」などで使う。
 * ピルは translateX のスプリングで動く (native driver)。
 */
export function AnimatedSegmentedControl({
  segments,
  value,
  onChange,
  height = 36,
  style,
}: AnimatedSegmentedControlProps): React.JSX.Element {
  const palette = useAppTheme();
  const [containerWidth, setContainerWidth] = useState(0);
  const activeIndex = Math.max(
    0,
    segments.findIndex((segment) => segment.key === value),
  );

  /** ピルの位置 (セグメント index の連続値)。 */
  const [slide] = useState(() => new Animated.Value(activeIndex));

  useEffect(() => {
    Animated.spring(slide, {
      toValue: activeIndex,
      useNativeDriver: true,
      damping: 20,
      stiffness: 240,
      mass: 0.8,
    }).start();
  }, [activeIndex, slide]);

  const pad = 3;
  const segmentWidth =
    containerWidth > 0 ? (containerWidth - pad * 2) / segments.length : 0;

  return (
    <View
      style={[
        styles.segmentContainer,
        { backgroundColor: palette.chip, height, padding: pad },
        style,
      ]}
      onLayout={(event) => {
        const width = event.nativeEvent.layout.width;
        setContainerWidth((previous) =>
          Math.abs(previous - width) > 0.5 ? width : previous,
        );
      }}
    >
      {segmentWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.segmentPill,
            {
              width: segmentWidth,
              backgroundColor: palette.surface,
              transform: [
                {
                  translateX: slide.interpolate({
                    inputRange: [0, Math.max(1, segments.length - 1)],
                    outputRange: [
                      0,
                      segmentWidth * Math.max(1, segments.length - 1),
                    ],
                  }),
                },
              ],
            },
            shadow(1),
          ]}
        />
      ) : null}

      <View style={styles.segmentRow}>
        {segments.map((segment) => {
          const selected = segment.key === value;
          const activeColor = segment.activeColor ?? palette.accent;
          return (
            <Pressable
              key={segment.key}
              style={styles.segmentItem}
              onPress={() => onChange(segment.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={segment.accessibilityLabel ?? segment.label}
            >
              {segment.icon ? (
                <Ionicons
                  name={segment.icon}
                  size={Math.round(height * 0.42)}
                  color={selected ? activeColor : palette.textMuted}
                />
              ) : null}
              <Text
                style={[
                  styles.segmentText,
                  { color: selected ? (segment.activeColor ? activeColor : palette.text) : palette.textMuted },
                ]}
                numberOfLines={1}
              >
                {segment.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// LoadingPulse / FadeUpIn / SpringIn
// ---------------------------------------------------------------------------

interface LoadingPulseProps {
  children: React.ReactNode;
  /** 呼吸の長さ (ms・既定 1100)。 */
  period?: number;
  /** 最も薄いときの不透明度 (既定 0.55)。 */
  minOpacity?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * 落ち着いた呼吸のようなパルス (opacity を 0.55 ↔ 1 で滑らかに往復)。
 *
 * 「ルートを計算しています…」のような待ち表示に使い、
 * 結果が届くたびに表示がガタつく (点滅して見える) のを防ぐ。
 * opacity だけを native driver の無限ループで動かす。
 */
export function LoadingPulse({
  children,
  period = 1100,
  minOpacity = 0.55,
  style,
}: LoadingPulseProps): React.JSX.Element {
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: Math.round(period / 2),
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0,
          duration: Math.round(period / 2),
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
    // マウント中は一定の呼吸を続けるだけなので依存は不要。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View style={[style, { opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [minOpacity, 1] }) }]}>
      {children}
    </Animated.View>
  );
}

interface FadeUpInProps {
  children: React.ReactNode;
  /** 遅延 (ms)。リストの段階出現などに使う。 */
  delay?: number;
  /** 初期オフセット (px・既定 12)。 */
  offset?: number;
  /** 所要時間 (ms・既定 240)。 */
  duration?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * フェード + 微細スライドアップ (translateY: offset → 0) で
 * ふわりと浮かび上がる登場アニメーション。
 *
 * 走行詳細の内容切替や検索結果カードの出現に使う。
 * マウント時に 1 回だけ再生される。
 */
export function FadeUpIn({
  children,
  delay = 0,
  offset = 12,
  duration = 240,
  style,
}: FadeUpInProps): React.JSX.Element {
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration,
      delay,
      easing: EASE_OUT_CUBIC,
      useNativeDriver: true,
    }).start();
    // マウント時のみ再生する (初回マウントがトリガー)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [
            {
              translateY: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [offset, 0],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

interface SpringInProps {
  children: React.ReactNode;
  /** 初期スケール (既定 0.72)。 */
  fromScale?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * 小さく弾むように登場するバネアニメーション
 * (scale 0.72 → 1 + opacity)。ナビ HUD・ピン・
 * サイクリングコンピュータの開閉などに使う。
 */
export function SpringIn({
  children,
  fromScale = 0.72,
  style,
}: SpringInProps): React.JSX.Element {
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.spring(progress, {
      toValue: 1,
      useNativeDriver: true,
      damping: 15,
      stiffness: 240,
      mass: 0.8,
    }).start();
    // マウント時のみ再生する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [
            {
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [fromScale, 1],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  /** 押下面 (外側コンテンツ全体を覆うタップ領域)。 */
  pressFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  switchTrack: {
    width: SWITCH_TRACK_W,
    height: SWITCH_TRACK_H,
    borderRadius: SWITCH_TRACK_H / 2,
    justifyContent: 'center',
    paddingHorizontal: SWITCH_PAD,
  },
  switchKnob: {
    width: SWITCH_KNOB,
    height: SWITCH_KNOB,
    borderRadius: SWITCH_KNOB / 2,
    ...shadow(1),
  },
  switchDisabled: {
    opacity: 0.5,
  },
  segmentContainer: {
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  segmentPill: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: radius.pill,
  },
  segmentRow: {
    flex: 1,
    flexDirection: 'row',
  },
  segmentItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segmentText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
});
