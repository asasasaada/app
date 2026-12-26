import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AnimatedPressable,
  AnimatedSegmentedControl,
  FadeUpIn,
} from '../components/AnimatedPrimitives';
import { RideHeatMap } from '../components/RideHeatMap';
import { RideSpeedChart } from '../components/RideSpeedChart';
import { SURFACE_BANDS, SURFACE_UNKNOWN_COLOR, RideTrackMap } from '../components/RideTrackMap';
import { SubScreen } from '../components/SubScreen';
import { useAppTheme } from '../hooks/useAppTheme';
import { mergeRideLogs } from '../services/rideMerge';
import { shareRideAsGpx } from '../services/rideExport';
import { saveSampleRideLogs } from '../services/sampleRideLogs';
import { deleteRide, loadRide, loadRideIndex } from '../services/rideStorage';
import { useAppStore } from '../store/useAppStore';
import { useRideStore } from '../store/useRideStore';
import { useToastStore } from '../store/useToastStore';
import { radius, shadow, spacing } from '../theme';
import type { RideLog, RideSummary, TravelMode } from '../types';
import { courseFromRideTrack } from '../utils/gpxParser';
import {
  detectTravelMode,
  estimateCalories,
  SPEED_BANDS_BY_MODE,
} from '../utils/rideTravelMode';
import { formatDateTime, formatDuration } from '../utils/format';
import {
  currentMonthStart,
  summarizeRides,
  type RideStatsPeriod,
} from '../utils/rideStats';

/** 一覧バッジ / 切替タブで使う移動手段のアイコン。 */
const TRAVEL_MODE_ICONS: Record<TravelMode, keyof typeof Ionicons.glyphMap> = {
  cycling: 'bicycle',
  driving: 'car',
  walking: 'walk',
};

/** 移動手段の日本語ラベル。 */
const TRAVEL_MODE_LABELS: Record<TravelMode, string> = {
  cycling: '自転車',
  driving: '車',
  walking: '徒歩',
};

/** 移動手段の METs (消費カロリー表示の sub に出す)。 */
const TRAVEL_MODE_METS: Record<TravelMode, number> = {
  cycling: 6.8,
  driving: 1.5,
  walking: 3.5,
};

/** 詳細画面の移動手段切替タブ。 */
const TRAVEL_MODE_SEGMENTS = (
  Object.entries(TRAVEL_MODE_LABELS) as [TravelMode, string][]
).map(([key, label]) => ({
  key,
  label,
  accessibilityLabel: `移動手段を${label}に切り替え`,
}));

/**
 * 走行記録 (ライドログ) の画面。
 *
 * 保存された走行記録を新しい順に表示し、
 * 行をタップすると詳細 (速度カラーマップ・速度グラフ・統計・
 * GPX 書き出し・再ナビ・連結) を確認できる。
 *
 * 「選択して連結」モードで複数の記録 (信号待ちや休憩で
 * 分断された走行) を 1 本に連結できる。
 */
