import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { AnimatedSegmentedControl, LoadingPulse } from './AnimatedPrimitives';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';
import type { RoutePolicy, TravelMode } from '../types';
import {
  cyclingCruiseSpeedKmh,
  displayDurationFor,
} from '../utils/cyclingDuration';
import { formatClock, formatDistanceKm, formatRouteDuration } from '../utils/format';
import { routeOptionsOf } from '../utils/routes';

import { useMapControls } from './MapCanvas';
import { RouteElevationProfile } from './RouteElevationProfile';
import { useToastStore } from '../store/useToastStore';
import { ensurePersonalEtaProfileLoaded } from '../services/personalEtaEngine';
import { personalEtaProfileSync } from '../utils/personalEta';
import { glassBlur, radius, shadow } from '../theme';

/** ドラッグハンドルの色 (ライト / ダーク共通のシンプルグレー)。 */
const HANDLE_COLOR = '#CBD5E1';

/**
 * シートの 3 段階スナップ (画面高さに対する比)。
 *
 * - 最小 (22%): 地図を最大限広く。選択中ルートの要約 + ナビ開始だけ。
 * - 標準 (42%): 初期表示。地図が画面の上約 60% 見えるバランス。
 * - 全開 (75%): 経由地の並べ替えやルート比較用。
 */
const SNAP_RATIOS = [0.22, 0.42, 0.75] as const;
const SNAP_MIN = 0;
const SNAP_STANDARD = 1;
const SNAP_FULL = 2;

/**
 * 標準スナップの高さを「中身の実高さ + 外枠」から算出するときの
 * シート本体の固定余白。ナビ行はスタイルで高さが固定 (46 + 6 + 10)。
 */
const SHEET_TOP_PADDING = 6;
const NAV_ROW_HEIGHT = 62;

/** 移動手段タブ。並び順は地図の配色と合わせる。 */
const TRAVEL_TABS: { mode: TravelMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { mode: 'driving', label: '車', icon: 'car' },
  { mode: 'cycling', label: '自転車', icon: 'bicycle' },
  { mode: 'walking', label: '徒歩', icon: 'walk' },
];

/**
 * ルート方針 (セグメントタブ / 自転車ルートの性格)。
 *
 * 自転車モードの主候補はどの方針でも Valhalla の pedestrian costing で
 * **歩道線 (footway) を通る** (階段・歩道橋 0 / 歩道優先 walkway_factor 0.7)。
 * 方針は代替候補の歩道優先度の強弱として現れる:
 *
 * - 「標準」: 歩道優先の基準セット (既定)。
 * - 「安心 (歩道)」: 歩道・遊歩道をより強く優先する代替候補も用意。
 *   ORS では green / quiet 重み付けを併用。
 * - 「平坦」: 歩道優先は共通。坂の影響はアプリ側の所要時間モデルが反映。
 *
 * タブの文字は短く (「標準」「安心」「平坦」)、詳しい説明は
 * アクセシビリティラベルに回す (行がギチギチにならないように)。
 */
const POLICY_TABS: {
  policy: RoutePolicy;
  label: string;
  a11y: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  {
    policy: 'roads',
    label: '標準',
    a11y: '標準（大通りを走る）',
    icon: 'speedometer-outline',
  },
  {
    policy: 'safe',
    label: '安心',
    a11y: '安心（歩道・川沿い）',
    icon: 'shield-checkmark-outline',
  },
  {
    policy: 'flat',
    label: '平坦',
    a11y: '平坦（坂道回避）',
    icon: 'trending-down-outline',
  },
];

/**
 * 横スクロールのルート候補カード (1 枚の高さ約 64px)。
 *
 * 従来の縦 3 段積みから横並びに変えて、シートの縦幅を大幅に削減した。
 * タップでその候補に切り替わる (地図の線・所要時間・グラフも連動)。
 */
