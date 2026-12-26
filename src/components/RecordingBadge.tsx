import React, { memo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useNow } from '../hooks/useNow';
import { stopRideRecording } from '../services/rideRecording';
import { buildReverseCourse } from '../services/reverseCourse';
import { useAppStore } from '../store/useAppStore';
import { useRideStore } from '../store/useRideStore';
import { useToastStore } from '../store/useToastStore';
import { SpringIn } from './AnimatedPrimitives';
import { absoluteFill, glassBlur, radius, shadowFloating, spacing } from '../theme';
import { formatDuration } from '../utils/format';

interface RecordingBadgeProps {
  /** 画面の下端からの持ち上げ量 (px)。 */
  bottomOffset: number;
}

/**
 * 走行記録中のことを示すバッジ。
 *
 * 地図の隅に小さく出し、赤いドットと現在の距離だけを表示する。
 * タップすると詳細 (距離・時間・最高速度) が出て、手動で記録を終了できる。
 */
export const RecordingBadge = memo(function RecordingBadge({ bottomOffset }: RecordingBadgeProps): React.JSX.Element | null {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const progress = useRideStore((state) => state.progress);
  const showToast = useToastStore((state) => state.show);
  const [expanded, setExpanded] = useState(false);
  const [stopping, setStopping] = useState(false);
  // 経過時間はタイマーで更新した時刻から求める (描画中の Date.now() は purity に抵触する)。
  const now = useNow(1_000);

  if (!progress.recording) return null;

  const distanceKm = (progress.distanceMeters / 1000).toFixed(1);

  const handleStop = async () => {
    setStopping(true);
    try {
      const saved = await stopRideRecording();
      setExpanded(false);
      showToast(saved ? '走行記録を保存しました' : '記録中の走行はありませんでした');
    } finally {
      setStopping(false);
    }
  };

  /**
   * 「通った道で帰る (軌跡逆再生)」: 記録中の軌跡を逆順に辿って
   * 出発地点へ戻るナビを開始する。記録は継続する。
   */
  const handleReverseCourse = async () => {
    setExpanded(false);
    const course = await buildReverseCourse();
    if (!course) {
      showToast('逆再生できる軌跡がまだありません');
      return;
    }
    useAppStore.getState().startReverseCourseNavigation(course);
    showToast('通ってきた道を逆から辿ります。出発地点までご案内します');
  };

  const elapsedSeconds =
    now && progress.startedAt
      ? Math.max(0, Math.round((now.getTime() - progress.startedAt) / 1000))
      : 0;

  return (
    <>
      <View style={[styles.wrapper, { bottom: insets.bottom + bottomOffset }]} pointerEvents="box-none">
        <Pressable
          style={({ pressed }) => [
            styles.badge,
            glassBlur,
            { backgroundColor: palette.glass, borderColor: palette.border },
            pressed && styles.badgePressed,
          ]}
          onPress={() => setExpanded(true)}
          accessibilityRole="button"
          accessibilityLabel={`走行記録中 ${distanceKm}キロメートル。詳細を開く`}
        >
          <View style={[styles.dotOuter, { backgroundColor: palette.dangerSoft }]}>
            <View style={[styles.dotInner, { backgroundColor: palette.danger }]} />
          </View>

          <Text style={[styles.badgeText, { color: palette.text }]} numberOfLines={1}>
            記録中 {distanceKm}km
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={expanded}
        transparent
        animationType="fade"
        onRequestClose={() => setExpanded(false)}
      >
        <Pressable
          style={[styles.backdrop, { backgroundColor: palette.overlay }]}
          onPress={() => setExpanded(false)}
          accessibilityRole="button"
          accessibilityLabel="走行記録の詳細を閉じる"
        >
          {/* 展開シートはバネでぽんと現れる (fromScale 0.72)。 */}
          <SpringIn style={styles.sheetWrap}>
          <Pressable
            style={[styles.sheet, { backgroundColor: palette.surface }]}
            onPress={(event) => event.stopPropagation()}
          >
            <View style={styles.sheetHeader}>
              <View style={[styles.dotOuter, { backgroundColor: palette.dangerSoft }]}>
                <View style={[styles.dotInner, { backgroundColor: palette.danger }]} />
              </View>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>走行記録中</Text>
            </View>

            <View style={styles.statsRow}>
              <Stat label="距離" value={`${distanceKm} km`} />
              <Stat label="走行時間" value={formatDuration(elapsedSeconds)} />
              <Stat label="最高速度" value={`${progress.maxSpeedKmh.toFixed(1)} km/h`} />
            </View>

            <Text style={[styles.note, { color: palette.textMuted }]}>
              2km/h 未満で 3 分続けると、自動で記録を終了して保存します。
            </Text>

            {/* 走行中クイックアクション: 今の軌跡を逆順に辿って出発地点へ戻る。
                (記録はそのまま継続する — 帰り道も同じ記録に積まれる) */}
            <Pressable
              style={({ pressed }) => [
                styles.secondaryButton,
                { backgroundColor: palette.surfaceAlt },
                pressed && styles.pressed,
              ]}
              onPress={() => {
                void handleReverseCourse();
              }}
              accessibilityRole="button"
              accessibilityLabel="通った道で帰る。今の走行軌跡を逆順に辿るナビを開始する"
            >
              <Text style={[styles.secondaryButtonText, { color: palette.text }]}>
                ↩ 通った道で帰る（軌跡逆再生）
              </Text>
            </Pressable>

            <View style={styles.buttonRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  { backgroundColor: palette.surfaceAlt },
                  pressed && styles.pressed,
                ]}
                onPress={() => setExpanded(false)}
                accessibilityRole="button"
              >
                <Text style={[styles.secondaryButtonText, { color: palette.textSecondary }]}>
                  閉じる
                </Text>
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.stopButton,
                  { backgroundColor: palette.dangerStrong },
                  pressed && styles.pressed,
                  stopping && styles.disabled,
                ]}
                onPress={() => {
                  void handleStop();
                }}
                disabled={stopping}
                accessibilityRole="button"
                accessibilityLabel="走行記録を終了して保存"
              >
                <Text style={styles.stopButtonText}>
                  {stopping ? '保存中…' : '記録を終了'}
                </Text>
              </Pressable>
            </View>
          </Pressable>
          </SpringIn>
        </Pressable>
      </Modal>
    </>
  );
});

/** 詳細ダイアログの 1 項目。 */
function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View style={styles.stat}>
      <Text style={[styles.statLabel, { color: palette.textMuted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: palette.text }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1,
    ...shadowFloating,
  },
  badgePressed: {
    opacity: 0.7,
  },
  badgeText: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dotOuter: {
    width: 12,
    height: 12,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  backdrop: {
    ...absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  sheetWrap: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'stretch',
  },
  sheet: {
    width: '100%',
    gap: spacing.lg,
    padding: spacing.xl,
    borderRadius: radius.card,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  statsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  stat: {
    flex: 1,
    gap: 4,
  },
  statLabel: {
    fontSize: 11,
  },
  statValue: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  note: {
    fontSize: 12,
    lineHeight: 18,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  secondaryButton: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  stopButton: {
    flex: 1,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  stopButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.5,
  },
});
