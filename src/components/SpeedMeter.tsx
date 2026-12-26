import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import React, { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { getFusionSnapshot, subscribeFusion } from '../services/sensorFusion';
import { useCycleStore } from '../store/useCycleStore';
import { useDebugPreviewStore } from '../store/useDebugPreviewStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { glassBlur, radius, shadowFloating, spacing } from '../theme';
import { formatDistanceKm, formatDuration } from '../utils/format';

/** バッジ (コンパクト時) の幅・高さ。 */
const BADGE_WIDTH = 76;
const BADGE_HEIGHT = 64;

/**
 * 勾配ピルの外観。
 *
 * 上り = オレンジ系 / 下り = ブルー系 / 平坦 = グレー。
 * センサー融合 (気圧 + 加速度) で算出したリアルタイムの坂道勾配を
 * ナビ走行中・自動レコーディング中だけサイコンの下に添えて出す。
 */
const GRADE_PILL_COLORS = {
  climb: { fg: '#F97316', bg: 'rgba(249, 115, 22, 0.14)' },
  descent: { fg: '#3B82F6', bg: 'rgba(59, 130, 246, 0.14)' },
  flat: { fg: '#94A3B8', bg: 'rgba(148, 163, 184, 0.16)' },
} as const;

/**
 * リアルタイム坂道勾配ピル。
 *
 * センサー融合エンジンのスナップショットだけを購読する極小のリーフ
 * コンポーネント (速度計本体は勾配の更新で再描画されない)。
 * センサーが動いていない (ナビ / 記録をしていない) ときは何も出さない。
 */
const GradientPill = memo(function GradientPill(): React.JSX.Element | null {
  const gradePercent = useSyncExternalStore(subscribeFusion, () => getFusionSnapshot().gradePercent);
  const active = useSyncExternalStore(subscribeFusion, () => getFusionSnapshot().active);
  // Web 限定プレビュー (Android ネイティブでは常に false として扱う)。
  const hudPreview = useDebugPreviewStore((state) => state.hudPreview);

  // Web プレビュー: センサーの状態に関係なく +5.4% の上り坂を強制再現する。
  const isForced = Platform.OS === 'web' && hudPreview;
  if (!active && !isForced) return null;

  // 上り / 下り / 平坦の判定は ETA 学習と共通の ±2.5% 基準 (v2.1.4)。
  // 以前の ±0.5% では GPS・気圧の微振動で上り / 下りが頻繁に入れ替わっていた。
  const shownGrade = isForced ? 5.4 : gradePercent;
  const variant =
    shownGrade >= 2.5 ? 'climb' : shownGrade <= -2.5 ? 'descent' : 'flat';
  const colors = GRADE_PILL_COLORS[variant];
  const label = `${shownGrade > 0 ? '+' : ''}${shownGrade.toFixed(1)}%`;

  return (
    <View
      style={[styles.gradientPill, { backgroundColor: colors.bg }]}
      pointerEvents="none"
      accessibilityLabel={`現在の坂道勾配 ${label}`}
    >
      <Ionicons
        name={variant === 'descent' ? 'arrow-down' : 'arrow-up'}
        size={11}
        color={colors.fg}
      />
      <Text style={[styles.gradientPillText, { color: colors.fg }]}>{label}</Text>
    </View>
  );
});

/** 路面状態の表示ラベル (滑らかは非表示なので 2 種類だけ)。 */
const SURFACE_LABELS: Record<'moderate' | 'rough', { label: string; fg: string; bg: string }> = {
  moderate: { label: '路面 やや荒れ', fg: '#D97706', bg: 'rgba(217, 119, 6, 0.14)' },
  rough: { label: '路面 ガタガタ', fg: '#DC2626', bg: 'rgba(220, 38, 38, 0.14)' },
};

/**
 * リアルタイム路面状態ピル (v1.7.1 で追加したライブ表示)。
 *
 * センサー融合エンジンが加速度 Z 軸の振動から算出した
 * 路面の荒れスコアを、ナビ走行中・自動レコーディング中に
 * 勾配ピルの下へ添えて出す (やや荒れ / ガタガタだけ表示)。
 *
 * Web プレビューでは「ガタガタ」を強制再現する。
 */
const SurfacePill = memo(function SurfacePill(): React.JSX.Element | null {
  const roughnessLevel = useSyncExternalStore(subscribeFusion, () => getFusionSnapshot().roughnessLevel);
  const active = useSyncExternalStore(subscribeFusion, () => getFusionSnapshot().active);
  // Web 限定プレビュー (Android ネイティブでは常に false として扱う)。
  const hudPreview = useDebugPreviewStore((state) => state.hudPreview);

  // Web プレビュー: 実測に関係なく「ガタガタ」を強制再現する。
  const isForced = Platform.OS === 'web' && hudPreview;
  if (!active && !isForced) return null;

  const level = isForced ? 'rough' : roughnessLevel;
  if (level === 'smooth') return null;

  const colors = SURFACE_LABELS[level];
  return (
    <View
      style={[styles.gradientPill, { backgroundColor: colors.bg }]}
      pointerEvents="none"
      accessibilityLabel={`路面状態 ${colors.label}`}
    >
      <Ionicons name="warning" size={11} color={colors.fg} />
      <Text style={[styles.gradientPillText, { color: colors.fg }]}>{colors.label}</Text>
    </View>
  );
});

/**
 * パネル (展開時) の幅・高さ。
 *
 * 幅 **248px** はヘッダー (「サイクルコンピュータ」タイトル + 鍵アイコン +
 * 閉じる × ボタン) が余裕をもって 1 行に収まる広さ。
 * 高さは平均速度・最高速度・走行距離・走行時間・現在標高・獲得標高・
 * データリセットボタンの **すべて** が余裕をもって収まる大きさ。
 * 計測値は 2 列 × 3 段のグリッド。オートポーズバッジ表示中も
 * 3 段目 (現在標高 / 獲得標高) の数値まで見切れない高さを確保する
 * (コンテナは overflow: hidden の固定高のため、不足すると下端が切れる)。
 */
const PANEL_WIDTH = 248;
const PANEL_HEIGHT = 372;

/** 開閉アニメーションの長さ (ミリ秒)。 */
const OPEN_DURATION = 320;

/** 開閉アニメーションのイージング。 */
const OPEN_EASING = Easing.out(Easing.cubic);

/** ドラッグ移動で画面外へ追い出さないための最小マージン (px)。 */
const DRAG_EDGE_MARGIN = 8;

/**
 * 自転車用スピードメーター (サイクルコンピュータ)。
 *
 * 地図画面の左端に現在の速度だけを示すコンパクトなバッジを出し、
 * タップすると詳細パネル (現在速度・平均速度・最高速度・走行距離・
 * 走行時間・現在標高/獲得標高・データリセット) が開く。
 *
 * **アニメーション仕様**
 * - 左上位置固定 (`position: 'absolute'`, `top`, `left`) の単一コンテナ
 * - `opacity` と微細な `scale` (0.95 → 1.0) だけを補間するため
 *   **`useNativeDriver: true`** で GPU 駆動の 60fps 動作になる
 * - 背景色 (テーマの `palette.glass` のすりガラス面) とドロップシャドウは
 *   コンテナに直接適用して確実に描画させる
 */
export const SpeedMeter = memo(function SpeedMeter(): React.JSX.Element {
  const palette = useAppTheme();
  const { height: screenHeight, width: screenWidth } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);

  // --- ドラッグ移動＆位置固定 -------------------------------------------
  // 位置は設定ストアへ保存し、次回も同じ場所へ復元する。
  const speedMeterOffset = useSettingsStore((s) => s.settings.speedMeterOffset);
  const speedMeterLocked = useSettingsStore((s) => s.settings.speedMeterLocked);
  const updateSettings = useSettingsStore((s) => s.update);

  /**
   * ドラッグ移動量。
   *
   * **offset (休止位置) + value (掴んでからの移動量)** でサイコンの
   * 位置を表す。ネイティブ駆動 (`useNativeDriver: true`) にしてあるため、
   * ドラッグ中の `setValue` はネイティブのアニメーションモジュール経由で
   * **UI スレッドへ直接適用**され、React の再描画は一切走らない
   * (ドラッグ中の state 更新が原因でカクついていた問題の修正)。
   * 最終座標の計算・クランプ・ストア保存は指を離したときに 1 回だけ行う。
   */
  const [dragDelta] = useState(() => new Animated.ValueXY({ x: 0, y: 0 }));

  /**
   * 未保存時に使う既定位置。
   *
   * `styles.container` の既定位置 (top 30% / left 0) に合わせる。
   * 位置を transform に統一したため、ここでも dp で同じ値を作る。
   */
  const defaultOffset = useMemo(
    () => ({ x: 0, y: Math.round(screenHeight * 0.3) }),
    [screenHeight],
  );

  /** 休止位置 = 保存済みの位置、なければ既定位置。 */
  const restingOffset = speedMeterOffset ?? defaultOffset;

  // --- スマート展開 (画面外はみ出し防止) -------------------------------
  // 画面の下半分に置いたバッジをそのまま展開すると、パネル (高さ 330px)
  // の下部が画面外へはみ出す。展開するときだけ位置を上方向へ補正し、
  // 閉じるときに元のバッジ位置へ戻す。
  const [expandAdjust, setExpandAdjust] = useState<{ x: number; y: number } | null>(
    null,
  );
  /** 描画に効く位置 = 展開補正、保存済み位置の順。 */
  const renderOffset = expandAdjust ?? restingOffset;

  // マウント時に 1 回だけ、ドラッグ量ノードをネイティブ駆動へ切り替える。
  // duration 0 の timing でも `__startAnimationIfNative` 経由でノードが
  // native に移るため、以後の `setValue` は UI スレッドで直接適用される。
  useEffect(() => {
    const animation = Animated.timing(dragDelta, {
      toValue: { x: 0, y: 0 },
      duration: 0,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [dragDelta]);

  // 休止位置が変わったら (保存 / 復元 / 展開補正)、ノードの offset を
  // 挿し替える。setOffset と setValue は同じバッチで順に適用されるため
  // 出力 (offset + value) は途切れず、中間フレームで跳ねない。
  useEffect(() => {
    dragDelta.setOffset({ x: renderOffset.x, y: renderOffset.y });
    dragDelta.setValue({ x: 0, y: 0 });
  }, [dragDelta, renderOffset]);

  // 進行度 (0 = コンパクト, 1 = 詳細)。
  // 描画ごとに新しい Animated.Value を作らず、保持したいので state の初期値にする。
  const [progress] = useState(() => new Animated.Value(0));

  // 補間値は描画のたびに作り直すと Animated の内部に
  // 使い捨てのノードが積み上がるので、変化するときだけ作り直す。

  /** サイコンのカード背景色 (地図の上に浮くすりガラス面)。 */
  const cardBackground = palette.glass;

  // コンテナの不透明度: 0 → 1 (出現 / 消滅を滑らかに)
  const containerOpacity = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 1],
      }),
    [progress],
  );

  // バッジの不透明度: 1 → 0 (前半でフェードアウト)
  const badgeOpacity = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 0.45, 1],
        outputRange: [1, 0, 0],
      }),
    [progress],
  );

  // バッジのスケール: 1 → 0.95 (わずかに縮んで消える)
  const badgeScale = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 0.45, 1],
        outputRange: [1, 0.95, 0.95],
      }),
    [progress],
  );

  // パネルの不透明度: 0 → 1 (後半でフェードイン)
  const panelOpacity = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 0.35, 1],
        outputRange: [0, 0, 1],
      }),
    [progress],
  );

  // パネルのスケール: 0.95 → 1.0 (わずかに小さめから等倍へ)
  const panelScale = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 0.35, 1],
        outputRange: [0.95, 0.95, 1],
      }),
    [progress],
  );

  const currentSpeedKmh = useCycleStore((state) => state.currentSpeedKmh);
  const maxSpeedKmh = useCycleStore((state) => state.maxSpeedKmh);
  const distanceMeters = useCycleStore((state) => state.distanceMeters);
  const elapsedMs = useCycleStore((state) => state.elapsedMs);
  const movingMs = useCycleStore((state) => state.movingMs);
  const autoPaused = useCycleStore((state) => state.autoPaused);
  const altitudeMeters = useCycleStore((state) => state.altitudeMeters);
  const elevationGainMeters = useCycleStore((state) => state.elevationGainMeters);

  // 平均速度は「移動中の時間」を母数にして求める。
  const averageSpeedKmh =
    movingMs > 0 ? (distanceMeters / (movingMs / 1000)) * 3.6 : 0;

  // Web 限定プレビュー: トグル ON 中は 24.8km/h を強制表示する
  // (Android ネイティブでは常に実測値のまま)。
  const hudPreview = useDebugPreviewStore((state) => state.hudPreview);
  const displaySpeedKmh =
    Platform.OS === 'web' && hudPreview ? 24.8 : currentSpeedKmh;

  const speedText = displaySpeedKmh.toFixed(1);

  /**
   * バッジ / パネルヘッダーをドラッグして移動するレスポンダー。
   *
   * - ロック中 (`speedMeterLocked`) は何もしない (誤操作防止)。
   * - `moveThreshold` を超えた移動だけを「ドラッグ」とみなし、
   *   それ未満はタップ (開閉) として Pressable 側へ流す。
   * - 指を離したら画面内に収まるようクランプし、設定ストアへ保存する。
   */
  // ジェスチャーハンドラ (描画外) から読む最新値の箱。
  // 描画中の代入は React のルール上禁止されているため、useEffect で同期する。
  const dragState = useRef({
    locked: false,
    /** 展開中か (クランプ幅がバッジ / パネルで変わる)。 */
    expanded: false,
    /** 掴んだ瞬間のサイコン位置 (移動の基準)。 */
    baseX: 0,
    baseY: 0,
    /** 現在効いている位置 (grant 時に base へコピーする)。 */
    offsetX: 0,
    offsetY: 0,
    screenHeight: 0,
    screenWidth: 0,
  });

  useEffect(() => {
    dragState.current.locked = speedMeterLocked;
    dragState.current.expanded = expanded;
    dragState.current.offsetX = renderOffset?.x ?? 0;
    dragState.current.offsetY = renderOffset?.y ?? 0;
    dragState.current.screenHeight = screenHeight;
    dragState.current.screenWidth = screenWidth;
  }, [speedMeterLocked, expanded, renderOffset, screenHeight, screenWidth]);

  // dragState はジェスチャーのコールバック内 (描画外) でのみ読み書きするため、
  // この lint ルールは誤検知 (BottomSheet と同じパターン)。
  const panResponder = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => !dragState.current.locked,
        onMoveShouldSetPanResponder: (_, gesture) =>
          !dragState.current.locked &&
          Math.abs(gesture.dx) + Math.abs(gesture.dy) > 6,
        onPanResponderGrant: () => {
          // 掴んだ瞬間の位置を移動の基準にする。
          dragState.current.baseX = dragState.current.offsetX;
          dragState.current.baseY = dragState.current.offsetY;
        },
        onPanResponderMove: (_, gesture) => {
          if (dragState.current.locked) return;
          // gesture.dx / dy は掴んだ瞬間からの累積移動量。
          // state を更新せずネイティブ駆動ノードへ直接流し込むので、
          // React の再描画なしで UI スレッド上を 60fps で追従する。
          dragDelta.setValue({ x: gesture.dx, y: gesture.dy });
        },
        onPanResponderRelease: (_, gesture) => {
          if (dragState.current.locked) return;
          // タップ (動いていない) なら位置は保存しない。
          if (gesture.dx === 0 && gesture.dy === 0) {
            return;
          }
          // 最終座標は指を離したこの 1 回だけ計算する。
          // 幅・高さは「いまの見た目」(コンパクト or 展開) に合わせる。
          const w = dragState.current.expanded ? PANEL_WIDTH : BADGE_WIDTH;
          const h = dragState.current.expanded ? PANEL_HEIGHT : BADGE_HEIGHT;
          const clamped = {
            x: Math.max(
              DRAG_EDGE_MARGIN,
              Math.min(
                dragState.current.screenWidth - w - DRAG_EDGE_MARGIN,
                dragState.current.baseX + gesture.dx,
              ),
            ),
            y: Math.max(
              DRAG_EDGE_MARGIN,
              Math.min(
                dragState.current.screenHeight - h - DRAG_EDGE_MARGIN,
                dragState.current.baseY + gesture.dy,
              ),
            ),
          };
          // 先に見た目を確定位置へ揃えてから (出力は途切れない)、
          // ストアへ保存する。保存による再描画で休止位置が挿し替わるときは
          // sync effect が offset+value を入れ替えるだけなので、
          // 見た目は二重にずれたり戻ったりしない。
          dragDelta.setValue({
            x: clamped.x - dragState.current.baseX,
            y: clamped.y - dragState.current.baseY,
          });
          updateSettings({ speedMeterOffset: clamped });
        },
        onPanResponderTerminate: () => {
          // ジェスチャーを横取りされたときは元の位置へ戻す (保存はしない)。
          dragDelta.setValue({ x: 0, y: 0 });
        },
      }),
    // dragDelta は useState の初期化で 1 度だけ作るため安定している。
    [updateSettings, dragDelta],
  );

  /** 軽い触覚フィードバックを返す (端末によっては何も起きない)。 */
  const tapFeedback = (): void => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  /** 開閉のアニメーションを再生する。 */
  const animateTo = (toValue: 0 | 1): void => {
    Animated.timing(progress, {
      toValue,
      duration: OPEN_DURATION,
      easing: OPEN_EASING,
      // opacity / scale のみなので GPU ネイティブドライバで動かせる。
      useNativeDriver: true,
    }).start();
  };

  const open = (): void => {
    // --- スマート展開 -------------------------------------------------
    // 現在位置のままパネル (248×330) を開くと画面下 / 右からはみ出す
    // ときだけ、収まる位置へ上 / 左方向へずらして展開する。
    // (閉じるときに補正を捨てるので、バッジは元の位置へ戻る)
    const base = restingOffset;
    if (base) {
      const adjusted = {
        x: Math.max(
          DRAG_EDGE_MARGIN,
          Math.min(base.x, screenWidth - PANEL_WIDTH - DRAG_EDGE_MARGIN),
        ),
        y: Math.max(
          DRAG_EDGE_MARGIN,
          Math.min(base.y, screenHeight - PANEL_HEIGHT - DRAG_EDGE_MARGIN),
        ),
      };
      const moved = adjusted.x !== base.x || adjusted.y !== base.y;
      setExpandAdjust(moved ? adjusted : null);
    } else {
      setExpandAdjust(null);
    }
    setExpanded(true);
    animateTo(1);
    tapFeedback();
  };

  const close = (): void => {
    setExpanded(false);
    // 展開補正を捨ててバッジを元の位置へ戻す。
    setExpandAdjust(null);
    animateTo(0);
    tapFeedback();
  };

  /** 位置ロックの ON / OFF を切り替える。 */
  const toggleLock = (): void => {
    updateSettings({ speedMeterLocked: !speedMeterLocked });
    tapFeedback();
  };

  const reset = (): void => {
    useCycleStore.getState().reset();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
      () => {},
    );
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      {/* --- 単一コンテナ (位置は dragDelta の offset+value で管理) --- */}
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.container,
          {
            // 位置 (休止位置 + ドラッグ移動量) はネイティブ駆動の
            // Animated.ValueXY が担う。ドラッグ中も state を更新しないので、
            // このスタイルは休止位置が変わったときしか作り直されない。
            transform: [{ translateX: dragDelta.x }, { translateY: dragDelta.y }],
          },
          {
            width: expanded ? PANEL_WIDTH : BADGE_WIDTH,
            height: expanded ? PANEL_HEIGHT : BADGE_HEIGHT,
            borderRadius: expanded ? radius.card : radius.lg,
            backgroundColor: cardBackground,
            borderColor: palette.border,
            opacity: containerOpacity,
          },
        ]}
      >
        {/* --- コンパクト表示 (速度だけ) --- */}
        <Animated.View
          style={[
            styles.badgeLayer,
            {
              opacity: badgeOpacity,
              transform: [{ scale: badgeScale }],
            },
          ]}
          pointerEvents={!expanded ? 'auto' : 'none'}
          accessibilityElementsHidden={expanded}
          importantForAccessibility={expanded ? 'no-hide-descendants' : 'auto'}
        >
          <Pressable
            style={styles.badgePress}
            onPress={open}
            accessibilityRole="button"
            accessibilityLabel={`現在速度 ${speedText} キロメートル毎時。サイクルコンピュータを開く`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.badgeSpeed, { color: palette.accent }]}>{speedText}</Text>
            <Text style={[styles.badgeUnit, { color: palette.textSecondary }]}>km/h</Text>
          </Pressable>
        </Animated.View>

        {/* リアルタイム坂道勾配ピル + 路面状態ピル (ナビ中 / 記録中のみ・コンパクト時)。 */}
        <Animated.View
          style={[
            styles.gradientPillSlot,
            {
              opacity: badgeOpacity,
              transform: [{ scale: badgeScale }],
            },
          ]}
          pointerEvents="none"
        >
          <GradientPill />
          <SurfacePill />
        </Animated.View>

        {/* --- 詳細パネル --- */}
        <Animated.View
          style={[
            styles.panelLayer,
            {
              opacity: panelOpacity,
              transform: [{ scale: panelScale }],
            },
          ]}
          pointerEvents={expanded ? 'box-none' : 'none'}
          accessibilityElementsHidden={!expanded}
          importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
        >
          <View style={styles.panelContent}>
            <View style={styles.panelHeader}>
              <View style={styles.panelTitleRow}>
                <Ionicons name="bicycle" size={16} color={palette.accent} />
                <Text style={[styles.panelTitle, { color: palette.text }]}>サイクルコンピュータ</Text>
              </View>
              <View style={styles.panelActions}>
                {/* 位置ロック: ON ならドラッグ移動を無効化して誤操作を防ぐ。 */}
                <Pressable
                  style={({ pressed }) => [styles.panelClose, pressed && styles.pressed]}
                  onPress={toggleLock}
                  accessibilityRole="button"
                  accessibilityState={{ selected: speedMeterLocked }}
                  accessibilityLabel={
                    speedMeterLocked
                      ? '位置ロックを解除する'
                      : 'サイクルコンピュータの位置を固定する'
                  }
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons
                    name={speedMeterLocked ? 'lock-closed' : 'lock-open'}
                    size={16}
                    color={speedMeterLocked ? palette.accent : palette.textMuted}
                  />
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.panelClose, pressed && styles.pressed]}
                  onPress={close}
                  accessibilityRole="button"
                  accessibilityLabel="サイクルコンピュータを閉じる"
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={18} color={palette.textMuted} />
                </Pressable>
              </View>
            </View>

            {/* ここをタップしてもコンパクト表示へ戻る。 */}
            <Pressable
              style={({ pressed }) => [styles.panelSpeedRow, pressed && styles.pressed]}
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="コンパクト表示へ戻す"
            >
              <Text style={[styles.panelSpeed, { color: palette.accent }]}>{speedText}</Text>
              <Text style={[styles.panelUnit, { color: palette.textSecondary }]}>km/h</Text>
            </Pressable>

            {/* オートポーズ (停車中) のときだけ出るバッジ (コンパクト高)。 */}
            {autoPaused ? (
              <View style={styles.autoPauseBadge}>
                <Ionicons name="pause" size={11} color={palette.accent} />
                <Text style={[styles.autoPauseText, { color: palette.accent }]}>
                  一時停止中 · AUTO PAUSE
                </Text>
              </View>
            ) : null}

            {/*
              計測値は 2 列 × 3 段のグリッド。
              縦 1 列だと下端が画面から見切れるため、
              セルは「ラベル (上) + 数値 (下)」の 2 段で高さを圧縮する。
              小さな画面ではスクロールできる (念のための保険)。
            */}
            <ScrollView
              style={styles.panelScroll}
              contentContainerStyle={styles.panelScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.statsGrid}>
                <StatCell label="平均速度" value={averageSpeedKmh.toFixed(1)} unit="km/h" />
                <StatCell label="最高速度" value={maxSpeedKmh.toFixed(1)} unit="km/h" />
                <StatCell label="走行距離" value={formatDistanceKm(distanceMeters)} />
                {/* 走行時間は「正味の走行時間」(オートポーズ分を除く)。
                    平均速度の母数。サブ表記で総経過時間も確認できる。 */}
                <StatCell
                  label="走行時間"
                  value={formatDuration(movingMs / 1000)}
                  sub={`総 ${formatDuration(elapsedMs / 1000)}`}
                />
                <StatCell
                  label="現在標高"
                  value={altitudeMeters != null ? `${Math.round(altitudeMeters)} m` : '--'}
                />
                <StatCell label="獲得標高" value={`${Math.round(elevationGainMeters)} m`} />
              </View>
            </ScrollView>

            <Pressable
              style={({ pressed }) => [
                styles.resetButton,
                { borderColor: palette.border },
                pressed && styles.pressed,
              ]}
              onPress={reset}
              accessibilityRole="button"
              accessibilityLabel="計測データをリセットする"
            >
              <Ionicons name="refresh" size={14} color={palette.danger} />
              <Text style={[styles.resetText, { color: palette.danger }]}>データリセット</Text>
            </Pressable>
          </View>
        </Animated.View>
      </Animated.View>
    </View>
  );
});