const RouteOptionCard = memo(function RouteOptionCard({
  duration,
  detail,
  selected,
  onPress,
}: {
  /** 所要時間 (例: 「58分」)。 */
  duration: string;
  /** 詳細行 (例: 「12.3km • 18:24着」)。 */
  detail: string;
  selected: boolean;
  onPress: () => void;
}) {
  const palette = useAppTheme();

  return (
    <Pressable
      style={({ pressed }) => [
        styles.routeCard,
        { backgroundColor: selected ? palette.surface : palette.surfaceAlt },
        selected ? { borderColor: palette.accent, borderWidth: 1.5 } : { borderColor: palette.border },
        pressed && styles.routeCardPressed,
      ]}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`所要時間 ${duration} のルート`}
    >
      <Text
        style={[styles.routeCardDuration, { color: selected ? palette.accent : palette.text }]}
        numberOfLines={1}
      >
        {duration}
      </Text>
      <Text style={[styles.routeCardDetail, { color: palette.textMuted }]} numberOfLines={1}>
        {detail}
      </Text>
    </Pressable>
  );
});

/**
 * 所要時間を「数字は太字 tabular-nums・単位 (時間/分) は小さめ」
 * に分けて表示する。
 *
 * `formatRouteDuration` の出力 (例: 「1時間15分」) を正規表現で
 * 数字と単位に分割し、ネストした Text で描画する。値の計算は
 * formatRouteDuration に一本化されているため、表示の整形だけを
 * ここで担当する。
 */
function DurationText({ seconds }: { seconds: number }): React.JSX.Element {
  const label = formatRouteDuration(seconds);
  const parts = label.match(/\d+|[^0-9]+/g) ?? [label];
  return (
    <>
      {parts.map((part, index) =>
        /^\d+$/.test(part) ? (
          <Text key={`duration-number-${index}`} style={styles.durationNumber}>
            {part}
          </Text>
        ) : (
          <Text key={`duration-unit-${index}`} style={styles.durationUnit}>
            {part}
          </Text>
        ),
      )}
    </>
  );
}

/**
 * 経路確認シート (3 段階スナップ)。
 *
 * - ドラッグハンドル + 要約行を上下にドラッグすると 22% / 42% / 75% の
 *   3 段階でスナップする (速度も考慮)。
 * - 中身 (候補カード・経由地・グラフ) は ScrollView で独立スクロール。
 *   ドラッグ領域 (ハンドル + 要約行) とスクロール領域を分けているので、
 *   ジェスチャーが干渉しない。
 * - 最小スナップでは「所要時間・到着時刻・距離 + ナビ開始」だけを出し、
 *   地図を最大限広く使える。
 *
 * React Native の Animated + PanResponder だけで実装している
 * (reanimated / gesture-handler の native 依存を増やさないため)。
 * 高さ (layout) のアニメーションは JS ドライバで動かす。
 */