export function RideLogScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const rides = useRideStore((state) => state.rides);
  const selectedRide = useRideStore((state) => state.selectedRide);
  const setRides = useRideStore((state) => state.setRides);
  const setSelectedRide = useRideStore((state) => state.setSelectedRide);
  const showToast = useToastStore((state) => state.show);
  /**
   * SubScreen から受け取る「閉じアニメーション付きで閉じる」関数。
   * 「もう一度このコースを走る」で、閉じきってからルート候補画面へ
   * 切り替えるために使う (onExitReady で 1 回だけ渡ってくる)。
   */
  const exitRef = useRef<((after?: () => void) => void) | null>(null);
  const [loading, setLoading] = useState(false);
  /** 複数選択 (連結) モード中か。 */
  const [selecting, setSelecting] = useState(false);
  /** 連結の対象に選んだ記録の ID。 */
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  /** 上部タブ: 履歴一覧 / 走破マップ。 */
  const [viewTab, setViewTab] = useState<'list' | 'heat'>('list');
  /** 走破マップ用に読み込んだ完全データ (track 付き)。null は読み込み中。 */
  const [heatRides, setHeatRides] = useState<RideLog[] | null>(null);

  // 一覧を読み込む (保存直後に開いたときの反映も兼ねる)。
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const index = await loadRideIndex();
        if (cancelled) return;
        setRides(index);
      } catch {
        // 読み込めないときは空のままにする。
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [setRides]);

  const reloadIndex = async () => {
    try {
      setRides(await loadRideIndex());
    } catch {
      // 読み込み失敗時は今の表示を維持する。
    }
  };

  /** 一覧の内容 (削除・連結・生成) を表すシグネチャ。 */
  const ridesSignature = rides.map((ride) => ride.id).join(',');

  // 走破マップタブが開かれたら全記録の完全データ (track 付き) を読む。
  // 削除・連結などで一覧が変わったときも読み直して最新を映す。
  // 読み込み中は heatRides が null (表示側でスピン文を出す)。
  useEffect(() => {
    if (viewTab !== 'heat') return;

    let cancelled = false;

    void (async () => {
      try {
        const full = await Promise.all(rides.map((ride) => loadRide(ride.id)));
        if (cancelled) return;
        setHeatRides(full.filter((ride): ride is RideLog => ride != null));
      } catch {
        if (!cancelled) setHeatRides([]);
      }
    })();

    return () => {
      cancelled = true;
    };
    // ridesSignature で「一覧の中身が変わった」ことだけを見る。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewTab, ridesSignature]);

  /** テスト用のサンプル走行 2 本を生成して履歴へ保存する。 */
  const handleGenerateSamples = () => {
    void (async () => {
      const count = await saveSampleRideLogs();
      await reloadIndex();
      showToast(`テスト用走行ログを ${count} 件生成しました`);
    })();
  };

  const handleOpen = async (summary: RideSummary) => {
    if (selecting) {
      setSelectedIds((current) =>
        current.includes(summary.id)
          ? current.filter((id) => id !== summary.id)
          : [...current, summary.id],
      );
      return;
    }

    setLoading(true);
    try {
      const ride = await loadRide(summary.id);
      if (!ride) {
        showToast('走行記録を読み込めませんでした');
        return;
      }
      setSelectedRide(ride);
    } finally {
      setLoading(false);
    }
  };

  const exitSelecting = () => {
    setSelecting(false);
    setSelectedIds([]);
  };

  /** 選択した記録を 1 本に連結する。 */
  const handleMergeSelected = () => {
    if (selectedIds.length < 2) return;
    Alert.alert(
      '走行記録を連結',
      `選択した ${selectedIds.length} 件の記録を、時間順に 1 本につなげます。\n元の記録は削除されます。よろしいですか?`,
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '連結する',
          onPress: () => {
            void (async () => {
              const result = await mergeRideLogs(selectedIds);
              if (!result) {
                showToast('連結できませんでした');
                return;
              }
              exitSelecting();
              setSelectedRide(null);
              await reloadIndex();
              showToast(`${result.mergedCount} 件の記録を 1 本に連結しました`);
            })();
          },
        },
      ],
    );
  };

  /** 詳細画面から「隣接する記録と連結」。 */
  const handleMergeNeighbor = (ride: RideLog, neighborId: string) => {
    const neighbor = rides.find((item) => item.id === neighborId);
    if (!neighbor) {
      showToast('連結できる記録がありません');
      return;
    }

    Alert.alert(
      '走行記録を連結',
      'この記録と、時間的に隣接する記録を 1 本につなげます。\n元の 2 件は削除されます。よろしいですか?',
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '連結する',
          onPress: () => {
            void (async () => {
              const result = await mergeRideLogs([ride.id, neighborId]);
              if (!result) {
                showToast('連結できませんでした');
                return;
              }
              setSelectedRide(null);
              await reloadIndex();
              showToast('2 件の記録を 1 本に連結しました');
            })();
          },
        },
      ],
    );
  };

  const handleDelete = (ride: RideLog) => {
    Alert.alert('走行記録を削除', 'この走行記録を削除しますか?', [
      { text: 'キャンセル', style: 'cancel' },
      {
        text: '削除',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            await deleteRide(ride.id);
            await reloadIndex();
            setSelectedRide(null);
            showToast('走行記録を削除しました');
          })();
        },
      },
    ]);
  };

  const handleShare = async (ride: RideLog) => {
    const shared = await shareRideAsGpx(ride);
    if (!shared) {
      showToast('書き出せませんでした');
    }
  };

  /** 保存された軌跡をもう一度走る (ルート候補画面へ)。 */
  const handleRerun = (ride: RideLog) => {
    if (ride.track.length < 2) {
      showToast('この記録には軌跡がありません');
      return;
    }

    try {
      const name = ride.routeName ?? formatDateTime(ride.startedAt);
      const course = courseFromRideTrack(name, ride.track, {
        movingDurationS: ride.movingMs > 0 ? ride.movingMs / 1000 : null,
        elevationGainMeters: ride.elevationGainMeters,
      });
      // 1) 先にコースデータ (ルート案・出発地・目的地) をストアへ積む。
      //    画面モードはまだ変えないので、この画面は開いたまま。
      useAppStore.getState().prepareGpxCourse(course);
      // 2) 閉じアニメーション付きで走行記録を閉じ、閉じきった瞬間に
      //    ルート候補画面へ切り替える。空の地図が一瞬映るのを防ぐ
      //    (データはもう揃っているのでシートはすぐ中身を出せる)。
      const commit = () => {
        useRideStore.getState().setSelectedRide(null);
        useAppStore.getState().commitGpxCourseMode();
        showToast(`コース「${name}」を読み込みました`);
      };
      if (exitRef.current) {
        exitRef.current(commit);
      } else {
        // まれに閉じ関数を受け取る前に押されたときは従来どおり即切り替え。
        useAppStore.getState().loadGpxCourse(course);
        showToast(`コース「${name}」を読み込みました`);
      }
    } catch {
      showToast('この記録からコースを作れませんでした');
    }
  };

  // 隣接する記録: 時間的に直前の記録、無ければ直後の記録。
  // 一覧の並び順 (新しい順 / 古い順) に依存せず判定する。
  const earlier = selectedRide
    ? rides
        .filter((item) => item.startedAt < selectedRide.startedAt)
        .sort((a, b) => b.startedAt - a.startedAt)[0]
    : undefined;
  const later = selectedRide
    ? rides
        .filter((item) => item.startedAt > selectedRide.startedAt)
        .sort((a, b) => a.startedAt - b.startedAt)[0]
    : undefined;
  const neighbor = (earlier ?? later) ?? null;

  return (
    <>
      {/*
        一覧の SubScreen は **常にマウントしておく** (v2.1.3)。
        以前は「詳細を表示するとき一覧を丸ごと置き換えて」いたため、
        詳細の戻るボタンで SubScreen の閉じアニメーション (スライドアウト)
        が再生され、そのまま画面ごと消えたように見えていた。
        一覧を下に残し、詳細をその上に重ねることで、
        戻る = 詳細がスライドアウトして一覧へ戻る、になる。
      */}
      <SubScreen
        title="走行記録"
        action={
          viewTab === 'list' && rides.length >= 2 && selectedRide == null
            ? {
                label: selecting ? 'やめる' : '連結',
                icon: selecting ? 'close' : 'git-merge-outline',
                onPress: () => (selecting ? exitSelecting() : setSelecting(true)),
              }
            : undefined
        }
      >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        showsVerticalScrollIndicator={false}
      >
        {/*
          上部タブ: 履歴一覧 / 走破マップ (スライディングピル)。
          走破マップへ切るときは連結 (複数選択) モードを抜ける。
        */}
        <AnimatedSegmentedControl
          segments={[
            { key: 'list', label: '履歴一覧', icon: 'list', accessibilityLabel: '履歴一覧を表示' },
            { key: 'heat', label: '走破マップ', icon: 'map', accessibilityLabel: '走破マップを表示' },
          ]}
          value={viewTab}
          onChange={(key) => {
            if (key === 'heat') exitSelecting();
            setViewTab(key as 'list' | 'heat');
          }}
          style={{ borderColor: palette.border, borderWidth: 1 }}
        />

        {viewTab === 'heat' ? (
          <>
            {heatRides ? (
              <RideHeatMap rides={heatRides} />
            ) : (
              <Text style={[styles.loading, { color: palette.textMuted }]}>
                軌跡を読み込んでいます…
              </Text>
            )}
          </>
        ) : (
          <>
            <RideStatsDashboard rides={rides} />

            {rides.length > 0 ? <SampleLogsButton onPress={handleGenerateSamples} /> : null}

            {rides.length === 0 ? (
              <View style={styles.emptyBox}>
                <Ionicons name="bicycle-outline" size={26} color={palette.textMuted} />
                <Text style={[styles.emptyTitle, { color: palette.text }]}>走行記録がありません</Text>
                <Text style={[styles.emptyBody, { color: palette.textMuted }]}>
                  設定で「自動走行レコーディング」をオンにすると、{'\n'}
                  5km/h 以上で移動したあとに自動で記録されます。
                </Text>
                <SampleLogsButton onPress={handleGenerateSamples} />
              </View>
            ) : null}

            <View style={styles.list}>
              {rides.map((ride) => (
                <RideRow
                  key={ride.id}
                  ride={ride}
                  selecting={selecting}
                  selected={selectedIds.includes(ride.id)}
                  onPress={() => void handleOpen(ride)}
                />
              ))}
            </View>

            {loading ? (
              <Text style={[styles.loading, { color: palette.textMuted }]}>読み込み中…</Text>
            ) : null}
          </>
        )}
      </ScrollView>

      {selecting ? (
        <View
          style={[
            styles.mergeBar,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              paddingBottom: insets.bottom + 12,
            },
            shadow(2),
          ]}
        >
          <Text style={[styles.mergeCount, { color: palette.textSecondary }]}>
            {selectedIds.length} 件選択
          </Text>
          <AnimatedPressable
            style={({ pressed }) => [
              styles.mergeButton,
              { backgroundColor: selectedIds.length >= 2 ? palette.accent : palette.border },
              pressed && selectedIds.length >= 2 && styles.rowPressed,
            ]}
            disabled={selectedIds.length < 2}
            onPress={handleMergeSelected}
            accessibilityRole="button"
            accessibilityLabel="選択した走行記録を 1 本に連結する"
            accessibilityState={{ disabled: selectedIds.length < 2 }}
          >
            <Ionicons
              name="git-merge-outline"
              size={16}
              color={selectedIds.length >= 2 ? palette.onAccent : palette.textMuted}
            />
            <Text
              style={[
                styles.mergeButtonText,
                { color: selectedIds.length >= 2 ? palette.onAccent : palette.textMuted },
              ]}
            >
              選択した記録を 1 つに連結
            </Text>
          </AnimatedPressable>
        </View>
      ) : null}
      </SubScreen>

      {/*
        詳細画面: 一覧の SubScreen の上に重ねる第 2 層。
        戻るボタンで `setSelectedRide(null)` → 詳細だけが
        スライドアウトして一覧へ戻る (v2.1.3)。
      */}
      {selectedRide ? (
        <SubScreen
          key={`ride-detail-${selectedRide.id}`}
          title="走行の詳細"
          onBack={() => setSelectedRide(null)}
          onExitReady={(exit) => {
            exitRef.current = exit;
          }}
          action={{
            label: '書き出し',
            icon: 'share-outline',
            onPress: () => {
              void handleShare(selectedRide);
            },
          }}
        >
          <ScrollView
            contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
            showsVerticalScrollIndicator={false}
          >
            <RideDetail
              ride={selectedRide}
              neighbor={neighbor}
              onDelete={() => handleDelete(selectedRide)}
              onShare={() => {
                void handleShare(selectedRide);
              }}
              onMergeNeighbor={(neighborId) => handleMergeNeighbor(selectedRide, neighborId)}
              onRerun={() => handleRerun(selectedRide)}
            />
          </ScrollView>
        </SubScreen>
      ) : null}
    </>
  );
}

