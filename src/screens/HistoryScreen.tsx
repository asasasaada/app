import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SubScreen } from '../components/SubScreen';
import { useAppTheme } from '../hooks/useAppTheme';
import { selectDestination } from '../hooks/useRoutePlanner';
import { usePlacesStore } from '../store/usePlacesStore';
import { radius, shadow, spacing } from '../theme';
import type { HistoryEntry } from '../types';
import { formatDateTime } from '../utils/format';
import { historyToSearchResult } from '../utils/places';

/**
 * 履歴画面。
 *
 * 目的地の履歴を新しい順に表示する。
 * 行をタップするとルート選択画面へ進み、
 * ゴミ箱ボタンで個別に削除できる。右上の「一括削除」でまとめて消せる。
 */
export function HistoryScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const history = usePlacesStore((state) => state.history);
  const removeHistory = usePlacesStore((state) => state.removeHistory);
  const clearHistory = usePlacesStore((state) => state.clearHistory);

  const confirmClearAll = () => {
    Alert.alert('履歴を削除', 'すべての履歴を削除しますか?', [
      { text: 'キャンセル', style: 'cancel' },
      { text: '削除', style: 'destructive', onPress: () => clearHistory() },
    ]);
  };

  return (
    <SubScreen
      title="履歴"
      action={{
        label: '一括削除',
        icon: 'trash-outline',
        onPress: confirmClearAll,
        disabled: history.length === 0,
      }}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        showsVerticalScrollIndicator={false}
      >
        {history.length === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="time-outline" size={26} color={palette.textMuted} />
            <Text style={[styles.emptyTitle, { color: palette.text }]}>履歴がありません</Text>
            <Text style={[styles.emptyBody, { color: palette.textMuted }]}>
              目的地を選んでルート選択画面を開くと、{'\n'}
              ここに履歴が残ります。
            </Text>
          </View>
        ) : null}

        <View style={styles.list}>
          {history.map((entry) => (
            <HistoryRow
              key={`${entry.id}-${entry.visitedAt}`}
              entry={entry}
              onDelete={() => removeHistory(entry.id)}
            />
          ))}
        </View>
      </ScrollView>
    </SubScreen>
  );
}

/** 履歴 1 行。 */
function HistoryRow({
  entry,
  onDelete,
}: {
  entry: HistoryEntry;
  onDelete: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View
      style={[
        styles.row,
        { backgroundColor: palette.surface, borderColor: palette.border },
        shadow(1),
      ]}
    >
      <Pressable
        style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
        onPress={() => selectDestination(historyToSearchResult(entry))}
        accessibilityRole="button"
        accessibilityLabel={`${entry.name}へルートを計算`}
      >
        <View style={[styles.rowIcon, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="navigate-outline" size={17} color={palette.accent} />
        </View>

        <View style={styles.rowBody}>
          <Text style={[styles.rowName, { color: palette.text }]} numberOfLines={1}>
            {entry.name}
          </Text>
          <Text style={[styles.rowAddress, { color: palette.textMuted }]} numberOfLines={1}>
            {entry.address}
          </Text>
        </View>

        <Text style={[styles.rowTime, { color: palette.textSecondary }]}>
          {formatDateTime(entry.visitedAt)}
        </Text>
      </Pressable>

      <Pressable
        style={({ pressed }) => [styles.deleteButton, pressed && styles.rowPressed]}
        onPress={onDelete}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={`${entry.name}の履歴を削除`}
      >
        <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  list: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingRight: spacing.sm,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  rowPressed: {
    opacity: 0.6,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowName: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowAddress: {
    fontSize: 13,
  },
  rowTime: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  deleteButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 48,
    paddingHorizontal: spacing.xl,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptyBody: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
});