export const RoutePlanSheet = memo(function RoutePlanSheet(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const { height: screenHeight } = useWindowDimensions();
  const { focusCurrentLocation, isCameraFollowing } = useMapControls();

  const travelMode = useAppStore((state) => state.travelMode);
  const routePolicy = useAppStore((state) => state.routePolicy);
  const routePlans = useAppStore((state) => state.routePlans);
  const selectedRouteIndexes = useAppStore((state) => state.selectedRouteIndexes);
  const routeEtas = useAppStore((state) => state.routeEtas);
  const loading = useAppStore((state) => state.routeLoading);
  const error = useAppStore((state) => state.routeError);
  const gpxCourse = useAppStore((state) => state.gpxCourse);
  const waypoints = useAppStore((state) => state.waypoints);
  const removeWaypoint = useAppStore((state) => state.removeWaypoint);
  const moveWaypoint = useAppStore((state) => state.moveWaypoint);

  const plan = routePlans[travelMode] ?? null;
  const options = routeOptionsOf(plan);
  const selectedIndex = selectedRouteIndexes[travelMode] ?? 0;
  const etas = routeEtas[travelMode] ?? [];

  // 自転車モードのリアル所要時間モデルに渡す巡航速度 (設定の巡航ペース)。
  const cyclingPace = useSettingsStore((state) => state.settings.cyclingPace);
  const cruiseSpeedKmh = cyclingCruiseSpeedKmh(cyclingPace);

  // パーソナル ETA (脚力学習): 学習済みなら「学習済速度反映」バッジを出す。
  const [etaLearned, setEtaLearned] = useState(
    () => personalEtaProfileSync().learned,
  );
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const profile = await ensurePersonalEtaProfileLoaded();
      if (!cancelled) setEtaLearned(profile.learned);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // スナップ位置。描画の分岐 (最小では詳細を隠す) に使うため state も持つ。
  const [snap, setSnap] = useState(SNAP_STANDARD);

  // 3 スナップの高さ (px)。最小と全開は画面比で固定。
  const minHeight = Math.round(screenHeight * SNAP_RATIOS[SNAP_MIN]);
  const fullHeight = Math.round(screenHeight * SNAP_RATIOS[SNAP_FULL]);

  // 標準スナップの高さは「中身の実高さ」に合わせて自動調整する。
  // (高低差バーを閉じているときに、バーとナビ開始の間に
  //  ポッカリ空白が空かないようにするため)
  // 中身 (ScrollView のコンテンツ) と外枠 (ハンドル+要約行 / ナビ行) を
  // onLayout で測って合計する。測る前は画面比 42% を代わりに使う。
  const [contentHeight, setContentHeight] = useState(0);
  const [chromeHeight, setChromeHeight] = useState(0);

  const fallbackStandardHeight = Math.round(screenHeight * SNAP_RATIOS[SNAP_STANDARD]);
  const standardHeight =
    contentHeight > 0
      ? Math.min(fullHeight, Math.max(minHeight, Math.round(contentHeight + chromeHeight)))
      : fallbackStandardHeight;

  // スナップ位置を 0..2 の連続値で保持する Animated 値。
  // 0 = 最小 / 1 = 標準 / 2 = 全開。高さはこれを補間して出す。
  const [snapProgress] = useState(() => new Animated.Value(SNAP_STANDARD));

  // ドラッグ開始時の progress。イベントハンドラ内でのみ読み書きする。
  const dragStart = useRef(0);
  // ドラッグ中かどうか (中身の高さが変わってもドラッグを妨げないように)。
  const dragging = useRef(false);

  useEffect(() => {
    // ネイティブドライバでは height を動かせないため JS ドライバ。
    // ドラッグ中の毎フレーム更新はこのシートのサイズなら十分滑らか。
    const id = snapProgress.addListener(({ value }) => {
      dragStart.current = value;
    });
    return () => snapProgress.removeListener(id);
  }, [snapProgress]);

  const springToSnap = (target: number) => {
    setSnap(target);
    Animated.spring(snapProgress, {
      toValue: target,
      useNativeDriver: false,
      damping: 24,
      stiffness: 260,
      mass: 0.9,
    }).start();
  };

  /**
   * 中身の高さが変わったら (例: 高低差グラフの開閉、経由地の追加)
   * 標準スナップの高さを追いかけさせて滑らかに伸縮させる。
   */
  useEffect(() => {
    if (contentHeight <= 0 || chromeHeight <= 0) return;
    if (snap !== SNAP_STANDARD || dragging.current) return;
    Animated.spring(snapProgress, {
      toValue: SNAP_STANDARD,
      useNativeDriver: false,
      damping: 24,
      stiffness: 260,
      mass: 0.9,
    }).start();
    // snapProgress は不変 (useState で保持) なので依存に不要。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentHeight, chromeHeight, snap]);

  // ハンドル + 要約行のドラッグでシートの高さを変える。
  // (中身の ScrollView とは領域が分かれているためスクロールと干渉しない)
  const panResponder = useMemo(
    () =>
      // dragging / dragStart へのアクセスはすべてジェスチャーのコールバック
      // 内で行われる (描画中には読まない)。lint の「render 中の ref 参照」
      // は PanResponder.create の引数オブジェクトを一括で見るための誤検知。
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          dragging.current = true;
          snapProgress.stopAnimation();
        },
        onPanResponderMove: (_, gesture) => {
          // 上に引く (dy < 0) ほど progress が増える。
          const unit = (fullHeight - minHeight) / SNAP_FULL;
          const next = Math.max(SNAP_MIN, Math.min(SNAP_FULL, dragStart.current - gesture.dy / unit));
          snapProgress.setValue(next);
        },
        onPanResponderRelease: (_, gesture) => {
          const unit = (fullHeight - minHeight) / SNAP_FULL;
          const current = Math.max(
            SNAP_MIN,
            Math.min(SNAP_FULL, dragStart.current - gesture.dy / unit),
          );
          // 速度で次のスナップを決める (素早く引けば隣のスナップへ)。
          let target = Math.round(current);
          if (gesture.vy < -0.45) target = Math.min(SNAP_FULL, Math.ceil(current));
          else if (gesture.vy > 0.45) target = Math.max(SNAP_MIN, Math.floor(current));
          dragging.current = false;
          springToSnap(target);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapProgress, fullHeight, minHeight],
  );

  /** アニメーションするシートの高さ (標準 = 中身の実高さに合わせる)。 */
  const sheetHeight = snapProgress.interpolate({
    inputRange: [SNAP_MIN, SNAP_STANDARD, SNAP_FULL],
    outputRange: [minHeight, standardHeight, fullHeight],
    extrapolate: 'clamp',
  });

  /** 検索画面を「経由地ピック」モードで開く。 */
  const openWaypointPicker = () => {
    const store = useAppStore.getState();
    store.setWaypointPickMode(true);
    store.openSearch();
  };

  /**
   * 「別ルートで帰る」: 行き先と出発地を入れ替えて、
   * 行きと違う候補を優先的に選ぶ。
   */
  const returnWithDifferentRoute = () => {
    const store = useAppStore.getState();
    if (!store.destination) return;
    // 現在地出発で出発地の記録がない場合は入れ替えられない。
    if (!store.origin && !store.lastRouteOrigin) {
      useToastStore.getState().show('出発地を記録できていないため戻れません');
      return;
    }
    store.requestReturnRoute();
    useToastStore.getState().show('行きと違うルートで帰ります');
  };

  const startNavigation = () => {
    if (options.length === 0) return;
    const store = useAppStore.getState();
    // ナビを開始するときは現在地への追従を再開する。
    store.setCameraFollowing(true);
    // 出発地を現在地以外に設定しているときは、現在地からのナビでは
    // 即逸脱扱いになるため、**選択した出発地からのプレビュー走行
    // (デモ走行)** として開始する (長押しと同じ挙動)。
    if (store.origin) {
      useToastStore.getState().show('選択した出発地からのプレビュー走行を開始します');
      store.setDemoMode(true);
      store.setMode('navigating');
      return;
    }
    store.setMode('navigating');
  };

  /**
   * 長押しでデモ走行を開始する。
   *
   * GPS が効かない室内でも、ルート上を疑似的に移動して
   * 自動ステップ送り・残り距離の減少・到着判定を確認できる。
   */
  const startDemoNavigation = () => {
    if (options.length === 0) return;
    const store = useAppStore.getState();
    store.setCameraFollowing(true);
    store.setDemoMode(true);
    store.setMode('navigating');
  };

  // 選択中のルートの要約 (最小スナップでも見える行)。
  const selectedOption = options[selectedIndex] ?? null;
  const selectedEta = etas[selectedIndex];
  const selectedSummary = selectedOption
    ? `${formatDistanceKm(selectedOption.distance)}${
        selectedEta ? ` • ${formatClock(selectedEta)}着` : ''
      }`
    : loading
      ? 'ルートを計算しています…'
      : 'ルート候補がありません';

  // 選択中の手段のルートが取得できなかった場合の表示。
  const missingPlan = !loading && !error && routePlans[travelMode] == null;

  // 最小スナップでは詳細を全部隠す (地図を広く見るため)。
  const showDetails = snap !== SNAP_MIN;
  const showFullList = snap === SNAP_FULL;

  return (
    <View
      style={[styles.wrapper, { paddingBottom: insets.bottom + 12 }]}
      pointerEvents="box-none"
    >
      <Animated.View
        style={[
          styles.sheet,
          { backgroundColor: palette.sheet, height: sheetHeight },
          glassBlur,
        ]}
      >
        <LiquidGlassOverlay />
        {/* ドラッグ領域: ハンドル + 要約行 (ここだけ上下スワイプでスナップ) */}
        <View
          style={styles.dragZone}
          {...panResponder.panHandlers}
          onLayout={(event) => {
            const height = event.nativeEvent.layout.height;
            setChromeHeight((previous) =>
              Math.abs(previous - (height + NAV_ROW_HEIGHT + SHEET_TOP_PADDING)) > 1
                ? height + NAV_ROW_HEIGHT + SHEET_TOP_PADDING
                : previous,
            );
          }}
        >
          <View style={[styles.handle, { backgroundColor: HANDLE_COLOR }]} />

          {/* GPX コース読み込み中の情報バナー (コース名・距離・獲得標高・所要時間)。 */}
          {gpxCourse ? (
            <View style={[styles.gpxBanner, { backgroundColor: palette.surfaceAlt }]}>
              <Ionicons name="map-outline" size={14} color={palette.accent} />
              <Text style={[styles.gpxBannerName, { color: palette.text }]} numberOfLines={1}>
                {gpxCourse.name}
              </Text>
              <Text style={[styles.gpxBannerStats, { color: palette.textMuted }]}>
                {formatDistanceKm(gpxCourse.totalDistanceMeters)} · 獲得標高{' '}
                {Math.round(gpxCourse.elevationGainMeters)}m · {formatRouteDuration(
                  gpxCourse.estimatedDurationS,
                )}
              </Text>
            </View>
          ) : null}

          {/* 要約行: 所要時間・到着時刻・距離 + 「＋ 経由地」ピル (最小スナップでも見える) */}
          <View style={styles.summaryRow} pointerEvents="box-none">
            <Text
              style={[styles.summaryDuration, { color: palette.accent }]}
              numberOfLines={1}
              accessibilityLabel={`所要時間 ${formatRouteDuration(
                selectedOption
                  ? displayDurationFor(selectedOption, travelMode, cruiseSpeedKmh)
                  : 0,
              )}`}
            >
              {selectedOption ? (
                <DurationText
                  seconds={displayDurationFor(
                    selectedOption,
                    travelMode,
                    cruiseSpeedKmh,
                  )}
                />
              ) : (
                '--'
              )}
            </Text>
            <Text style={[styles.summaryDetail, { color: palette.textMuted }]} numberOfLines={1}>
              {selectedSummary}
            </Text>

            {/* 学習済み脚力で ETA を計算している控えめなステータス表示。 */}
            {etaLearned && travelMode === 'cycling' ? (
              <View
                style={[styles.etaLearnedBadge, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
                pointerEvents="none"
              >
                <Ionicons name="sparkles-outline" size={10} color={palette.accent} />
                <Text style={[styles.etaLearnedText, { color: palette.textSecondary }]}>
                  学習済速度反映
                </Text>
              </View>
            ) : null}

            {/* 経由地を検索から追加する洗練されたピルボタン (所要時間の右端)。 */}
            <Pressable
              style={({ pressed }) => [
                styles.addWaypointPill,
                { borderColor: palette.accent },
                pressed && styles.pillPressed,
              ]}
              onPress={openWaypointPicker}
              accessibilityRole="button"
              accessibilityLabel="経由地を追加"
            >
              <Ionicons name="add" size={14} color={palette.accent} />
              <Text style={[styles.addWaypointPillText, { color: palette.accent }]}>経由地</Text>
            </Pressable>
          </View>

          {/* 現在地へ戻るボタン (シート右上・小さく)。 */}
          <Pressable
            style={[
              styles.locateButton,
              { backgroundColor: palette.glass, borderColor: palette.border },
            ]}
            onPress={focusCurrentLocation}
            accessibilityRole="button"
            accessibilityState={{ selected: isCameraFollowing }}
            accessibilityLabel={
              isCameraFollowing ? '現在地に追従しています' : '現在地へ移動して追従を再開'
            }
          >
            <Ionicons
              name="locate"
              size={16}
              color={!isCameraFollowing ? palette.textMuted : palette.accent}
            />
          </Pressable>
        </View>

        {/* 中身: 標準 / 全開でだけ出す (最小では地図を広く見るため隠す) */}
        {showDetails && (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={styles.scrollInner}
              onLayout={(event) => {
                const height = event.nativeEvent.layout.height;
                setContentHeight((previous) =>
                  Math.abs(previous - height) > 1 ? height : previous,
                );
              }}
            >
            {/* 1 段目: 移動手段タブ (スライディングピル — 白いピルがバネで滑る) */}
            <AnimatedSegmentedControl
              segments={TRAVEL_TABS.map((tab) => {
                const tabPlan = routePlans[tab.mode];
                const tabOptions = routeOptionsOf(tabPlan);
                const duration =
                  tabOptions.length > 0
                    ? formatRouteDuration(
                        displayDurationFor(
                          tabOptions[0],
                          tab.mode,
                          cyclingCruiseSpeedKmh(
                            useSettingsStore.getState().settings.cyclingPace,
                          ),
                        ),
                      )
                    : '--';
                return {
                  key: tab.mode,
                  label: duration,
                  icon: tab.icon,
                  accessibilityLabel: `${tab.label}（所要時間 ${duration}）`,
                };
              })}
              value={travelMode}
              onChange={(key) => useAppStore.getState().setTravelMode(key as TravelMode)}
              height={30}
              style={[styles.tabRow, { backgroundColor: palette.surfaceAlt }]}
            />

            {/* 1.5 段目: ルート方針タブ (スライディングピル・3 等分) */}
            <AnimatedSegmentedControl
              segments={POLICY_TABS.map((tab) => ({
                key: tab.policy,
                label: tab.label,
                icon: tab.icon,
                activeColor: tab.policy === 'safe' ? '#10B981' : undefined,
                accessibilityLabel: `${tab.a11y}のルートを探す`,
              }))}
              value={routePolicy}
              onChange={(key) => useAppStore.getState().setRoutePolicy(key as RoutePolicy)}
              height={32}
              style={[styles.policyRow, { backgroundColor: palette.surfaceAlt }]}
            />

            {/* 車は方針の差別化が効かないので補足を出す。 */}
            {travelMode === 'driving' && routePolicy !== 'roads' && (
              <Text style={[styles.policyHint, { color: palette.textMuted }]}>
                車では「標準」と同じ経路になります
              </Text>
            )}

            {/* 経由地: 標準ではコンパクトなチップ / 全開では並べ替えできるリスト */}
            {waypoints.length > 0 && !showFullList && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
                style={styles.chipScroll}
              >
                {waypoints.map((item, index) => (
                  <View
                    key={item.id}
                    style={[styles.waypointChip, { backgroundColor: palette.surfaceAlt }]}
                  >
                    <View style={[styles.waypointChipBadge, { backgroundColor: palette.accent }]}>
                      <Text style={[styles.waypointChipBadgeText, { color: palette.onAccent }]}>
                        {index + 1}
                      </Text>
                    </View>
                    <Text style={[styles.waypointChipText, { color: palette.text }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Pressable
                      onPress={() => removeWaypoint(item.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name} を経由地から外す`}
                    >
                      <Ionicons name="close" size={13} color={palette.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            )}

            {waypoints.length > 0 && showFullList && (
              <View style={styles.waypointList}>
                {waypoints.map((item, index) => (
                  <View
                    key={item.id}
                    style={[styles.waypointRow, { backgroundColor: palette.surfaceAlt }]}
                  >
                    <View style={[styles.waypointChipBadge, { backgroundColor: palette.accent }]}>
                      <Text style={[styles.waypointChipBadgeText, { color: palette.onAccent }]}>
                        {index + 1}
                      </Text>
                    </View>
                    <Text style={[styles.waypointText, { color: palette.text }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Pressable
                      onPress={() => moveWaypoint(item.id, -1)}
                      disabled={index === 0}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name} をひとつ前へ移動`}
                    >
                      <Ionicons
                        name="chevron-up"
                        size={15}
                        color={index === 0 ? palette.textMuted : palette.text}
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => moveWaypoint(item.id, 1)}
                      disabled={index === waypoints.length - 1}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name} をひとつ後ろへ移動`}
                    >
                      <Ionicons
                        name="chevron-down"
                        size={15}
                        color={index === waypoints.length - 1 ? palette.textMuted : palette.text}
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => removeWaypoint(item.id)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name} を経由地から外す`}
                    >
                      <Ionicons name="close-circle" size={16} color={palette.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            {/* 2 段目: ルート候補 (横スクロールのコンパクトカード) */}
            <View style={styles.cardStripWrap}>
              {options.length === 0 ? (
                loading ? (
                  // 計算中は静かな呼吸パルス (ガタつく点滅の代わり)。
                  <LoadingPulse>
                    <Text style={[styles.statusText, { color: palette.textMuted }]}>
                      ルートを計算しています…
                    </Text>
                  </LoadingPulse>
                ) : (
                  <Text style={[styles.statusText, { color: palette.textMuted }]}>
                    ルート候補がありません。
                  </Text>
                )
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.cardStrip}
                  style={styles.cardStripScroll}
                >
                  {options.map((route, index) => {
                    const selected = index === selectedIndex;
                    const eta = etas[index];
                    const detail = `${formatDistanceKm(route.distance)}${
                      eta ? ` • ${formatClock(eta)}着` : ''
                    }`;

                    return (
                      <RouteOptionCard
                        key={`route-option-${index}`}
                        duration={formatRouteDuration(
                          displayDurationFor(route, travelMode, cruiseSpeedKmh),
                        )}
                        detail={detail}
                        selected={selected}
                        onPress={() => useAppStore.getState().selectRoute(index)}
                      />
                    );
                  })}
                </ScrollView>
              )}

              {error ? (
                <Text style={[styles.errorText, { color: palette.danger }]}>{error}</Text>
              ) : null}
              {missingPlan ? (
                <Text style={[styles.errorText, { color: palette.danger }]}>
                  この移動手段のルートは取得できませんでした。
                </Text>
              ) : null}
            </View>

            {/* 2.5 段目: 高低差グラフ (自転車のときだけ出す) */}
            {travelMode === 'cycling' && (
              <RouteElevationProfile route={options[selectedIndex] ?? null} />
            )}

            {/* 全開スナップのときだけ出す操作ヒント。 */}
            {showFullList && (
              <Text style={[styles.hintText, { color: palette.textMuted }]}>
                ナビ開始を長押しでデモ走行 (室内検証用)
              </Text>
            )}
            </View>
          </ScrollView>
        )}

        {/* 最下段: 別ルートで帰る (アイコンサブボタン) + ナビ開始 */}
        <View style={styles.navRow}>
          <Pressable
            style={[styles.returnButton, { borderColor: palette.border }]}
            onPress={returnWithDifferentRoute}
            disabled={options.length === 0}
            accessibilityRole="button"
            accessibilityLabel="別ルートで帰る"
            accessibilityHint="出発地と目的地を入れ替え、行きと違うルート候補を選びます"
          >
            <Ionicons name="swap-horizontal" size={20} color={palette.accent} />
          </Pressable>

          <Pressable
            style={[
              styles.startButton,
              { backgroundColor: palette.accent },
              options.length === 0 && styles.startButtonDisabled,
            ]}
            onPress={startNavigation}
            onLongPress={startDemoNavigation}
            delayLongPress={450}
            disabled={options.length === 0}
            accessibilityRole="button"
            accessibilityLabel="ナビを開始"
            accessibilityHint="長押しでデモ走行を開始します"
          >
            <Ionicons name="navigate" size={18} color={palette.onAccent} />
            <Text style={[styles.startButtonText, { color: palette.onAccent }]}>ナビ開始</Text>
          </Pressable>
        </View>
      </Animated.View>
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
    overflow: 'hidden',
    paddingTop: 6,
  },
  dragZone: {
    // ハンドル + 要約行。ここを上下にドラッグするとスナップが変わる。
    paddingHorizontal: 16,
    paddingTop: 2,
  },
  /** GPX コース読み込み中の情報バナー。 */
  gpxBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  gpxBannerName: {
    fontSize: 12,
    fontWeight: '700',
    maxWidth: '100%',
  },
  gpxBannerStats: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    width: '100%',
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 5,
    borderRadius: 3,
    marginBottom: 6,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    // 右上の現在地ボタン (32px) と重ならないよう右に余白を残す。
    paddingRight: 40,
    paddingBottom: 8,
  },
  summaryDuration: {
    // 数字はネストした durationNumber が担当する (太字 tabular-nums)。
    fontSize: 24,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  durationNumber: {
    fontSize: 26,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  durationUnit: {
    fontSize: 14,
    fontWeight: '700',
  },
  summaryDetail: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  /** 「学習済速度反映」バッジ (所要時間行の下に小さく出す)。 */
  etaLearnedBadge: {
    position: 'absolute',
    left: 0,
    bottom: -18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 17,
    paddingHorizontal: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  etaLearnedText: {
    fontSize: 9.5,
    fontWeight: '700',
  },
  locateButton: {
    position: 'absolute',
    top: 0,
    right: 12,
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow(1),
  },
  scroll: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingHorizontal: 16,
  },
  /** ScrollView の中身 (各段を 10px 間隔で縦に積む)。高さ測定の対象。 */
  scrollInner: {
    gap: 10,
    paddingBottom: 4,
  },
  tabRow: {
    flexDirection: 'row',
    gap: 0,
    borderRadius: radius.pill,
    padding: 3,
  },
  tab: {
    flex: 1,
    height: 30,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  tabText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  tabTextSelected: {
    fontWeight: '800',
  },
  policyRow: {
    flexDirection: 'row',
    gap: 0,
    borderRadius: radius.pill,
    padding: 3,
  },
  policyTab: {
    flex: 1,
    height: 32,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 12,
  },
  policyTabText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  policyTabTextSelected: {
    fontWeight: '800',
  },
  addWaypointPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: radius.pill,
    borderWidth: 1.2,
    paddingHorizontal: 11,
    height: 30,
  },
  pillPressed: {
    opacity: 0.6,
  },
  addWaypointPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  policyHint: {
    fontSize: 10.5,
    textAlign: 'center',
    marginTop: -4,
  },
  chipScroll: {
    flexGrow: 0,
  },
  chipRow: {
    gap: 6,
    paddingRight: 8,
  },
  waypointChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radius.pill,
    paddingLeft: 4,
    paddingRight: 8,
    paddingVertical: 4,
    maxWidth: 180,
  },
  waypointChipBadge: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waypointChipBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  waypointChipText: {
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 120,
  },
  waypointList: {
    gap: 6,
  },
  waypointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.pill,
    paddingLeft: 6,
    paddingRight: 8,
    paddingVertical: 6,
  },
  waypointText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  cardStripWrap: {
    gap: 4,
  },
  cardStripScroll: {
    flexGrow: 0,
  },
  cardStrip: {
    gap: 8,
    paddingRight: 8,
  },
  routeCard: {
    width: 148,
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
    gap: 1,
  },
  routeCardPressed: {
    opacity: 0.8,
  },
  routeCardDuration: {
    fontSize: 19,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  routeCardDetail: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  statusText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 10,
  },
  errorText: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 2,
  },
  hintText: {
    fontSize: 11,
    textAlign: 'center',
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 10,
  },
  returnButton: {
    width: 52,
    height: 46,
    borderRadius: 14,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startButton: {
    flex: 1,
    height: 46,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  startButtonDisabled: {
    opacity: 0.4,
  },
  startButtonText: {
    fontSize: 15.5,
    fontWeight: '800',
  },
});