/**
 * 累積サイクリング統計ダッシュボード。
 *
 * 期間 (今月 / 通算) を切り替えられるセグメントピルと、
 * 総走行距離・正味走行時間・累計獲得標高・推定消費カロリーの
 * 4 指標を出す。数値は等幅 (tabular-nums) で揃える。
 * rides が変わる (削除・連結・生成) たびに再計算される。
 */
function RideStatsDashboard({ rides }: { rides: RideSummary[] }): React.JSX.Element {
  const palette = useAppTheme();
  const [period, setPeriod] = useState<RideStatsPeriod>('all');
  /** 「今月」の開始時刻。今月タブに切り替えた時点で確定する (null は未確定)。 */
  const [monthStart, setMonthStart] = useState<number | null>(null);

  /** 期間を切り替える (今月の起点はタップ時に確定)。 */
  const choosePeriod = (key: RideStatsPeriod) => {
    if (key === 'month' && monthStart == null) {
      setMonthStart(currentMonthStart());
    }
    setPeriod(key);
  };

  const totals = useMemo(() => {
    // monthStart が未確定 (まだ一度も今月タブを開いていない) なら絞り込まない。
    const start = period === 'month' ? monthStart : null;
    const filtered = start == null ? rides : rides.filter((ride) => ride.startedAt >= start);
    return summarizeRides(filtered);
  }, [rides, period, monthStart]);

  const metrics = [
    {
      icon: 'map-outline' as const,
      label: '総走行距離',
      value: `${(totals.totalDistanceMeters / 1000).toFixed(1)} km`,
    },
    {
      icon: 'timer-outline' as const,
      label: '正味走行時間',
      value: formatDuration(Math.round(totals.movingMs / 1000)),
    },
    {
      icon: 'trending-up-outline' as const,
      label: '累計獲得標高',
      value: `${Math.round(totals.elevationGainMeters)} m`,
    },
    {
      icon: 'flame-outline' as const,
      label: '推定消費カロリー',
      value: `${Math.round(totals.calories)} kcal`,
    },
  ];

  return (
    <View
      style={[
        styles.dashCard,
        { backgroundColor: palette.surface, borderColor: palette.border },
        shadow(1),
      ]}
    >
      <View style={styles.dashHeader}>
        <Text style={[styles.dashTitle, { color: palette.text }]}>サイクリング統計</Text>

        {/** 今月 / 通算のスライディングピル (ピルの位置がバネで滑る)。 */}
        <AnimatedSegmentedControl
          segments={[
            { key: 'month', label: '今月', accessibilityLabel: '統計期間を今月に切り替え' },
            { key: 'all', label: '通算', accessibilityLabel: '統計期間を通算に切り替え' },
          ]}
          value={period}
          onChange={(key) => choosePeriod(key as RideStatsPeriod)}
          height={30}
          style={styles.periodTabs}
        />
      </View>

      <View style={styles.metricGrid}>
        {metrics.map((metric) => (
          <View key={metric.label} style={styles.metric}>
            <View style={[styles.metricIcon, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name={metric.icon} size={13} color={palette.accent} />
            </View>
            <Text style={[styles.metricValue, { color: palette.text }]} numberOfLines={1}>
              {metric.value}
            </Text>
            <Text style={[styles.metricLabel, { color: palette.textMuted }]} numberOfLines={1}>
              {metric.label}
            </Text>
          </View>
        ))}
      </View>

      <Text style={[styles.dashCount, { color: palette.textMuted }]}>
        {period === 'month' ? '今月' : '通算'} {totals.rideCount} ライド
      </Text>
    </View>
  );
}

/** 走行記録 1 行。 */
function RideRow({
  ride,
  selecting,
  selected,
  onPress,
}: {
  ride: RideSummary;
  selecting: boolean;
  selected: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <AnimatedPressable
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: palette.surface, borderColor: palette.border },
        selected && { borderColor: palette.accent, borderWidth: 1.5 },
        shadow(1),
        pressed && styles.rowPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        selecting
          ? `${formatDateTime(ride.startedAt)}の走行記録を選択`
          : `${formatDateTime(ride.startedAt)}の走行記録を開く`
      }
      accessibilityState={{ selected }}
    >
      <View
        style={[
          styles.rowIcon,
          { backgroundColor: selected ? palette.accent : palette.accentSoft },
        ]}
      >
        <Ionicons
          name={
            selecting
              ? (selected ? 'checkmark' : 'ellipse-outline')
              : TRAVEL_MODE_ICONS[ride.travelMode ?? 'cycling']
          }
          size={17}
          color={selected ? palette.onAccent : palette.accent}
        />
      </View>

      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, { color: palette.text }]} numberOfLines={1}>
          {ride.routeName ?? formatDateTime(ride.startedAt)}
        </Text>
        <Text style={[styles.rowSubtitle, { color: palette.textMuted }]} numberOfLines={1}>
          {formatDateTime(ride.startedAt)} ・ {(ride.distanceMeters / 1000).toFixed(1)} km ・ 平均{' '}
          {ride.averageSpeedKmh.toFixed(1)} km/h
        </Text>
      </View>

      <Text style={[styles.rowDuration, { color: palette.textSecondary }]}>
        {formatDuration(Math.round((ride.movingMs > 0 ? ride.movingMs : ride.durationMs) / 1000))}
      </Text>

      <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
    </AnimatedPressable>
  );
}

