import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SubScreen } from '../components/SubScreen';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import {
  deleteOfflinePack,
  downloadOfflineArea,
  hasPackFor,
  loadOfflinePacks,
  offlineStateLabel,
  type OfflinePackSummary,
} from '../services/offlineMap';
import { useLocationStore } from '../store/useLocationStore';
import { radius, shadow, spacing } from '../theme';
import { formatBytes, formatDateTime } from '../utils/format';

/**
 * オフラインマップ画面。
 *
 * MapLibre の `OfflineManager` を使って、
 * 現在地周辺 (約5km四方) の地図を端末へ保存する。
 * 保存済みのパックは一覧で確認でき、削除もできる。
 */
export function OfflineMapScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const themeName = useThemeName();
  const position = useLocationStore((state) => state.position);

  const [packs, setPacks] = useState<OfflinePackSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** ダウンロード中の進捗 (0〜100)。 null ならダウンロードしていない。 */
  const [progress, setProgress] = useState<number | null>(null);

  /** 保存済みのパックを読み直す。 */
  const refreshPacks = useCallback(async () => {
    try {
      const loaded = await loadOfflinePacks();
      setPacks(loaded);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '読み込めませんでした。');
    } finally {
      setLoading(false);
    }
  }, []);

  // 画面を開いたときに保存済みのパックを読み込む。
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const loaded = await loadOfflinePacks();
        if (cancelled) return;
        setPacks(loaded);
        setError(null);
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : '読み込めませんでした。');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleProgress = useCallback(
    (percentage: number) => {
      setProgress(percentage);
      if (percentage >= 100) {
        setNotice('オフラインマップのダウンロードが完了しました。');
        void refreshPacks();
      }
    },
    [refreshPacks],
  );

  /** 現在地周辺をダウンロードする。 */
  const startDownload = useCallback(async () => {
    if (!position) {
      setNotice('現在地がまだ取得できていません。少し待ってからお試しください。');
      return;
    }

    setError(null);
    setProgress(0);

    if (hasPackFor(packs, position)) {
      setNotice('同じ範囲のマップが保存済みです。ダウンロードすると最新の地図に更新されます。');
    } else {
      setNotice(null);
    }

    try {
      await downloadOfflineArea(position, themeName, handleProgress, (message) => {
        setError(message);
      });
      // パックの作成はすぐ終わるので、一覧は後から読み直す。
      void refreshPacks();
    } catch (cause) {
      setProgress(null);
      setError(cause instanceof Error ? cause.message : 'ダウンロードに失敗しました。');
    }
  }, [position, packs, themeName, handleProgress, refreshPacks]);

  /** 保存済みのパックを削除する。 */
  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await deleteOfflinePack(id);
        await refreshPacks();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : '削除に失敗しました。');
      }
    },
    [refreshPacks],
  );

  const downloading = progress != null && progress < 100;

  return (
    <SubScreen title="オフラインマップ">
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        showsVerticalScrollIndicator={false}
      >
        {/* --- ダウンロード --- */}
        <View
          style={[
            styles.card,
            { backgroundColor: palette.surface, borderColor: palette.border },
            shadow(1),
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={[styles.cardIcon, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="cloud-download-outline" size={20} color={palette.accent} />
            </View>
            <View style={styles.cardBody}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                現在地の周辺を保存
              </Text>
              <Text style={[styles.cardDescription, { color: palette.textMuted }]}>
                現在地を中心にした約5km四方の地図を保存します。{'\n'}
                電波の弱い場所でもキャッシュした地図を表示できます。
              </Text>
            </View>
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.downloadButton,
              { backgroundColor: palette.accent },
              downloading && styles.buttonDisabled,
              pressed && styles.buttonPressed,
            ]}
            onPress={() => {
              void startDownload();
            }}
            disabled={downloading}
            accessibilityRole="button"
            accessibilityLabel="現在地周辺のオフラインマップをダウンロード"
          >
            {downloading ? (
              <ActivityIndicator size="small" color={palette.onAccent} />
            ) : (
              <Ionicons name="download-outline" size={18} color={palette.onAccent} />
            )}
            <Text style={[styles.downloadButtonText, { color: palette.onAccent }]}>
              {downloading ? 'ダウンロード中…' : '現在地の周辺をダウンロード'}
            </Text>
          </Pressable>

          {progress != null ? (
            <View style={styles.progressBlock}>
              <View style={styles.progressHeader}>
                <Text style={[styles.progressLabel, { color: palette.textSecondary }]}>
                  {downloading ? 'ダウンロード中' : '完了'}
                </Text>
                <Text style={[styles.progressValue, { color: palette.accent }]}>
                  {Math.round(progress)}%
                </Text>
              </View>
              <View style={[styles.progressTrack, { backgroundColor: palette.surfaceAlt }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(2, Math.min(100, progress))}%`,
                      backgroundColor: palette.accent,
                    },
                  ]}
                />
              </View>
            </View>
          ) : null}

          {!position ? (
            <Text style={[styles.warning, { color: palette.danger }]}>
              現在地を取得できていません。位置情報が許可されているか確認してください。
            </Text>
          ) : null}
        </View>

        {notice ? (
          <View style={[styles.notice, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="information-circle" size={16} color={palette.accentDark} />
            <Text style={[styles.noticeText, { color: palette.accentDark }]}>{notice}</Text>
          </View>
        ) : null}

        {error ? (
          <View style={[styles.notice, { backgroundColor: palette.dangerSoft }]}>
            <Ionicons name="alert-circle" size={16} color={palette.danger} />
            <Text style={[styles.noticeText, { color: palette.danger }]}>{error}</Text>
          </View>
        ) : null}

        {/* --- 保存済みの一覧 --- */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Ionicons name="folder-open-outline" size={15} color={palette.accent} />
            <Text style={[styles.sectionTitle, { color: palette.text }]}>保存済みのマップ</Text>
            <Text style={[styles.sectionCount, { color: palette.textMuted }]}>
              {packs.length}件
            </Text>
          </View>

          {loading ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator color={palette.accent} />
              <Text style={[styles.emptyBody, { color: palette.textMuted }]}>読み込み中…</Text>
            </View>
          ) : packs.length === 0 ? (
            <View style={styles.emptyBox}>
              <Ionicons name="cloud-offline-outline" size={24} color={palette.textMuted} />
              <Text style={[styles.emptyBody, { color: palette.textMuted }]}>
                保存済みのマップはありません
              </Text>
            </View>
          ) : (
            <View style={styles.list}>
              {packs.map((pack) => (
                <PackRow key={pack.id} pack={pack} onDelete={() => void handleDelete(pack.id)} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </SubScreen>
  );
}

/** 保存済みパック 1 件。 */
function PackRow({
  pack,
  onDelete,
}: {
  pack: OfflinePackSummary;
  onDelete: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View
      style={[
        styles.packRow,
        { backgroundColor: palette.surface, borderColor: palette.border },
        shadow(1),
      ]}
    >
      <View style={[styles.packIcon, { backgroundColor: palette.accentSoft }]}>
        <Ionicons name="map-outline" size={18} color={palette.accent} />
      </View>

      <View style={styles.packBody}>
        <Text style={[styles.packName, { color: palette.text }]} numberOfLines={1}>
          {pack.label}
        </Text>
        <Text style={[styles.packMeta, { color: palette.textMuted }]} numberOfLines={1}>
          {`${offlineStateLabel(pack.state)} • ${pack.tileCount} タイル • ${formatBytes(
            pack.sizeBytes,
          )}`}
        </Text>
        <Text style={[styles.packMeta, { color: palette.textMuted }]} numberOfLines={1}>
          {`${pack.theme === 'dark' ? 'ダーク' : 'ライト'}地図${
            pack.createdAt ? ` • ${formatDateTime(pack.createdAt)}` : ''
          }`}
        </Text>
      </View>

      <Pressable
        style={({ pressed }) => [styles.deleteButton, pressed && styles.buttonPressed]}
        onPress={onDelete}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={`${pack.label}を削除`}
      >
        <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    gap: spacing.lg,
  },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardHeader: {
    flexDirection: 'row',
    gap: 12,
  },
  cardIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: {
    flex: 1,
    gap: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  cardDescription: {
    fontSize: 12,
    lineHeight: 18,
  },
  downloadButton: {
    height: 48,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  downloadButtonText: {
    fontSize: 15,
    fontWeight: '700',
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonPressed: {
    opacity: 0.75,
  },
  progressBlock: {
    gap: 6,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  progressValue: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: 8,
    borderRadius: 4,
  },
  warning: {
    fontSize: 12,
    lineHeight: 17,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 10,
    borderRadius: radius.md,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.xs,
  },
  sectionTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  sectionCount: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  list: {
    gap: spacing.sm,
  },
  packRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  packIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  packBody: {
    flex: 1,
    gap: 2,
  },
  packName: {
    fontSize: 15,
    fontWeight: '600',
  },
  packMeta: {
    fontSize: 12,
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
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 28,
  },
  emptyBody: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
