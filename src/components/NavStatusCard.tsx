import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useEffect, useState } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SpringIn } from './AnimatedPrimitives';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { useAppTheme } from '../hooks/useAppTheme';
import { useSelectedRoute } from '../hooks/useActiveRoute';
import { fetchRoute } from '../services/routing';
import { stopVoice } from '../services/voice';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useToastStore } from '../store/useToastStore';
import { glassBlur, radius, shadowFloating } from '../theme';
import type { SearchResult } from '../types';
import { formatClock, formatDistanceWithUnit, formatDurationShort } from '../utils/format';

/**
 * ナビ中の最下部ステータスカード。
 *
 * 四隅がすべて丸いフローティングカードとして画面の下に浮く。
 * 上段に残り時間・到着・残り距離の 3 カラム (**タップでクイックメニューを開閉**)、
 * 下段に「ルート変更」と「× 終了」の 2 ボタンを置く。
 *
 * **クイックメニュー** (ステータス行をタップすると上へ展開 / もう一度タップで格納):
 * - 1 段目: ＋ 経由地を追加 (全幅) / 再検索 (現在地からルートを取り直す) / 音声 (ON / OFF)
 * - 2 段目: 実走ペース (オートポーズ除外の実走平均速度で ETA を出す / 自転車のみ)
 * - 3 段目: 案内を終了 (2 段階確認つきの赤ボタン)
 *
 * 展開アニメーションは不透明度と平行移動のみ (`useNativeDriver: true`)。
 */

/** 「案内終了」の確認表示を保持する時間 (ms)。 */
const EXIT_CONFIRM_TIMEOUT_MS = 3000;
/** クイックメニューの開閉アニメーション時間 (ms)。 */
const MENU_ANIMATION_MS = 200;

