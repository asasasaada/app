import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { useToastStore } from '../store/useToastStore';
import { FadeUpIn } from './AnimatedPrimitives';
import { glassBlur, radius, shadow, shadowFloating, spacing } from '../theme';
import { fetchRoute } from '../services/routing';
import { stopVoice, playVoiceQueue } from '../services/voice';

/** ドラッグハンドルの色 (ライト / ダーク共通のシンプルグレー)。 */
const HANDLE_COLOR = '#CBD5E1';

/**
 * 経由地に到着したときの専用ボトムシート (v2.1.2)。
 *
 * 「経由地に到着しました」 + 経由地名を見せて、
 *
 * - **▶ 次の目的地へ出発する**: 完了した経由地を取り除き、
 *   現在地 (生の GPS 座標 + 進行方位) から最終目的地へのルートを
 *   即再検索して案内を再開する。
 * - **☕ 買い物・休憩する（待機）**: シートをコンパクトバナー
 *   (`経由地で休憩中 — タップで次の目的地へ出発`) へ縮小する。
 *   買い物・休憩が終わったらバナーをタップして出発。
 *
 * 登場アニメーションは標準 `Animated` (useNativeDriver) の
 * `FadeUpIn` を使う (reanimated は使わない)。
 */
export const WaypointArrivalSheet = memo(function WaypointArrivalSheet(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();

  const waypointArrival = useAppStore((state) => state.waypointArrival);
  const departFromWaypoint = useAppStore((state) => state.departFromWaypoint);
  const restAtWaypoint = useAppStore((state) => state.restAtWaypoint);

  /** 出発処理 (リルート) の二重実行を防ぐ。 */
  const departingRef = useRef(false);
  const [departing, setDeparting] = useState(false);

  /**
   * 次の目的地へ出発する。
   *
   * 1. 完了した経由地 (waypoints[0]) を取り除き、シートを閉じる。
   * 2. 生の GPS 座標 + 進行方位を始点に、**最終目的地** (残りの経由地を
   *    順番に通る) へのルートを再検索する。
   * 3. 進捗を作り直して案内を即再開する (リルートと同じ流れ)。
   */
  const handleDepart = useCallback(async () => {
    if (departingRef.current) return;
    departingRef.current = true;
    setDeparting(true);

    const store = useAppStore.getState();
    const location = useLocationStore.getState();
    // リルートと同じく「補正なしの生の現在地 + 進行方位」で再検索する
    // (吸着座標を使うと来た道へ戻る案内になる — v2.1.1)。デモ走行中は疑似位置。
    const rawOrigin = location.demoPosition ?? location.position;
    const rawHeading = location.heading ?? undefined;
    const destination = store.destination;

    // 先にシートを閉じて経由地を取り除く (残りの経由地で再検索する)。
    departFromWaypoint();
    // 案内中の音声を止めてから出発の音声へ切り替える。
    stopVoice();

    if (!rawOrigin || !destination) {
      // 現在地が不明のときはナビを続行できない (通常起こらない)。
      useToastStore.getState().show('現在地を取得できません');
      departingRef.current = false;
      setDeparting(false);
      return;
    }

    try {
      const remainingWaypoints = useAppStore.getState().waypoints;
      const plan = await fetchRoute(
        { latitude: rawOrigin.latitude, longitude: rawOrigin.longitude },
        { latitude: destination.latitude, longitude: destination.longitude },
        store.travelMode,
        undefined,
        remainingWaypoints.map((waypoint) => ({
          latitude: waypoint.latitude,
          longitude: waypoint.longitude,
        })),
        store.routePolicy,
        rawHeading,
      );
      const next = useAppStore.getState();
      next.setRoutePlan(next.travelMode, plan);
      // ルートが変わったので進捗は作り直す (案内を即再開)。
      next.setNavProgress(null);
      playVoiceQueue(['start']);
      useToastStore
        .getState()
        .show(remainingWaypoints.length > 0 ? '次の経由地へ出発します' : '目的地へ出発します');
    } catch {
      useToastStore.getState().show('ルートの再検索に失敗しました');
    } finally {
      departingRef.current = false;
      setDeparting(false);
    }
  }, [departFromWaypoint]);

  return (
    <View style={[styles.wrapper, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
      {/* 登場はフェード + スライドアップ。閉じは条件マウント解除のため即時。 */}
      <FadeUpIn offset={18} duration={240}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: palette.sheet },
            glassBlur,
          ]}
        >
          {/* ハンドルバー */}
          <View style={[styles.handle, { backgroundColor: HANDLE_COLOR }]} />

          {/* 到着の合図 — 青い丸に旗アイコン */}
          <View style={[styles.checkCircle, { backgroundColor: palette.accent }, shadow(2)]}>
            <Ionicons name="flag" size={26} color={palette.onAccent} />
          </View>

          <Text style={[styles.title, { color: palette.text }]}>経由地に到着しました</Text>
          <Text style={[styles.subtitle, { color: palette.textSecondary }]} numberOfLines={1}>
            {waypointArrival?.name ?? ''}
          </Text>

          {/* 次の目的地へ出発 */}
          <Pressable
            style={({ pressed }) => [
              styles.primaryButton,
              { backgroundColor: palette.accent },
              pressed && styles.pressed,
              departing && styles.disabled,
            ]}
            onPress={() => void handleDepart()}
            disabled={departing}
            accessibilityRole="button"
            accessibilityLabel="経由地を出発して次の目的地への案内を再開する"
          >
            <Ionicons name="play" size={16} color={palette.onAccent} />
            <Text style={[styles.primaryButtonText, { color: palette.onAccent }]}>
              次の目的地へ出発する
            </Text>
          </Pressable>

          {/* 買い物・休憩 (シートをコンパクトバナーへ縮小) */}
          <Pressable
            style={({ pressed }) => [
              styles.secondaryButton,
              { backgroundColor: palette.surfaceAlt },
              pressed && styles.pressed,
            ]}
            onPress={restAtWaypoint}
            accessibilityRole="button"
            accessibilityLabel="経由地で買い物や休憩をする。シートを閉じて待機し、タップで出発できる"
          >
            <Ionicons name="cafe-outline" size={16} color={palette.text} />
            <Text style={[styles.secondaryButtonText, { color: palette.text }]}>
              買い物・休憩する（待機）
            </Text>
          </Pressable>
        </View>
      </FadeUpIn>
    </View>
  );
});

