import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Coordinate, RouteOption } from '../types';
import {
  courseStatsOf,
  useCoursePlannerStore,
  type CourseStats,
} from '../store/useCoursePlannerStore';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { useToastStore } from '../store/useToastStore';
import { deleteSavedCourse, loadSavedCourses, saveCourse, type SavedCourse } from '../services/courseStorage';
import { useMapControls } from './MapCanvas';
import { useAppTheme } from '../hooks/useAppTheme';
import type { LoopBearing } from '../utils/loopPlanner';
import { formatDistanceKm, formatRouteDuration } from '../utils/format';
import { glassBlur, radius, shadow, spacing } from '../theme';

/**
 * コースプランナー (v2.0.0) の操作パネル。
 *
 * 地図をタップしてウェイポイントを追加していくカスタムコース作成と、
 * 「🎲 おまかせ周回コース」の自動生成、マイコースの保存・読み込み・
 * ナビ即起動を 1 枚のボトムパネルにまとめる。地図はパネルの裏側で
 * そのままタップできる (パネル自体は box-none)。
 */

/** 目標距離の選択肢 (おまかせ周回)。 */
const TARGET_KM_OPTIONS = [5, 10, 15, 25] as const;

/** 基準方角の選択肢 (おまかせ周回)。 */
const BEARING_OPTIONS: { value: LoopBearing; label: string }[] = [
  { value: 'auto', label: 'おまかせ' },
  { value: 'north', label: '北' },
  { value: 'east', label: '東' },
  { value: 'south', label: '南' },
  { value: 'west', label: '西' },
];

/** パネルの表示モード (作成 ↔ マイコース一覧 ↔ 周回生成)。 */
type PanelTab = 'edit' | 'saved' | 'loop';

/**
 * 保存用のコースオブジェクトを作る (ID・作成時刻はここで採番)。
 * render スコープで `Date.now()` / `new Date()` を呼ばないように
 * モジュール側のヘルパーに切り出してある。
 */
function createSavedCourse(input: {
  name: string;
  waypoints: Coordinate[];
  loop: boolean;
  route: RouteOption;
  stats: CourseStats | null;
}): SavedCourse {
  const now = Date.now();
  const fallbackName = `コース ${new Date(now).toLocaleDateString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
  })}`;
  return {
    id: `course-${now}`,
    name: input.name.length > 0 ? input.name : fallbackName,
    createdAt: now,
    waypoints: input.waypoints,
    loop: input.loop,
    distanceMeters: input.stats?.distanceMeters ?? input.route.distance,
    elevationGainMeters: input.stats?.elevationGainMeters ?? 0,
    durationS: input.stats?.durationS ?? input.route.duration,
  };
}