/** 走行記録の詳細 (速度カラーマップ・グラフ・統計・操作)。 */
function RideDetail({
  ride,
  neighbor,
  onDelete,
  onShare,
  onMergeNeighbor,
  onRerun,
}: {
  ride: RideLog;
  /** 時間的に隣接する記録 (直前 or 直後)。無いときは null。 */
  neighbor: RideSummary | null;
  onDelete: () => void;
  onShare: () => void;
  onMergeNeighbor: (neighborId: string) => void;
  onRerun: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  /** 軌跡の色分けモード (速度カラー / 路面コンディション)。 */
  const [trackColorMode, setTrackColorMode] = useState<'speed' | 'surface'>('speed');

  /**
   * 移動手段の手動切替 (null = 自動判別に従う)。
   * 旧形式の記録や連結で手段が混在した記録は GPS 速度分布から自動判別。
   */
  const [travelModeOverride, setTravelModeOverride] = useState<TravelMode | null>(null);
  const travelMode = useMemo(
    () => travelModeOverride ?? ride.travelMode ?? detectTravelMode(ride.track),
    [travelModeOverride, ride.travelMode, ride.track],
  );

  /** 正味走行時間 (旧形式の記録は総経過時間で代用)。 */
  const movingSeconds = Math.round((ride.movingMs > 0 ? ride.movingMs : ride.durationMs) / 1000);
  const elapsedSeconds = Math.round(ride.durationMs / 1000);

  /** 移動手段に合わせた推定消費カロリー (METs 法・体重 65kg 準拠)。 */
  const calories = Math.round(
    estimateCalories(travelMode, ride.distanceMeters, movingSeconds * 1000),
  );

  /** 連結相手の表示名 (ルート名、無ければ日時)。 */
  const neighborLabel = neighbor
    ? (neighbor.routeName ?? formatDateTime(neighbor.startedAt))
    : null;

  return (
    // 詳細へ切り替わる (記録を選び直す) ときにふわりと浮かび上がる。
    // key を ride.id にしているため、記録を変えると再マウントされ
    // フェード + スライドアップが毎回再生される。
    <FadeUpIn key={ride.id} style={styles.detail} offset={12} duration={240}>
      <View
        style={[
          styles.card,
          { backgroundColor: palette.surface, borderColor: palette.border },
          shadow(1),
        ]}
      >
        <Text style={[styles.cardTitle, { color: palette.text }]}>走行データ</Text>

        <View style={styles.statGrid}>
          <Stat label="走行距離" value={`${(ride.distanceMeters / 1000).toFixed(2)} km`} />
          <Stat
            label="正味走行時間"
            value={formatDuration(movingSeconds)}
            sub={`総経過 ${formatDuration(elapsedSeconds)}`}
          />
          <Stat label="平均速度" value={`${ride.averageSpeedKmh.toFixed(1)} km/h`} />
          <Stat label="最高速度" value={`${ride.maxSpeedKmh.toFixed(1)} km/h`} />
          <Stat label="獲得標高" value={`${Math.round(ride.elevationGainMeters)} m`} />
          <Stat
            label="消費カロリー"
            value={`${calories} kcal`}
            sub={`${TRAVEL_MODE_LABELS[travelMode]}・METs ${TRAVEL_MODE_METS[travelMode].toFixed(1)}`}
          />
          <Stat label="日付・ルート名" value={ride.routeName ?? formatDateTime(ride.startedAt)} />
        </View>

        {/* 移動手段の手動切替 (自動判別結果を初期値にする)。 */}
        <View style={styles.travelModeRow}>
          <Text style={[styles.travelModeLabel, { color: palette.textSecondary }]}>
            移動手段
          </Text>
          <AnimatedSegmentedControl
            segments={TRAVEL_MODE_SEGMENTS}
            value={travelMode}
            onChange={(key) => setTravelModeOverride(key as TravelMode)}
            style={styles.travelModeSwitch}
          />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>
          軌跡 {trackColorMode === 'surface' ? '(路面コンディション)' : '(速度カラーマップ)'}
        </Text>
        {/* 速度カラー ↔ 路面コンディションのワンタップ切り替え。 */}
        <AnimatedSegmentedControl
          segments={[
            { key: 'speed', label: '速度カラー', accessibilityLabel: '速度カラーマップを表示' },
            {
              key: 'surface',
              label: '路面コンディション',
              accessibilityLabel: '路面コンディションマップを表示',
            },
          ]}
          value={trackColorMode}
          onChange={(key) => setTrackColorMode(key as 'speed' | 'surface')}
          style={styles.modeSwitch}
        />
        <RideTrackMap
          track={ride.track}
          colorBySpeed={trackColorMode === 'speed'}
          colorMode={trackColorMode}
          travelMode={travelMode}
          lockable
        />
        {trackColorMode === 'speed' && (
          <View style={styles.legendRow}>
            {(SPEED_BANDS_BY_MODE[travelMode] ?? SPEED_BANDS_BY_MODE.cycling).map((band) => (
              <View key={band.label} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: band.color }]} />
                <Text style={[styles.legendText, { color: palette.textSecondary }]}>
                  {band.label}
                </Text>
              </View>
            ))}
          </View>
        )}
        {trackColorMode === 'surface' && (
          <View style={styles.legendRow}>
            {SURFACE_BANDS.map((band) => (
              <View key={band.label} style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: band.color }]} />
                <Text style={[styles.legendText, { color: palette.textSecondary }]}>
                  {band.label}
                </Text>
              </View>
            ))}
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: SURFACE_UNKNOWN_COLOR }]}
              />
              <Text style={[styles.legendText, { color: palette.textSecondary }]}>記録なし</Text>
            </View>
          </View>
        )}
      </View>

      <View style={styles.section}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>速度の推移</Text>
        <RideSpeedChart track={ride.track} travelMode={travelMode} />
      </View>

      {/*
        操作ボタンは 3 段構成で高さを統一する。
        1 段目: GPX 書き出し (プライマリ・横幅フル)
        2 段目: もう一度このコースを走る (セカンダリ・横幅フル・1 行)
        3 段目: 隣接する記録と連結 + 削除 (2 列・高さ統一)
      */}
      <View style={styles.buttonStack}>
        <AnimatedPressable
          style={({ pressed }) => [
            styles.primaryButton,
            { backgroundColor: palette.accent },
            pressed && styles.rowPressed,
          ]}
          onPress={onShare}
          accessibilityRole="button"
          accessibilityLabel="GPX ファイルとして書き出す"
        >
          <Ionicons name="share-outline" size={16} color={palette.onAccent} />
          <Text numberOfLines={1} style={[styles.primaryText, { color: palette.onAccent }]}>
            GPXを書き出し
          </Text>
        </AnimatedPressable>

        <AnimatedPressable
          style={({ pressed }) => [
            styles.secondaryButton,
            { backgroundColor: palette.accentSoft },
            pressed && styles.rowPressed,
          ]}
          onPress={onRerun}
          accessibilityRole="button"
          accessibilityLabel="このコースをもう一度走る"
        >
          <Ionicons name="navigate" size={16} color={palette.accent} />
          <Text numberOfLines={1} style={[styles.secondaryText, { color: palette.accent }]}>
            もう一度このコースを走る
          </Text>
        </AnimatedPressable>

        <View style={styles.buttonRow}>
          <AnimatedPressable
            style={({ pressed }) => [
              styles.smallButton,
              neighbor
                ? {
                    backgroundColor: palette.successSoft,
                    borderColor: palette.success,
                  }
                : {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                  },
              !neighbor && styles.smallButtonIdle,
              pressed && neighbor && styles.rowPressed,
            ]}
            disabled={!neighbor}
            onPress={() => {
              if (neighbor) onMergeNeighbor(neighbor.id);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              neighbor ? '隣接する走行記録と連結する' : '隣接する連結可能な記録がない'
            }
            accessibilityState={{ disabled: !neighbor }}
          >
            <Ionicons
              name="git-merge-outline"
              size={15}
              color={neighbor ? palette.success : palette.textMuted}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.smallButtonText,
                { color: neighbor ? palette.success : palette.textMuted },
              ]}
            >
              {neighborLabel ? `「${neighborLabel}」と連結` : '隣接する記録と連結'}
            </Text>
          </AnimatedPressable>

          <AnimatedPressable
            style={({ pressed }) => [
              styles.smallButton,
              { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
              pressed && styles.rowPressed,
            ]}
            onPress={onDelete}
            accessibilityRole="button"
            accessibilityLabel="この走行記録を削除"
          >
            <Ionicons name="trash-outline" size={15} color={palette.danger} />
            <Text
              numberOfLines={1}
              style={[styles.smallButtonText, { color: palette.danger }]}
            >
              削除
            </Text>
          </AnimatedPressable>
        </View>
      </View>
    </FadeUpIn>
  );
}

