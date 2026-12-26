import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useAppTheme,
  useLiquidGlassDesign,
  useThemeName,
} from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { absoluteFill, glassBlur, radius, shadowFloating, spacing } from '../theme';

interface SubScreenAction {
  /** ボタンに表示する文字。 */
  label: string;
  /** ボタンのアイコン。 */
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  /** 無効かどうか。 */
  disabled?: boolean;
}

interface SubScreenProps {
  /** 画面タイトル。 */
  title: string;
  /** 右上に出す操作ボタン。 */
  action?: SubScreenAction;
  /** 戻るボタンが押されたときの動作。省略時はサブ画面を閉じる。 */
  onBack?: () => void;
  /**
   * 閉じアニメーション付きで閉じる関数を親へ渡す。
   * `exitWith(after)` を呼ぶとスライドアウトを再生し、完了後に
   * `after` (省略時は onBack) を実行する。
   * 「もう一度このコースを走る」のように、閉じきってから次の画面
   * (ルート候補) へ切り替えたい遷移で使う。
   */
  onExitReady?: (exitWith: (after?: () => void) => void) => void;
  /** 画面の中身。 */
  children: React.ReactNode;
}

/**
 * メニューから開く各画面 (お気に入り・履歴・オフラインマップ・設定) の土台。
 *
 * 地図の上に全面のオーバーレイとして描かれ、
 * 左上の戻るボタンで直前の画面へ戻る。
 */
export function SubScreen({
  title,
  action,
  onBack,
  onExitReady,
  children,
}: SubScreenProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const liquidGlass = useLiquidGlassDesign();
  const dark = useThemeName() === 'dark';
  const closeSubScreen = useAppStore((state) => state.closeSubScreen);
  const { width: screenWidth } = useWindowDimensions();

  const handleBackOriginal = onBack ?? closeSubScreen;

  // --- 開閉アニメーション (translateX のみ / native driver) ---
  // iOS / Android ネイティブの階層画面遷移と同じく、
  // 開く: 画面右端から左へスッとスライドイン (250ms・減速カーブ)。
  // 閉じる: 右へスライドアウトしてから実際に閉じる (突然消える違和感の解消)。
  // 全面が不透明なオーバーレイなので、背後のメニュー閉鎖と並行して
  // 動いてもチラつかない (開閉とも opacity は触らない)。
  // 描画ごとに新しい Value を作らない (ref ルール回避)。
  // ※ reanimated は開発クライアント APK にネイティブ同梱が無いため不使用。
  const [progress] = useState(() => new Animated.Value(0));
  /** 閉じアニメーション再生中か (再生後に really 閉じる)。 */
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: 250,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    // マウント時に 1 回だけ再生する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 戻る: 閉じアニメーションを挟んでから元のハンドラを呼ぶ。 */
  const handleBack = () => {
    if (exiting) return;
    setExiting(true);
    Animated.timing(progress, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) handleBackOriginal();
    });
  };

  /**
   * 閉じアニメーション付きで閉じ、完了後に任意の後処理へ切り替える。
   * `after` を省略したときは通常の戻ると同じ (onBack / サブ画面を閉じる)。
   * 親コンポーネントへは onExitReady で 1 回だけ渡す。
   */
  const exitWith = (after?: () => void) => {
    if (exiting) return;
    setExiting(true);
    Animated.timing(progress, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        if (after) after();
        else handleBackOriginal();
      }
    });
  };

  // 親に「閉じる関数」を渡す (マウント後に 1 回)。
  // 親は押下時に exitWith(after) を呼び、閉じきってから次の画面へ進める。
  useEffect(() => {
    onExitReady?.(exitWith);
    // exitWith は progress / exiting のみに依存するため再登録は不要。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const screenTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [screenWidth, 0],
  });

  return (
    <Animated.View
      style={[
        styles.container,
        { backgroundColor: palette.base },
        {
          transform: [{ translateX: screenTranslateX }],
        },
      ]}
    >
      {liquidGlass && (
        <>
          <LinearGradient
            colors={
              dark
                ? ['#082F49', '#134E4A', '#3B0764', '#111827']
                : ['#BAE6FD', '#A7F3D0', '#FDE68A', '#FBCFE8']
            }
            locations={[0, 0.38, 0.72, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={absoluteFill}
            pointerEvents="none"
          />
          <View pointerEvents="none" style={styles.glassBlobTop} />
          <View pointerEvents="none" style={styles.glassBlobBottom} />
        </>
      )}

      {/* 上部余白は安全余白 (ステータスバー分) + 18px。
          端末の時計・バッテリー表示と戻るボタンの間が詰まって
          見えるのを防ぐ (10px → 18px に拡張)。 */}
      <View style={[styles.header, { paddingTop: insets.top + 18 }]}>
        <Pressable
          style={[
            styles.backButton,
            { backgroundColor: palette.glass, borderColor: palette.border },
            glassBlur,
          ]}
          onPress={handleBack}
          accessibilityRole="button"
          accessibilityLabel={`${title}を閉じる`}
        >
          <Ionicons name="chevron-back" size={22} color={palette.text} />
        </Pressable>

        <Text style={[styles.title, { color: palette.text }]} numberOfLines={1}>
          {title}
        </Text>

        {action ? (
          <Pressable
            style={({ pressed }) => [
              styles.actionButton,
              pressed && styles.actionButtonPressed,
            ]}
            onPress={action.onPress}
            disabled={action.disabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: action.disabled }}
            accessibilityLabel={action.label}
          >
            <Ionicons
              name={action.icon}
              size={16}
              color={action.disabled ? palette.textMuted : palette.accent}
            />
            <Text
              style={[
                styles.actionText,
                { color: action.disabled ? palette.textMuted : palette.accent },
              ]}
            >
              {action.label}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.actionSpacer} />
        )}
      </View>

      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    ...absoluteFill,
  },
  glassBlobTop: {
    position: 'absolute',
    top: -90,
    right: -70,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  glassBlobBottom: {
    position: 'absolute',
    bottom: -120,
    left: -80,
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(255, 255, 255, 0.20)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowFloating,
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
  },
  actionButtonPressed: {
    opacity: 0.6,
  },
  actionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  actionSpacer: {
    width: 34,
    height: 34,
  },
});
