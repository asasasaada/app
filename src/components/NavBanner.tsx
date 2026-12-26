import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VOICE_AND_THEN_M } from '../config';
import { useAppTheme } from '../hooks/useAppTheme';
import { useSelectedRoute } from '../hooks/useActiveRoute';
import { useAppStore } from '../store/useAppStore';
import { useToastStore } from '../store/useToastStore';
import type { VoiceKey } from '../assets/voiceAssets';
import { playVoiceQueue } from '../services/voice';
import { directionAndThenVoiceKey, directionVoiceKey } from '../services/voiceGuide';
import { glassBlur, radius, shadowFloating } from '../theme';
import { formatDistanceWithUnit } from '../utils/format';
import { turnDirectionLabel } from '../utils/turnPoints';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { directionIcon, maneuverIcon } from './maneuverIcons';
import { useMapControls } from './MapCanvas';
import { NavDemoControls } from './NavDemoControls';
import { SignalPill } from './SignalPill';
import { WindPill } from './WindIndicator';

/**
 * ナビ中の上部案内バナー。
 *
 * カードに、左のアクセント色の矢印アイコン、
 * 中央の距離と通り名、右の「その先」プレビューを並べる。
 *
 * 矢印アイコンと距離は **ルートのジオメトリから抽出した次の曲がり角**
 * (`navProgress.nextTurn` / `distanceToManeuver` = 沿面距離) に連動する。
 * OSRM の指示テキストは使わない。
 *
 * 逸脱してリルートしている間は「リルート中...」を、
 * 目的地に着いたあとは「目的地周辺に到着しました」を表示する。
 *
 * **タップ操作** (PiP の簡潔表示以外):
 * - タップ: 次の曲がり角の案内をもう一度読み上げる。
 *   ミュート中は鳴らさず、案内文面をトーストで出す。
 * - 長押し (または右端のカメラアイコン): カメラを
 *   「現在地追従」と「ルート全体俯瞰」で切り替える。
 *
 * `compact` を渡すと、PiP (小窓) 用に
 * 「次の曲がり角の矢印と距離だけ」の簡潔な表示になる。
 */