/**
 * 休憩中のコンパクトバナー。
 *
 * 「経由地で休憩中 — タップで次の目的地へ出発」を 1 行で見せて、
 * タップで出発 (リルート + 案内再開) する。休憩中もナビは生きており、
 * 自動ポーズ (サイコン) は通常どおり働く。
 */
export const WaypointRestBanner = memo(function WaypointRestBanner(): React.JSX.Element | null {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const handleDepart = async (): Promise<void> => {
    // シートと同じ出発処理を呼ぶ (バナーからは直接マウントされていないため、
    // ストア経由で休憩状態を解除してから出発する)。
    const { departFromWaypoint: depart } = useAppStore.getState();
    const location = useLocationStore.getState();
    const rawOrigin = location.demoPosition ?? location.position;
    const rawHeading = location.heading ?? undefined;
    const destination = useAppStore.getState().destination;

    depart();
    stopVoice();

    if (!rawOrigin || !destination) {
      useToastStore.getState().show('現在地を取得できません');
      return;
    }

    try {
      const remainingWaypoints = useAppStore.getState().waypoints;
      const plan = await fetchRoute(
        { latitude: rawOrigin.latitude, longitude: rawOrigin.longitude },
        { latitude: destination.latitude, longitude: destination.longitude },
        useAppStore.getState().travelMode,
        undefined,
        remainingWaypoints.map((waypoint) => ({
          latitude: waypoint.latitude,
          longitude: waypoint.longitude,
        })),
        useAppStore.getState().routePolicy,
        rawHeading,
      );
      const next = useAppStore.getState();
      next.setRoutePlan(next.travelMode, plan);
      next.setNavProgress(null);
      playVoiceQueue(['start']);
      useToastStore
        .getState()
        .show(remainingWaypoints.length > 0 ? '次の経由地へ出発します' : '目的地へ出発します');
    } catch {
      useToastStore.getState().show('ルートの再検索に失敗しました');
    }
  };

  return (
    <View
      style={[styles.bannerWrapper, { bottom: insets.bottom + 84 }]}
      pointerEvents="box-none"
    >
      <FadeUpIn offset={10} duration={200}>
        <Pressable
          style={({ pressed }) => [
            styles.banner,
            { backgroundColor: palette.sheet, borderColor: palette.accent },
            glassBlur,
            pressed && styles.pressed,
          ]}
          onPress={() => void handleDepart()}
          accessibilityRole="button"
          accessibilityLabel="休憩を終えて次の目的地へ出発する"
        >
          <Ionicons name="cafe" size={14} color={palette.accent} />
          <Text style={[styles.bannerText, { color: palette.text }]} numberOfLines={1}>
            経由地で休憩中 — タップで次の目的地へ出発
          </Text>
        </Pressable>
      </FadeUpIn>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
  },
  sheet: {
    // 四隅すべてを丸くしたフローティングカード (画面下端から浮く)。
    borderRadius: radius.sheet,
    paddingTop: 8,
    paddingHorizontal: spacing.lg,
    paddingBottom: 24,
    alignItems: 'center',
    ...shadowFloating,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: spacing.md,
  },
  checkCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    marginTop: 4,
    textAlign: 'center',
  },
  primaryButton: {
    alignSelf: 'stretch',
    height: 52,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    marginTop: spacing.lg,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryButton: {
    alignSelf: 'stretch',
    height: 48,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    marginTop: spacing.md,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.6,
  },
  bannerWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 36,
    ...shadow(1),
  },
  bannerText: {
    fontSize: 12,
    fontWeight: '700',
  },
});

/**
 * 経由地到着オーバーレイ (シート / 休憩バナーの切り替え)。
 *
 * - `waypointArrival` があり `waypointResting` が false → 到着シート
 * - `waypointArrival` があり `waypointResting` が true → 休憩バナー
 * - `waypointArrival` が null → 何も出さない
 *
 * MapScreen (ナビ中ブロック) からはこの 1 個だけをマウントする。
 */
export const WaypointArrivalOverlay = memo(function WaypointArrivalOverlay(): React.JSX.Element | null {
  const waypointArrival = useAppStore((state) => state.waypointArrival);
  const waypointResting = useAppStore((state) => state.waypointResting);

  if (waypointArrival == null) return null;
  return waypointResting ? <WaypointRestBanner /> : <WaypointArrivalSheet />;
});
