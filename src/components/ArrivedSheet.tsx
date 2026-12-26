import { Ionicons } from '@expo/vector-icons';
import React, { memo, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useToastStore } from '../store/useToastStore';
import { buildReverseCourse } from '../services/reverseCourse';
import { FadeUpIn } from './AnimatedPrimitives';
import { glassBlur, radius, shadow, shadowFloating, spacing } from '../theme';
import type { TravelMode } from '../types';
import { formatDistanceKm, formatDuration } from '../utils/format';

/** ドラッグハンドルの色 (ライト / ダーク共通のシンプルグレー)。 */
const HANDLE_COLOR = '#CBD5E1';

/** 移動手段の表示用 (ベクターアイコン + 名称)。 */
const TRAVEL_LABELS: Record<
  TravelMode,
  { icon: React.ComponentProps<typeof Ionicons>['name']; label: string }
> = {
  driving: { icon: 'car', label: '車' },
  cycling: { icon: 'bicycle', label: '自転車' },
  walking: { icon: 'walk', label: '徒歩' },
};

/**
 * 目的地に到着したときの下部シート。
 *
 * 走行距離・所要時間・移動手段をまとめて見せて、
 * 「完了」でホームへ戻る。お気に入りはここから登録できる。
 */
export const ArrivedSheet = memo(function ArrivedSheet(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();

  const summary = useAppStore((state) => state.arrivalSummary);
  const destination = useAppStore((state) => state.destination);
  const resetDestination = useAppStore((state) => state.resetDestination);

  const places = usePlacesStore((state) => state.places);
  const toggleFavorite = usePlacesStore((state) => state.toggleFavorite);

  const isFavorite = useMemo(
    () => places.some((item) => item.category === 'favorite' && item.id === destination?.id),
    [places, destination?.id],
  );

  const travel = TRAVEL_LABELS[summary?.travelMode ?? 'cycling'];

  /**
   * 「通った道で帰る (軌跡逆再生)」: 直近の走行軌跡を逆順に辿って
   * 出発地点へ戻るナビを開始する (到着直後のクイックアクション)。
   */
  const handleReverseCourse = async () => {
    const course = await buildReverseCourse();
    if (!course) {
      useToastStore.getState().show('逆再生できる走行記録がありません');
      return;
    }
    useAppStore.getState().startReverseCourseNavigation(course);
    useToastStore.getState().show('通ってきた道を逆から辿ります。出発地点までご案内します');
  };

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

        {/* 到着の合図 — 青い丸にチェックマーク */}
        <View style={[styles.checkCircle, { backgroundColor: palette.accent }, shadow(2)]}>
          <Ionicons name="checkmark" size={30} color={palette.onAccent} />
        </View>

        <Text style={[styles.title, { color: palette.text }]}>目的地周辺に到着しました</Text>
        <Text style={[styles.subtitle, { color: palette.textSecondary }]} numberOfLines={1}>
          {destination ? `${destination.name} • お疲れさまでした` : 'お疲れさまでした'}
        </Text>

        {/* 走行距離・所要時間・移動手段 */}
        <View
          style={[
            styles.statsCard,
            { backgroundColor: palette.surface, borderColor: palette.border },
            shadow(1),
          ]}
        >
          <View style={styles.statCell}>
            <Text style={[styles.statLabel, { color: palette.textSecondary }]}>走行距離</Text>
            <Text style={[styles.statValue, { color: palette.text }]}>
              {summary ? formatDistanceKm(summary.distanceMeters) : '--'}
            </Text>
          </View>

          <View style={[styles.statDivider, { backgroundColor: palette.border }]} />

          <View style={styles.statCell}>
            <Text style={[styles.statLabel, { color: palette.textSecondary }]}>所要時間</Text>
            <Text style={[styles.statValue, { color: palette.text }]}>
              {summary ? formatDuration(summary.durationSeconds) : '--'}
            </Text>
          </View>

          <View style={[styles.statDivider, { backgroundColor: palette.border }]} />

          <View style={styles.statCell}>
            <Text style={[styles.statLabel, { color: palette.textSecondary }]}>移動手段</Text>
            <View style={styles.travelValue}>
              <Ionicons name={travel.icon} size={16} color={palette.text} />
              <Text style={[styles.statValue, { color: palette.text }]} numberOfLines={1}>
                {travel.label}
              </Text>
            </View>
          </View>
        </View>

        {/* 完了 */}
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            { backgroundColor: palette.accent },
            pressed && styles.pressed,
          ]}
          onPress={resetDestination}
          accessibilityRole="button"
          accessibilityLabel="到着を完了する"
        >
          <Text style={[styles.primaryButtonText, { color: palette.onAccent }]}>完了</Text>
        </Pressable>

        {/* お気に入りに追加 */}
        <Pressable
          style={({ pressed }) => [
            styles.secondaryButton,
            { borderColor: palette.accent },
            pressed && styles.pressed,
          ]}
          onPress={() => {
            if (!destination) return;
            toggleFavorite(destination);
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: isFavorite }}
          accessibilityLabel={
            isFavorite ? 'お気に入り登録を解除する' : 'お気に入りに登録する'
          }
        >
          <Ionicons
            name={isFavorite ? 'star' : 'star-outline'}
            size={18}
            color={palette.accent}
          />
          <Text style={[styles.secondaryButtonText, { color: palette.accent }]}>
            {isFavorite ? 'お気に入り登録済み' : 'お気に入りに追加'}
          </Text>
        </Pressable>

        {/* 通った道で帰る (軌跡逆再生): 検索し直さずに 1 タップで往路を逆走する。 */}
        <Pressable
          style={({ pressed }) => [
            styles.secondaryButton,
            { borderColor: palette.accent },
            pressed && styles.pressed,
          ]}
          onPress={() => {
            void handleReverseCourse();
          }}
          accessibilityRole="button"
          accessibilityLabel="通った道で帰る。直近の走行軌跡を逆順に辿るナビを開始する"
        >
          <Ionicons name="return-up-back" size={18} color={palette.accent} />
          <Text style={[styles.secondaryButtonText, { color: palette.accent }]}>
            通った道で帰る（軌跡逆再生）
          </Text>
        </Pressable>
      </View>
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
    // 下部は「お気に入りに追加」ボタンの下に 24px 以上の余白を残し、
    // ボタンがカードの縁にくっついて窮屈に見えないようにする。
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
    width: 56,
    height: 56,
    borderRadius: 28,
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
  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'stretch',
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingVertical: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 4,
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  travelValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  primaryButton: {
    alignSelf: 'stretch',
    height: 52,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryButton: {
    alignSelf: 'stretch',
    height: 52,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.md,
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.7,
  },
});