/**
 * テスト用走行ログの生成ボタン。
 *
 * 開発・テスト用 (動作確認用) なので控えめなアウトライン表示にして、
 * 普段の UI を汚さない。履歴が空のときは空状態の下にも出す。
 */
function SampleLogsButton({ onPress }: { onPress: () => void }): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <AnimatedPressable
      style={({ pressed }) => [
        styles.sampleButton,
        { borderColor: palette.border, backgroundColor: palette.surface },
        pressed && styles.rowPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="テスト用の走行ログを 2 件生成する"
    >
      <Ionicons name="flask-outline" size={14} color={palette.textMuted} />
      <Text style={[styles.sampleButtonText, { color: palette.textMuted }]}>
        テスト用走行ログを2件生成（動作確認用）
      </Text>
    </AnimatedPressable>
  );
}

/** 統計の 1 項目。 */
function Stat({ label, value, sub }: { label: string; value: string; sub?: string }): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View style={styles.stat}>
      <Text style={[styles.statLabel, { color: palette.textMuted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: palette.text }]} numberOfLines={1}>
        {value}
      </Text>
      {sub ? (
        <Text style={[styles.statSub, { color: palette.textMuted }]} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  travelModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
  },
  travelModeLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  travelModeSwitch: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  /** 統計ダッシュボードのカード。 */
  dashCard: {
    gap: spacing.sm,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  dashHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  dashTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  periodTabs: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: radius.pill,
    gap: 2,
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.md,
  },
  metric: {
    width: '50%',
    gap: 3,
  },
  metricIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricValue: {
    fontSize: 19,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    fontSize: 11,
  },
  dashCount: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  sampleButton: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  sampleButtonText: {
    fontSize: 12,
  },
  list: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  rowPressed: {
    opacity: 0.7,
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
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowSubtitle: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowDuration: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  mergeBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.lg,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  mergeCount: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  mergeButton: {
    flex: 1,
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.pill,
  },
  mergeButtonText: {
    fontSize: 14,
    fontWeight: '700',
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
  loading: {
    fontSize: 12,
    textAlign: 'center',
  },
  detail: {
    gap: spacing.lg,
  },
  card: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  statGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.md,
  },
  stat: {
    width: '50%',
    gap: 2,
  },
  statLabel: {
    fontSize: 11,
  },
  statValue: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statSub: {
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  section: {
    gap: spacing.sm,
  },
  buttonStack: {
    gap: spacing.sm,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  primaryButton: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
  },
  primaryText: {
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    height: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
  },
  secondaryText: {
    fontSize: 14,
    fontWeight: '700',
  },
  smallButton: {
    flex: 1,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 8,
  },
  /** 対象が無いときの控えめ表示 (文字は読める濃さを保つ)。 */
  smallButtonIdle: {
    opacity: 0.75,
  },
  smallButtonText: {
    flexShrink: 1,
    fontSize: 12.5,
    fontWeight: '700',
  },
  /** 速度 / 路面 切り替えセグメント (マップの上)。 */
  modeSwitch: {
    marginBottom: spacing.sm,
    borderColor: 'transparent',
  },
  /** 路面コンディションの凡例行。 */
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  legendText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});