export const NavBanner = memo(function NavBanner({ compact = false }: { compact?: boolean }): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const route = useSelectedRoute();
  const navProgress = useAppStore((state) => state.navProgress);
  const isRerouting = useAppStore((state) => state.isRerouting);
  const hasArrived = useAppStore((state) => state.hasArrived);
  // ルート全体を俯瞰しているか (長押しで追従 ⇔ 俯瞰を切り替える)。
  const [overview, setOverview] = useState(false);
  const { focusCurrentLocation, showRouteOverview } = useMapControls();

  const steps = route?.steps ?? [];
  // 次に向かう曲がり角 (ジオメトリから抽出)。
  // 距離表示 (`distanceToManeuver` = 沿面距離) の対象と同じ曲がり角。
  const nextTurn = navProgress?.nextTurn ?? undefined;
  // 「その先」の曲がり角。
  const afterTurn = navProgress?.afterTurn ?? undefined;
  // 曲がったあとに進む道 (ステップは道路名の表示にだけ使う)。
  const nextStep = navProgress ? steps[navProgress.nextStepIndex] : undefined;

  const iconName = nextTurn ? directionIcon(nextTurn.direction) : 'arrow-up';
  const afterIconName = afterTurn
    ? directionIcon(afterTurn.direction)
    : maneuverIcon(nextStep?.maneuverType ?? '', nextStep?.maneuverModifier);
  const distance = navProgress?.distanceToManeuver ?? 0;

  // 曲がり角がもう無い = 目的地へ向かう最終区間。
  const isArriveStep = !nextTurn;

  // 「その先」まではルートに沿った距離の差で求める。
  const afterDistance =
    afterTurn && navProgress
      ? Math.max(0, afterTurn.distanceAlong - navProgress.distanceAlong)
      : 0;

  // 道路名が無い曲がり角では、方向の案内文言を見せる (OSRM の
  // 指示テキストは信用しない)。
  const subtitle = nextTurn
    ? nextStep?.roadName || turnDirectionLabel(nextTurn.direction)
    : 'ルートを準備中…';

  // リルート中・到着済は通常の距離表示に代えてメッセージを出す。
  const isMessage = isRerouting || hasArrived;

  const title = isRerouting
    ? 'リルート中...'
    : hasArrived
      ? '目的地周辺に到着しました'
      : formatDistanceWithUnit(distance);

  const message = isRerouting
    ? '現在地から目的地へのルートを再計算しています'
    : hasArrived
      ? 'お疲れさまでした'
      : isArriveStep
        ? '目的地'
        : subtitle;

  const bannerIcon = isRerouting
    ? 'sync'
    : hasArrived
      ? 'checkmark-circle'
      : isArriveStep
        ? 'location'
        : iconName;

  /**
   * 次の曲がり角の案内をもう一度読み上げる。
   *
   * 走行中に聞き逃したとき用。ミュート中は音声を鳴らさない代わりに、
   * 案内の文面をトーストで出す (ミュートを一時的に外すと、
   * 元に戻すまでの間にほかの案内まで鳴ってしまうため)。
   */
  const replayVoice = useCallback(() => {
    const progress = useAppStore.getState().navProgress;
    const turn = progress?.nextTurn;

    if (!turn || !progress) {
      useToastStore.getState().show('目的地まですぐです');
      return;
    }

    const keys: VoiceKey[] = [directionVoiceKey(turn.direction)];
    // 連続カーブのときは案内と同じく「その先、…」を添える。
    const after = progress.afterTurn;
    if (after && after.distanceAlong - turn.distanceAlong <= VOICE_AND_THEN_M) {
      const andThen = directionAndThenVoiceKey(after.direction);
      if (andThen) keys.push(andThen);
    }

    const played = playVoiceQueue(keys);
    if (!played) {
      const label = turnDirectionLabel(turn.direction);
      useToastStore
        .getState()
        .show(`${formatDistanceWithUnit(progress.distanceToManeuver)} 先で${label} (音声オフ)`);
    }
  }, []);

  /** カメラを「現在地追従」⇔「ルート全体俯瞰」で切り替える。 */
  const toggleCameraMode = useCallback(() => {
    if (overview) {
      setOverview(false);
      focusCurrentLocation();
    } else {
      setOverview(true);
      showRouteOverview();
    }
  }, [overview, focusCurrentLocation, showRouteOverview]);

  return (
    <View
      style={[styles.wrapper, { paddingTop: insets.top + 10 }, compact && styles.wrapperCompact]}
      pointerEvents="box-none"
    >
      <Pressable
        style={({ pressed }) => [
          styles.banner,
          compact && styles.bannerPill,
          { backgroundColor: palette.glass, borderColor: palette.border },
          pressed && !compact && styles.bannerPressed,
        ]}
        onPress={compact ? undefined : replayVoice}
        onLongPress={compact ? undefined : toggleCameraMode}
        delayLongPress={400}
        disabled={compact}
        accessibilityRole="button"
        accessibilityLabel={
          isMessage ? title : `${title} 先で${message}。タップで再度音声案内、長押しでカメラを切り替え`
        }
      >
        <LiquidGlassOverlay borderRadius={24} />
        <View
          style={[
            styles.iconBox,
            compact && styles.iconBoxCompact,
            { backgroundColor: isRerouting ? palette.textMuted : palette.accent },
          ]}
        >
          <Ionicons
            name={bannerIcon}
            size={compact ? 20 : 28}
            color={palette.onAccent}
          />
        </View>

        <View style={[styles.body, compact && styles.bodyCompact]}>
          <Text
            style={[
              styles.distance,
              compact && styles.distanceCompact,
              isMessage && styles.distanceMessage,
              { color: palette.text },
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {compact ? null : (
            <Text style={[styles.roadName, { color: palette.textSecondary }]} numberOfLines={1}>
              {message}
            </Text>
          )}
        </View>

        {isMessage || compact ? null : (
          <>
            <View style={[styles.divider, { backgroundColor: palette.border }]} />

            <View style={styles.afterBox}>
              <Text style={[styles.afterLabel, { color: palette.textMuted }]}>その先</Text>
              <Ionicons name={afterIconName} size={18} color={palette.accent} />
              <Text style={[styles.afterDistance, { color: palette.text }]} numberOfLines={1}>
                {afterTurn ? formatDistanceWithUnit(afterDistance) : '--'}
              </Text>
            </View>

            {/*
              カメラモード切替アイコン (長押しと同じ動作)。
              ネストした Pressable がタップを吸収するので、
              バナー本体の音声リプレイは発火しない。
            */}
            <Pressable
              style={({ pressed }) => [
                styles.cameraButton,
                pressed && styles.cameraButtonPressed,
                overview && { backgroundColor: palette.accentSoft },
              ]}
              onPress={toggleCameraMode}
              accessibilityRole="button"
              accessibilityLabel={overview ? '現在地追従に戻す' : 'ルート全体を俯瞰する'}
              accessibilityState={{ selected: overview }}
            >
              <Ionicons
                name={overview ? 'map' : 'navigate'}
                size={17}
                color={overview ? palette.accent : palette.textMuted}
              />
            </Pressable>
          </>
        )}
      </Pressable>

      {/* バナー直下のサブ行: 左にデモ操作チップ、中央に信号ピル、右に風速ピル。
          1 つの行にまとめてあるので、各ピルの縦位置は 1px のズレもなく揃う。
          (デモチップが非表示のときも marginLeft: auto で風速ピルは右端に留まる) */}
      {compact ? null : (
        <View style={styles.subRow} pointerEvents="box-none">
          <NavDemoControls />
          <SignalPill />
          <View style={styles.subRowRight} pointerEvents="box-none">
            <WindPill />
          </View>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    paddingHorizontal: 12,
  },
  /** PiP (小窓) 用: 幅いっぱいに広げず、中央のピル 1 枚だけを置く。 */
  wrapperCompact: {
    alignItems: 'center',
  },
  /**
   * バナー直下のサブ行。左にデモ操作チップ、右に風速ピルを
   * **同じ行**に並べるので、両ピルの縦位置は完全に一致する。
   * 左右の余白 (12dp) はバナーの内容左右端と同じ線。
   */
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  /** 風速ピルの受け皿。デモチップが無くても右端に維持される。 */
  subRowRight: {
    marginLeft: 'auto',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: radius.card,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    ...glassBlur,
    ...shadowFloating,
  },
  /** PiP (小窓) 用のコンパクトピル。矢印 + 距離だけが一行で収まる余白。 */
  bannerPill: {
    gap: 8,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  /** タップしたときの押し feedback (音声リプレイ / カメラ切替のヒント)。 */
  bannerPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.985 }],
  },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** PiP (小窓) 用に小さくする。 */
  iconBoxCompact: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  /** PiP (小窓) 用: 幅を内容に合わせる (ピル内で折り返さない)。 */
  bodyCompact: {
    flexShrink: 1,
  },
  distance: {
    fontSize: 26,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    letterSpacing: 0.2,
  },
  /** PiP (小窓) 用に小さくする。 */
  distanceCompact: {
    fontSize: 18,
  },
  distanceMessage: {
    fontSize: 16,
    lineHeight: 21,
  },
  roadName: {
    fontSize: 13,
  },
  divider: {
    width: 1,
    height: 40,
  },
  afterBox: {
    minWidth: 58,
    alignItems: 'center',
    gap: 2,
  },
  afterLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  afterDistance: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  /** カメラモード切替の小さな丸ボタン (走行中でも押しやすい 36pt)。 */
  cameraButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraButtonPressed: {
    opacity: 0.6,
  },
});