export const CoursePlannerPanel = memo(function CoursePlannerPanel(): React.JSX.Element | null {
  const palette = useAppTheme();
  const { focusCurrentLocation } = useMapControls();

  const waypoints = useCoursePlannerStore((state) => state.waypoints);
  const route = useCoursePlannerStore((state) => state.route);
  const loading = useCoursePlannerStore((state) => state.loading);
  const generating = useCoursePlannerStore((state) => state.generating);
  const error = useCoursePlannerStore((state) => state.error);
  const isLoop = useCoursePlannerStore((state) => state.isLoop);
  const undoWaypoint = useCoursePlannerStore((state) => state.undoWaypoint);
  const clearCourse = useCoursePlannerStore((state) => state.clearCourse);
  const makeRoundTrip = useCoursePlannerStore((state) => state.makeRoundTrip);
  const generateLoop = useCoursePlannerStore((state) => state.generateLoop);
  const startCourseNavigation = useCoursePlannerStore((state) => state.startCourseNavigation);
  const loadCourseWaypoints = useCoursePlannerStore((state) => state.loadCourseWaypoints);

  const [tab, setTab] = useState<PanelTab>('edit');
  const [savedCourses, setSavedCourses] = useState<SavedCourse[]>([]);
  const [targetKm, setTargetKm] = useState<number>(10);
  const [bearing, setBearing] = useState<LoopBearing>('auto');
  const [courseName, setCourseName] = useState('');
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // パネルを開いたら保存済みコースを読み込む。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const courses = await loadSavedCourses();
      if (!cancelled) setSavedCourses(courses);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stats = route != null ? courseStatsOf(route) : null;
  const canNavigate = route != null && !loading && !generating;
  const canSave = route != null && waypoints.length >= 2 && !loading && !generating;
  /** 往復にできる条件: 2 点以上・まだ周回でない。 */
  const canRoundTrip = waypoints.length >= 2 && !isLoop && !loading;

  /** コースを保存する (名前未入力なら日付名)。 */
  const handleSave = () => {
    if (route == null) return;
    const course = createSavedCourse({
      name: courseName.trim(),
      waypoints,
      loop: isLoop,
      route,
      stats,
    });
    void (async () => {
      const next = await saveCourse(course);
      setSavedCourses(next);
      setSavedAt(Date.now());
      setCourseName('');
      useToastStore.getState().show(`💾 「${course.name}」をマイコースに保存しました`);
    })();
  };

  /** 保存済みコースを読み込んで編集に戻す。 */
  const handleLoad = (course: SavedCourse) => {
    void (async () => {
      await loadCourseWaypoints(course.waypoints, course.loop);
      setTab('edit');
      focusCurrentLocation();
    })();
  };

  /** 保存済みコースで即ナビ開始 (ルートを再取得してから)。 */
  const handleStartSaved = (course: SavedCourse) => {
    const store = useCoursePlannerStore.getState();
    void (async () => {
      await store.loadCourseWaypoints(course.waypoints, course.loop);
      const loaded = useCoursePlannerStore.getState();
      if (loaded.route == null) {
        useToastStore.getState().show('⚠️ コースのルートを取得できませんでした');
        return;
      }
      const destination = loaded.waypoints[loaded.waypoints.length - 1]!;
      store.startCourseNavigation(loaded.route, destination, course.name);
    })();
  };

  /** おまかせ周回を生成する (現在地またはコース始点から)。 */
  const handleGenerate = () => {
    const store = useCoursePlannerStore.getState();
    // スタート地点が決まっていればそこから、無ければ現在地から。
    const position = store.waypoints[0] ?? useLocationStore.getState().position;
    if (position == null) {
      useToastStore.getState().show('現在地を取得してから試してください');
      return;
    }
    void (async () => {
      const ok = await generateLoop(position, targetKm, bearing);
      if (ok) {
        setTab('edit');
        focusCurrentLocation();
      }
    })();
  };

  /** コースを削除する。 */
  const handleDelete = (course: SavedCourse) => {
    void (async () => {
      const next = await deleteSavedCourse(course.id);
      setSavedCourses(next);
    })();
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      <View
        style={[
          styles.card,
          { backgroundColor: palette.base, borderColor: palette.border },
          shadow(3),
        ]}
      >
        {/*
          ヘッダ: 他のサブ画面 (SubScreen) と同じ構成 —
          左に丸い「戻る」ボタン (chevron-back)、中央にタイトル。
          戻る = 地図へ戻る (コースを破棄して home へ)。
        */}
        <View style={styles.header}>
          <Pressable
            style={[
              styles.backButton,
              { backgroundColor: palette.glass, borderColor: palette.border },
              glassBlur,
            ]}
            onPress={() => {
              useCoursePlannerStore.getState().reset();
              useAppStore.getState().setMode('home');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="コースプランナーを閉じる"
          >
            <Ionicons name="chevron-back" size={22} color={palette.text} />
          </Pressable>
          <Text style={[styles.headerTitle, { color: palette.text }]} numberOfLines={1}>
            コースプランナー
          </Text>
          {/* 戻るボタンと視覚バランスを取るための右側スペーサ。 */}
          <View style={styles.headerSpacer} />
        </View>

        {/* タブ切替 (作成 / マイコース / おまかせ周回)。白カードに載せる。 */}
        <View style={[styles.tabRow, { backgroundColor: palette.surface }]}>
          {(
            [
              { key: 'edit', label: 'コース作成', icon: 'create-outline' },
              { key: 'loop', label: '🎲 おまかせ周回', icon: 'dice-outline' },
              { key: 'saved', label: 'マイコース', icon: 'bookmark-outline' },
            ] as { key: PanelTab; label: string; icon: string }[]
          ).map((item) => (
            <Pressable
              key={item.key}
              style={[
                styles.tabItem,
                tab === item.key && { backgroundColor: palette.chip },
              ]}
              onPress={() => setTab(item.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === item.key }}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: tab === item.key ? palette.text : palette.textMuted },
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {tab === 'edit' ? (
          <View style={styles.tabBody}>
            {/* ヒント / 状態行。 */}
            <Text style={[styles.hint, { color: palette.textMuted }]} numberOfLines={2}>
              {waypoints.length === 0
                ? '地図をタップしてスタート地点を置いてください'
                : waypoints.length === 1
                  ? '次に経由地をタップで追加してください (タップごとにルートを自動接続)'
                  : isLoop
                    ? `周回コース (${waypoints.length - 1} 箇所を巡ってスタート地点へ戻る)`
                    : `${waypoints.length} 箇所のコース。地図タップで追加・「往復にする」で折り返し`}
            </Text>

            {/* 統計行: 総距離・予想所要時間・獲得標高。
                ルート選択画面と同じ白カード (radius 16 + 控えめシャドウ)。 */}
            <View style={[styles.statsRow, { backgroundColor: palette.surface }, shadow(1)]}>
              <StatCell
                icon="resize-outline"
                label="距離"
                value={stats ? formatDistanceKm(stats.distanceMeters) : '--'}
                palette={palette}
              />
              <StatCell
                icon="time-outline"
                label="時間"
                value={stats ? formatRouteDuration(stats.durationS) : '--'}
                palette={palette}
              />
              <StatCell
                icon="trending-up-outline"
                label="獲得標高"
                value={stats ? `${Math.round(stats.elevationGainMeters)}m` : '--'}
                palette={palette}
              />
            </View>

            {loading ? (
              <Text style={[styles.hint, { color: palette.accent }]}>
                ルートを作成中…
              </Text>
            ) : null}
            {generating ? (
              <Text style={[styles.hint, { color: palette.accent }]}>
                おまかせ周回を生成中…
              </Text>
            ) : null}
            {error != null ? (
              <Text style={[styles.hint, { color: palette.danger ?? palette.textMuted }]}>
                {error}
              </Text>
            ) : null}

            {/* 操作ボタン列。 */}
            <View style={styles.actionRow}>
              <ActionButton
                icon="arrow-undo-outline"
                label="1つ戻る"
                disabled={waypoints.length === 0 || loading || generating}
                onPress={() => {
                  void undoWaypoint();
                }}
                palette={palette}
              />
              <ActionButton
                icon="repeat-outline"
                label="往復にする"
                disabled={!canRoundTrip}
                onPress={() => {
                  void makeRoundTrip();
                }}
                palette={palette}
              />
              <ActionButton
                icon="trash-outline"
                label="全クリア"
                disabled={waypoints.length === 0 || loading || generating}
                onPress={() => {
                  clearCourse();
                  setSavedAt(null);
                }}
                palette={palette}
              />
            </View>

            {/* 保存エリア。白カードに載せる。 */}
            {canSave ? (
              <View style={[styles.saveBox, { backgroundColor: palette.surface, borderColor: palette.border }, shadow(1)]}>
                <TextInput
                  style={[styles.nameInput, { color: palette.text, borderColor: palette.border, backgroundColor: palette.base }]}
                  value={courseName}
                  onChangeText={setCourseName}
                  placeholder="コース名 (例: 川沿い 10km 周回)"
                  placeholderTextColor={palette.textMuted}
                  maxLength={30}
                  accessibilityLabel="コース名を入力"
                />
                <Pressable
                  style={({ pressed }) => [
                    styles.saveButton,
                    { backgroundColor: palette.accent },
                    pressed && styles.pressFeedback,
                  ]}
                  onPress={handleSave}
                  accessibilityRole="button"
                  accessibilityLabel="コースを保存する"
                >
                  <Ionicons name="save-outline" size={13} color={palette.onAccent} />
                  <Text style={[styles.saveButtonText, { color: palette.onAccent }]}>
                    コースを保存
                  </Text>
                </Pressable>
                {savedAt != null ? (
                  <Text style={[styles.hint, { color: palette.textMuted }]}>保存しました。</Text>
                ) : null}
              </View>
            ) : null}

            {/* ナビ即起動。 */}
            <Pressable
              style={({ pressed }) => [
                styles.navButton,
                { backgroundColor: canNavigate ? palette.accent : palette.surfaceAlt },
                pressed && styles.pressFeedback,
              ]}
              disabled={!canNavigate}
              onPress={() => {
                if (route == null) return;
                const destination = waypoints[waypoints.length - 1]!;
                startCourseNavigation(route, destination, courseName.trim() || 'マイコース');
              }}
              accessibilityRole="button"
              accessibilityLabel="このコースでナビを開始する"
            >
              <Ionicons
                name="navigate"
                size={14}
                color={canNavigate ? palette.onAccent : palette.textMuted}
              />
              <Text
                style={[
                  styles.navButtonText,
                  { color: canNavigate ? palette.onAccent : palette.textMuted },
                ]}
              >
                このコースでナビ開始
              </Text>
            </Pressable>
          </View>
        ) : null}

        {tab === 'loop' ? (
          <View style={styles.tabBody}>
            <Text style={[styles.hint, { color: palette.textMuted }]}>
              目標距離と方角を選んで「生成」。現在地 (またはコース始点) から
              出発して別々の道を巡り、スタート地点へ戻る周回ルートを自動作成します。
            </Text>
            <View style={styles.chipRow}>
              {TARGET_KM_OPTIONS.map((km) => (
                <Pressable
                  key={km}
                  style={[
                    styles.chip,
                    { borderColor: palette.border },
                    targetKm === km && { backgroundColor: palette.accent, borderColor: palette.accent },
                  ]}
                  onPress={() => setTargetKm(km)}
                  accessibilityRole="button"
                  accessibilityLabel={`目標距離 ${km}キロメートル`}
                  accessibilityState={{ selected: targetKm === km }}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: targetKm === km ? palette.onAccent : palette.text },
                    ]}
                  >
                    {km}km
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.chipRow}>
              {BEARING_OPTIONS.map((option) => (
                <Pressable
                  key={option.value}
                  style={[
                    styles.chip,
                    { borderColor: palette.border },
                    bearing === option.value && { backgroundColor: palette.accentSoft, borderColor: palette.accent },
                  ]}
                  onPress={() => setBearing(option.value)}
                  accessibilityRole="button"
                  accessibilityLabel={`基準方角 ${option.label}`}
                  accessibilityState={{ selected: bearing === option.value }}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: bearing === option.value ? palette.accent : palette.text },
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.generateButton,
                { backgroundColor: palette.accent },
                pressed && styles.pressFeedback,
              ]}
              disabled={generating}
              onPress={handleGenerate}
              accessibilityRole="button"
              accessibilityLabel="おまかせ周回コースを生成する"
            >
              <Ionicons name="dice-outline" size={15} color={palette.onAccent} />
              <Text style={[styles.generateText, { color: palette.onAccent }]}>
                {generating ? '生成中…' : '生成'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {tab === 'saved' ? (
          <View style={styles.tabBody}>
            {savedCourses.length === 0 ? (
              <Text style={[styles.hint, { color: palette.textMuted }]}>
                まだ保存されたコースがありません。「コース作成」で作って保存すると
                ここに出ます。
              </Text>
            ) : (
              <View style={styles.courseList}>
                {savedCourses.slice(0, 5).map((course) => (
                  <View
                    key={course.id}
                    style={[styles.courseRow, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <View style={styles.courseRowText}>
                      <Text style={[styles.courseName, { color: palette.text }]} numberOfLines={1}>
                        {course.loop ? '🔄 ' : '📍 '}
                        {course.name}
                      </Text>
                      <Text style={[styles.courseMeta, { color: palette.textMuted }]} numberOfLines={1}>
                        {formatDistanceKm(course.distanceMeters)} ・{' '}
                        {formatRouteDuration(course.durationS)} ・ 獲得{' '}
                        {Math.round(course.elevationGainMeters)}m
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.miniButton, { backgroundColor: palette.accent }]}
                      onPress={() => handleStartSaved(course)}
                      accessibilityRole="button"
                      accessibilityLabel={`${course.name} でナビを開始する`}
                    >
                      <Ionicons name="navigate" size={12} color={palette.onAccent} />
                      <Text style={[styles.miniButtonText, { color: palette.onAccent }]}>ナビ</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.miniButton, { backgroundColor: palette.surfaceAlt }]}
                      onPress={() => handleLoad(course)}
                      accessibilityRole="button"
                      accessibilityLabel={`${course.name} を編集画面に読み込む`}
                    >
                      <Ionicons name="folder-open-outline" size={12} color={palette.text} />
                      <Text style={[styles.miniButtonText, { color: palette.text }]}>開く</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.miniButton, { backgroundColor: palette.surfaceAlt }]}
                      onPress={() => handleDelete(course)}
                      accessibilityRole="button"
                      accessibilityLabel={`${course.name} を削除する`}
                    >
                      <Ionicons name="trash-outline" size={12} color={palette.danger ?? palette.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}
      </View>
    </View>
  );
});

/** 統計の 1 セル。 */
function StatCell({
  icon,
  label,
  value,
  palette,
}: {
  icon: string;
  label: string;
  value: string;
  palette: ReturnType<typeof useAppTheme>;
}): React.JSX.Element {
  return (
    <View style={styles.statCell}>
      <Ionicons name={icon as React.ComponentProps<typeof Ionicons>['name']} size={11} color={palette.textMuted} />
      <Text style={[styles.statLabel, { color: palette.textMuted }]}>{label}</Text>
      <Text style={[styles.statValue, { color: palette.text }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/** 操作ボタン (1つ戻る / 往復にする / 全クリア)。 */
function ActionButton({
  icon,
  label,
  disabled,
  onPress,
  palette,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  disabled: boolean;
  onPress: () => void;
  palette: ReturnType<typeof useAppTheme>;
}): React.JSX.Element {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.actionButton,
        { backgroundColor: disabled ? palette.surfaceAlt : palette.surface, borderColor: palette.border },
        pressed && !disabled && styles.pressFeedback,
      ]}
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Ionicons
        name={icon}
        size={13}
        color={disabled ? palette.textMuted : palette.text}
      />
      <Text
        style={[
          styles.actionButtonText,
          { color: disabled ? palette.textMuted : palette.text },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.xl,
  },
  /** パネル本体。他のサブ画面と同じ不透明ベース色 + radius 16 (v2.1.3)。 */
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: spacing.md,
    maxHeight: 480,
  },
  /** サブ画面と同じヘッダ行 (戻るボタン + 中央タイトル)。 */
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingBottom: spacing.xs,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  headerSpacer: {
    width: 40,
    height: 40,
  },
  tabRow: {
    flexDirection: 'row',
    borderRadius: radius.sm,
    padding: 2,
    marginTop: spacing.sm,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 5,
    borderRadius: radius.sm - 1,
  },
  tabText: {
    fontSize: 11,
    fontWeight: '700',
  },
  tabBody: {
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  hint: {
    fontSize: 11,
    lineHeight: 15,
  },
  /** 統計カード: 白地 + radius 16 + 控えめなシャドウ (ルート選択画面と共通)。 */
  statsRow: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    paddingVertical: 10,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    gap: 1,
  },
  statLabel: {
    fontSize: 9.5,
    fontWeight: '600',
  },
  statValue: {
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    gap: 6,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 30,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  actionButtonText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  saveBox: {
    gap: 6,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.sm,
  },
  nameInput: {
    height: 32,
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    fontSize: 12,
    paddingVertical: 0,
  },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 30,
    borderRadius: radius.sm,
  },
  saveButtonText: {
    fontSize: 11.5,
    fontWeight: '800',
  },
  navButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 34,
    borderRadius: radius.sm,
  },
  navButtonText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 12,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  generateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 34,
    borderRadius: radius.sm,
  },
  generateText: {
    fontSize: 12.5,
    fontWeight: '800',
  },
  courseList: {
    gap: 6,
  },
  courseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: 7,
  },
  courseRowText: {
    flex: 1,
    gap: 1,
  },
  courseName: {
    fontSize: 12,
    fontWeight: '700',
  },
  courseMeta: {
    fontSize: 10,
  },
  miniButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 24,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  miniButtonText: {
    fontSize: 10,
    fontWeight: '700',
  },
  pressFeedback: {
    opacity: 0.8,
  },
});