/** 詳細パネルの統計 1 セル (ラベル上段 + 数値下段の 2 列グリッド用)。 */
function StatCell({
  label,
  value,
  unit,
  sub,
}: {
  label: string;
  value: string;
  /** 数値の右に小さく添える単位 (km/h など)。 */
  unit?: string;
  /** 数値の下に小さく添えるサブ表記 (総経過時間など)。 */
  sub?: string;
}): React.JSX.Element {
  const palette = useAppTheme();
  return (
    <View style={[styles.statCell, { backgroundColor: palette.surfaceAlt }]}>
      <Text style={[styles.statLabel, { color: palette.textSecondary }]} numberOfLines={1}>
        {label}
      </Text>
      <View style={styles.statValueRow}>
        <Text style={[styles.statValue, { color: palette.text }]} numberOfLines={1}>
          {value}
        </Text>
        {unit ? (
          <Text style={[styles.statUnit, { color: palette.textMuted }]}>{unit}</Text>
        ) : null}
      </View>
      {sub ? (
        <Text style={[styles.statSub, { color: palette.textMuted }]} numberOfLines={1}>
          {sub}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 14,
    top: 0,
    bottom: 0,
    right: 0,
  },
  /**
   * 単一コンテナ: 左上位置固定。
   * 背景色とドロップシャドウはここで直接指定して確実に描画させる。
   */
  container: {
    position: 'absolute',
    // 位置 (top / left) は transform (dragDelta の offset+value) で管理する。
    // ここは原点 (0, 0) に固定し、既定位置は defaultOffset が担当する。
    top: 0,
    left: 0,
    overflow: 'hidden',
    borderWidth: 1,
    ...glassBlur,
    ...shadowFloating,
  },
  /** バッジレイヤー: 左上に固定配置。 */
  badgeLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: BADGE_WIDTH,
    height: BADGE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgePress: {
    width: BADGE_WIDTH,
    height: BADGE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeSpeed: {
    fontSize: 24,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  badgeUnit: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 1,
  },
  /** 勾配ピルの置き場所 (バッジのすぐ下)。中身は GradientPill が決める。 */
  gradientPillSlot: {
    position: 'absolute',
    top: BADGE_HEIGHT + 6,
    left: 0,
    width: BADGE_WIDTH,
    alignItems: 'center',
  },
  gradientPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  gradientPillText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  /** パネルレイヤー: 左上に固定配置。 */
  panelLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    justifyContent: 'flex-start',
    alignItems: 'stretch',
  },
  panelContent: {
    width: PANEL_WIDTH,
    paddingHorizontal: spacing.lg,
    // 下端は最後の要素 (データリセット) まで確実に見えるよう 14px 確保。
    paddingTop: 12,
    paddingBottom: 14,
    gap: 8,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  panelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  panelTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  panelClose: {
    padding: 2,
  },
  panelActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  panelSpeedRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    // ヘッダー / バッジとの縦余白はギリギリ詰めすぎない程度に。
    marginVertical: 2,
  },
  panelSpeed: {
    fontSize: 38,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  panelUnit: {
    fontSize: 12,
    fontWeight: '600',
  },
  statsBox: {
    gap: 2,
  },
  /** オートポーズ (停車中) バッジ。 */
  autoPauseBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginVertical: 2,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(10, 132, 255, 0.35)',
    backgroundColor: 'rgba(10, 132, 255, 0.10)',
  },
  autoPauseText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  /** 計測値グリッドの縦スクロール領域 (小さな画面での保険)。 */
  panelScroll: {
    flexGrow: 0,
  },
  panelScrollContent: {
    gap: spacing.sm,
  },
  /** 2 列 × 3 段の計測値グリッド。 */
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  statCell: {
    flexGrow: 1,
    flexBasis: '46%',
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 1,
  },
  statLabel: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '600',
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3,
  },
  statValue: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statUnit: {
    fontSize: 10,
    fontWeight: '600',
  },
  statSub: {
    fontSize: 10,
    lineHeight: 13,
  },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.xs,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  resetText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.7,
  },
});