/** クイックメニューの大きめボタン (走行中でも押しやすい 52pt)。 */
function QuickMenuButton({
  icon,
  label,
  onPress,
  disabled = false,
  active = false,
  danger = false,
  wide = false,
  accessibilityLabel,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  danger?: boolean;
  /** true でメニュー幅いっぱいに広げる (1 列の全幅ボタン)。 */
  wide?: boolean;
  accessibilityLabel?: string;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <Pressable
      style={({ pressed }) => [
        styles.quickButton,
        { backgroundColor: palette.surfaceAlt },
        danger && { backgroundColor: palette.dangerStrong },
        active && { backgroundColor: palette.accentSoft },
        wide && styles.quickButtonWide,
        pressed && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
    >
      <Ionicons
        name={icon}
        size={19}
        color={danger ? '#FFFFFF' : active ? palette.accent : palette.text}
      />
      <Text
        style={[
          styles.quickButtonText,
          { color: danger ? '#FFFFFF' : active ? palette.accent : palette.text },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export const NavStatusCard = memo(function NavStatusCard(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const navProgress = useAppStore((state) => state.navProgress);
  const route = useSelectedRoute();
  const voiceMuted = useSettingsStore((state) => state.settings.voiceMuted);
  const toggleVoiceMute = useSettingsStore((state) => state.toggleVoiceMute);
  const realRideEta = useSettingsStore((state) => state.settings.realRideEta);
  const travelMode = useAppStore((state) => state.travelMode);
  const isRerouting = useAppStore((state) => state.isRerouting);

  /* --- クイックメニューの開閉 (フェード + スライド / ネイティブドライバ) --- */
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  // 描画ごとに新しい Animated.Value を作らず、保持したいので state の初期値にする
  // (ToastHost と同じパターン)。
  const [menuAnim] = useState(() => ({
    opacity: new Animated.Value(0),
    offset: new Animated.Value(16),
  }));

  /* --- 「案内終了」の 2 段階確認 --- */
  const [confirmExit, setConfirmExit] = useState(false);

  // 確認表示は 3 秒で戻す (誤タップ保険)。
  useEffect(() => {
    if (!confirmExit) return;
    const timer = setTimeout(() => setConfirmExit(false), EXIT_CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [confirmExit]);

  /** メニューを閉じて状態を初期化する。 */
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    Animated.parallel([
      Animated.timing(menuAnim.opacity, {
        toValue: 0,
        duration: MENU_ANIMATION_MS - 40,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(menuAnim.offset, {
        toValue: 16,
        duration: MENU_ANIMATION_MS - 40,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) {
        setMenuMounted(false);
        setConfirmExit(false);
      }
    });
  }, [menuAnim]);

  /** ステータス行タップでメニューを開閉する。 */
  const toggleMenu = useCallback(() => {
    if (menuOpen) {
      closeMenu();
      return;
    }
    setMenuMounted(true);
    setMenuOpen(true);
    Animated.parallel([
      Animated.timing(menuAnim.opacity, {
        toValue: 1,
        duration: MENU_ANIMATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(menuAnim.offset, {
        toValue: 0,
        duration: MENU_ANIMATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [menuOpen, menuAnim, closeMenu]);

  /** ルートを現在地から取り直す (waypoints を維持 / 追加できる)。成功したかを返す。 */
  const rerouteWith = useCallback(
    async (waypoints: SearchResult[], successMessage: string): Promise<boolean> => {
      // GPX コース読み込み中に手動リルートしたらコースモードを解除
      // (サーバールートの計算に戻る)。
      useAppStore.getState().setGpxCourse(null);
      const store = useAppStore.getState();
      const location = useLocationStore.getState();
      const current = location.demoPosition ?? location.position;

      if (!current || !store.destination) {
        useToastStore.getState().show('現在地を取得できません');
        return false;
      }
      if (useAppStore.getState().isRerouting) return false;

      // 「リルート中...」バナー + 音声 (useNavVoice が検知して鳴らす)。
      store.setRerouting(true);
      try {
        const plan = await fetchRoute(
          { latitude: current.latitude, longitude: current.longitude },
          { latitude: store.destination.latitude, longitude: store.destination.longitude },
          store.travelMode,
          undefined,
          waypoints.map((waypoint) => ({
            latitude: waypoint.latitude,
            longitude: waypoint.longitude,
          })),
          // 再経路探索でも「安心 (歩道優先)」の方針を引き継ぐ。
          store.routePolicy,
        );
        const next = useAppStore.getState();
        next.setRoutePlan(next.travelMode, plan);
        // ルートが変わったので進捗は作り直す。
        next.setNavProgress(null);
        useToastStore.getState().show(successMessage);
        return true;
      } catch {
        useToastStore.getState().show('ルートの再検索に失敗しました');
        return false;
      } finally {
        useAppStore.getState().setRerouting(false);
      }
    },
    [],
  );

  /** 手動リルート: 現在地から目的地まで (経由地は維持)。 */
  const manualReroute = useCallback(async () => {
    closeMenu();
    await rerouteWith(useAppStore.getState().waypoints, '現在地からルートを再検索しました');
  }, [closeMenu, rerouteWith]);

  /** ルート変更: ルートは残したまま、ルート選択画面へ戻る。 */
  const changeRoute = () => {
    // 鳴っている音声を即座に止める (ナビ終了後も裏で鳴り続けるのを防ぐ)。
    stopVoice();
    useAppStore.getState().exitNavigation();
  };

  /** 終了: 目的地とルート候補をすべて消してホームへ戻る。 */
  const stopNavigation = () => {
    stopVoice();
    useAppStore.getState().resetDestination();
  };

  /** メニュー内の「案内終了」: 1 回目で確認、2 回目で実行。 */
  const exitWithConfirm = () => {
    if (!confirmExit) {
      setConfirmExit(true);
      return;
    }
    stopNavigation();
  };

  const remainingDuration = navProgress?.remainingDuration ?? 0;
  const remainingDistance = navProgress?.remainingDistance ?? 0;
  const eta = navProgress?.eta ?? null;

  // 進捗率 = 進んだ距離 ÷ ルート全体の距離。
  const totalDistance = route?.distance ?? 0;
  const traveled = navProgress?.distanceAlong ?? 0;
  const progress =
    totalDistance > 0 ? Math.max(0, Math.min(1, traveled / totalDistance)) : 0;

  const menuStyle = {
    opacity: menuAnim.opacity,
    transform: [{ translateY: menuAnim.offset }],
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      {/*
        クイックメニュー (ステータスカードの上に浮く)。
        開いていないあいだはタッチを透過させる。
      */}
      {menuMounted && (
        <Animated.View
          style={[
            styles.menuCard,
            { backgroundColor: palette.glass, borderColor: palette.border },
            menuStyle,
          ]}
          pointerEvents={menuOpen ? 'box-none' : 'none'}
          accessibilityViewIsModal={menuOpen}
        >
          <>
            <View style={styles.menuHeader}>
              <Text style={[styles.menuTitle, { color: palette.textSecondary }]}>
                クイック操作
              </Text>
              <Pressable
                style={({ pressed }) => [styles.menuClose, pressed && styles.buttonPressed]}
                onPress={closeMenu}
                accessibilityRole="button"
                accessibilityLabel="クイックメニューを閉じる"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={18} color={palette.textSecondary} />
              </Pressable>
            </View>

            {/*
              1 段目: 経由地を追加 (全幅) / 再検索 / 音声 (2 列)。
              2 段目: 実走ペース (全幅・自転車モードのみ)。
              3 段目: 案内を終了 (全幅・赤)。
            */}
            <View style={styles.menuGrid}>
              <QuickMenuButton
                wide
                icon="add-circle-outline"
                label="＋ 経由地を追加"
                onPress={() => {
                  closeMenu();
                  useAppStore.getState().startWaypointPick('navigating');
                }}
                accessibilityLabel="経由地を追加する。ルート沿いの立ち寄りスポットを検索して追加する"
              />
              <QuickMenuButton
                icon="sync"
                label="再検索"
                onPress={() => void manualReroute()}
                disabled={isRerouting}
                accessibilityLabel="現在地からルートを再検索する"
              />
              <QuickMenuButton
                icon={voiceMuted ? 'volume-mute' : 'volume-high'}
                label={voiceMuted ? '音声 オフ' : '音声 オン'}
                onPress={toggleVoiceMute}
                active={!voiceMuted}
                accessibilityLabel={
                  voiceMuted ? '音声案内をオンにする' : '音声案内をミュートにする'
                }
              />
              {/* 自転車モードのときだけ: 実走平均速度ベースの ETA 切り替え。 */}
              {travelMode === 'cycling' ? (
                <QuickMenuButton
                  wide
                  icon="speedometer-outline"
                  label={
                    realRideEta
                      ? '実走ペース オン（平均速度連動）'
                      : '実走ペース オフ（平均速度連動）'
                  }
                  onPress={() => {
                    const store = useSettingsStore.getState();
                    const next = !store.settings.realRideEta;
                    store.update({ realRideEta: next });
                    useToastStore
                      .getState()
                      .show(
                        next
                          ? '実走ペースで到着予測します'
                          : '基準速度で到着予測します',
                      );
                  }}
                  active={realRideEta}
                  accessibilityLabel={
                    realRideEta
                      ? '実走平均速度ベースの到着予測をオフにする'
                      : '実走平均速度ベースの到着予測をオンにする'
                  }
                />
              ) : null}
              <QuickMenuButton
                wide
                icon="stop-circle-outline"
                label={confirmExit ? 'もう一度タップで終了' : '案内を終了'}
                onPress={exitWithConfirm}
                danger
                accessibilityLabel="ナビゲーションを終了する"
              />
            </View>
          </>
        </Animated.View>
      )}

      {/* サイクリングコンピュータはナビ開始時にバネでぽんと現れる。 */}
      <SpringIn style={styles.cardSpring}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: palette.glass,
            borderColor: palette.border,
            marginBottom: insets.bottom + 8,
          },
        ]}
      >
        <LiquidGlassOverlay borderRadius={24} />
        {/*
          ステータス行 (残り時間・到着・残り距離)。
          タップでクイックメニューを開閉する。走行中でも押しやすいよう
          行全体がタップ領域。
        */}
        <Pressable
          style={styles.statsRow}
          onPress={toggleMenu}
          accessibilityRole="button"
          accessibilityLabel={
            menuOpen
              ? 'クイックメニューを閉じる'
              : 'クイックメニューを開く'
          }
          accessibilityState={{ expanded: menuOpen }}
        >
          <View style={styles.stat}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>残り時間</Text>
            <Text style={[styles.statValueAccent, { color: palette.accent }]}>
              {formatDurationShort(remainingDuration)}
            </Text>
            <View style={[styles.progressTrack, { backgroundColor: palette.surfaceAlt }]}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.round(progress * 100)}%`, backgroundColor: palette.accent },
                ]}
              />
            </View>
          </View>

          <View style={styles.stat}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>到着</Text>
            <Text style={[styles.statValue, { color: palette.text }]}>
              {eta ? formatClock(eta) : '--'}
            </Text>
          </View>

          <View style={styles.stat}>
            <Text style={[styles.statLabel, { color: palette.textMuted }]}>残り距離</Text>
            <Text style={[styles.statValue, { color: palette.text }]}>
              {formatDistanceWithUnit(remainingDistance)}
            </Text>
          </View>

          {/* 展開できることが分かる丸いシェブロン。 */}
          <View style={styles.chevronBox}>
            <Ionicons
              name={menuOpen ? 'chevron-down' : 'chevron-up'}
              size={15}
              color={palette.textMuted}
            />
          </View>
        </Pressable>

        <View style={styles.actionsRow}>
          <Pressable
            style={({ pressed }) => [
              styles.changeButton,
              { backgroundColor: palette.surfaceAlt },
              pressed && styles.buttonPressed,
            ]}
            onPress={changeRoute}
            accessibilityRole="button"
            accessibilityLabel="ルートを変更する"
          >
            <Ionicons name="git-branch" size={16} color={palette.text} />
            <Text style={[styles.changeText, { color: palette.text }]}>ルート変更</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.stopButton,
              { backgroundColor: palette.dangerStrong },
              pressed && styles.buttonPressed,
            ]}
            onPress={stopNavigation}
            accessibilityRole="button"
            accessibilityLabel="ナビを終了"
          >
            <Text style={styles.stopText}>× 終了</Text>
          </Pressable>
        </View>
      </View>
      </SpringIn>
    </View>
  );
});

const styles = StyleSheet.create({
  cardSpring: {
    width: '100%',
  },
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  /** クイックメニューの浮きカード (ステータスカードの上)。 */
  menuCard: {
    marginHorizontal: 12,
    marginBottom: 8,
    borderRadius: radius.card,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 12,
    ...glassBlur,
    ...shadowFloating,
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 2,
    paddingRight: 2,
  },
  /** 見切れないように行高を確保したタイトル。 */
  menuTitle: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
    flex: 1,
  },
  /** 「×」閉じるボタン (当たり判定を確保)。 */
  menuClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  /** 2 列グリッドの各ボタン (1 行 2 個で大きく)。 */
  quickButton: {
    flexGrow: 1,
    flexBasis: '46%',
    height: 52,
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  /** メニュー幅いっぱいに広げる全幅ボタン (実走ペース・案内終了)。 */
  quickButtonWide: {
    flexBasis: '100%',
  },
  quickButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  card: {
    marginHorizontal: 12,
    borderRadius: radius.card,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 16,
    gap: 14,
    ...glassBlur,
    ...shadowFloating,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 6,
  },
  /** シェブロンは行の中央に置く (stretch の影響を受けないように)。 */
  chevronBox: {
    alignSelf: 'center',
  },
  stat: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  statValue: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statValueAccent: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    alignSelf: 'stretch',
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: 3,
    borderRadius: 2,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  changeButton: {
    flex: 1,
    height: 48,
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  changeText: {
    fontSize: 14,
    fontWeight: '700',
  },
  stopButton: {
    flex: 1,
    height: 48,
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  buttonPressed: {
    opacity: 0.75,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
});
