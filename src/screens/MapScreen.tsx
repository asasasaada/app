import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import React, { memo, useEffect } from 'react';
import { ActivityIndicator, BackHandler, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAutoReroute } from '../hooks/useAutoReroute';
import { useCycleComputer } from '../hooks/useCycleComputer';
import { useDemoDriver } from '../hooks/useDemoDriver';
import { useKeepScreenAwake } from '../hooks/useKeepScreenAwake';
import { useNavProgress } from '../hooks/useNavProgress';
import { useNavVoice } from '../hooks/useNavVoice';
import { usePlaceSearch } from '../hooks/usePlaceSearch';
import { useRoutePlanner } from '../hooks/useRoutePlanner';
import { useRideStore } from '../store/useRideStore';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import { ClimbWarningPill } from '../components/ClimbWarningPill';
import { CompassButton } from '../components/CompassButton';
import { CoursePlannerPanel } from '../components/CoursePlannerPanel';
import { LocationButton } from '../components/LocationButton';
import { MapCanvas } from '../components/MapCanvas';
import { MapBackButton } from '../components/MapBackButton';
import { MenuSheet } from '../components/MenuSheet';
import { NavBanner } from '../components/NavBanner';
import { NavFloatingButtons } from '../components/NavFloatingButtons';
import { NavStatusCard } from '../components/NavStatusCard';
import { OriginPickerSheet } from '../components/OriginPickerSheet';
import { ArrivedSheet } from '../components/ArrivedSheet';
import { WaypointArrivalOverlay } from '../components/WaypointArrivalSheet';
import { useWaypointArrival } from '../hooks/useWaypointArrival';
import { PlaceDetailSheet } from '../components/PlaceDetailSheet';
import { RecordingBadge } from '../components/RecordingBadge';
import { RideTracksButton } from '../components/RideTracksButton';
import { RoutePlanSheet } from '../components/RoutePlanSheet';
import { RouteTopBar } from '../components/RouteTopBar';
import { SearchBar } from '../components/SearchBar';
import { SearchSheet } from '../components/SearchSheet';
import { SettingsButton } from '../components/SettingsButton';
import { WindIndicator } from '../components/WindIndicator';
import { RainIndicator } from '../components/RainIndicator';
import { WebDebugPanel } from '../components/WebDebugPanel';
import { SidewalksButton } from '../components/SidewalksButton';
import { SpeedMeter } from '../components/SpeedMeter';
import { ToastHost } from '../components/ToastHost';
import { VoiceSearchModal } from '../components/VoiceSearchModal';
import { FavoritesScreen } from './FavoritesScreen';
import { HistoryScreen } from './HistoryScreen';
import { OfflineMapScreen } from './OfflineMapScreen';
import { RideLogScreen } from './RideLogScreen';
import { SettingsScreen } from './SettingsScreen';
import { useIsPipWindow } from '../hooks/usePictureInPicture';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import type { LocationPhase, PositionSource } from '../store/useLocationStore';
import { useVoiceStore } from '../store/useVoiceStore';
import { radius, shadow, spacing, absoluteFill } from '../theme';

/** 取得段階ごとの表示用ラベル。 */
const PHASE_LABEL: Record<LocationPhase, string> = {
  idle: '待機中',
  requesting: '権限を確認中',
  acquiring: '現在地を取得中',
  live: '監視中',
  denied: '権限なし',
  error: 'エラー',
};

/** 位置情報の取得経路の表示用ラベル。 */
const SOURCE_LABEL: Record<PositionSource, string> = {
  none: '未取得',
  lastKnown: 'キャッシュ',
  current: '実測 (1回取得)',
  watch: '実測 (監視)',
  demo: 'デモ走行 (疑似位置)',
  fallback: 'Web フォールバック',
};

/** 経過時間を「3秒前」のような形にする。 */
function formatAge(ms: number | null): string {
  if (ms == null) return '-';
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}秒前`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}分前`;
  return `${Math.round(minutes / 60)}時間前`;
}

/**
 * 位置情報の状態をいつでも確認できるデバッグ表示。
 *
 * 権限リクエストの状態・取得段階・取得元・精度・エラーをまとめて見せる。
 */
const LocationDebugPanel = memo(function LocationDebugPanel(): React.JSX.Element {
  const palette = useAppTheme();
  const phase = useLocationStore((state) => state.phase);
  const detail = useLocationStore((state) => state.detail);
  const error = useLocationStore((state) => state.error);
  const positionSource = useLocationStore((state) => state.positionSource);
  const accuracy = useLocationStore((state) => state.accuracy);
  const lastKnownAgeMs = useLocationStore((state) => state.lastKnownAgeMs);
  const watching = useLocationStore((state) => state.watching);

  return (
    <View style={[styles.debugPanel, { backgroundColor: palette.surface }]} pointerEvents="none">
      <View style={styles.debugHeaderRow}>
        <Ionicons
          name={error ? 'alert-circle' : 'navigate-circle-outline'}
          size={15}
          color={error ? palette.danger : palette.accent}
        />
        <Text style={[styles.debugTitle, { color: palette.text }]}>
          位置情報: {PHASE_LABEL[phase]}
        </Text>
      </View>

      {detail ? <Text style={[styles.debugText, { color: palette.textSecondary }]}>{detail}</Text> : null}

      <Text style={[styles.debugText, { color: palette.textSecondary }]}>
        取得元: {SOURCE_LABEL[positionSource]} / 精度:{' '}
        {accuracy != null ? `±${Math.round(accuracy)}m` : '-'} / 監視:{' '}
        {watching ? 'あり' : 'なし'}
      </Text>

      {positionSource === 'lastKnown' && lastKnownAgeMs != null ? (
        <Text style={[styles.debugText, { color: palette.textSecondary }]}>
          キャッシュの経過: {formatAge(lastKnownAgeMs)}
        </Text>
      ) : null}

      {error ? (
        <Text style={[styles.debugError, { color: palette.danger }]}>エラー: {error}</Text>
      ) : null}
    </View>
  );
});

/** 位置情報がまだ取れていない / 拒否されているときの案内オーバーレイ。 */
const LocationNotice = memo(function LocationNotice(): React.JSX.Element | null {
  const palette = useAppTheme();
  const permission = useLocationStore((state) => state.permission);
  const position = useLocationStore((state) => state.position);
  const phase = useLocationStore((state) => state.phase);
  const error = useLocationStore((state) => state.error);

  if (permission === 'denied') {
    return (
      <View style={[styles.noticeCard, { backgroundColor: palette.surface }]}>
        <Ionicons name="location-outline" size={26} color={palette.accent} />
        <Text style={[styles.noticeTitle, { color: palette.text }]}>
          位置情報が許可されていません
        </Text>
        <Text style={[styles.noticeBody, { color: palette.textSecondary }]}>
          ナビゲーションには現在地の取得が必要です。設定アプリから位置情報アクセスを許可してください。
        </Text>
        <Pressable
          style={[styles.noticeButton, { backgroundColor: palette.accent }]}
          onPress={() => {
            void Linking.openSettings();
          }}
          accessibilityRole="button"
        >
          <Text style={[styles.noticeButtonText, { color: palette.onAccent }]}>設定を開く</Text>
        </Pressable>
        <LocationDebugPanel />
      </View>
    );
  }

  if (!position) {
    return (
      <View style={styles.loadingOverlay} pointerEvents="none">
        <ActivityIndicator size="large" color={palette.accent} />
        <Text style={[styles.loadingText, { color: palette.textSecondary }]}>
          現在地を取得しています…
        </Text>
        <Text style={[styles.loadingPhase, { color: palette.textMuted }]}>
          {PHASE_LABEL[phase]}
        </Text>
      </View>
    );
  }

  // 位置は取れたが、監視が安定していない / エラーがある 場合は詳細を出す。
  if (error || phase !== 'live') {
    return (
      <View style={styles.debugWrapper} pointerEvents="none">
        <LocationDebugPanel />
      </View>
    );
  }

  return null;
});

/**
 * 副作用だけを実行する「runner」コンポーネント群。
 *
 * かつて MapScreen 本体が各 hook を直接呼んでいたため、hook の中で
 * 購読している高頻度のストア値 (コンパス 10fps、位置 1fps など) が
 * 更新されるたびに **MapScreen 全体 (地図と全オーバーレイ)** が
 * 再レンダリングされていた。各 hook を何も描画しないリーフに
 * 閉じ込めることで、再レンダリングは runner 自身だけにとどまり、
 * MapScreen は mode やテーマが変わったときだけ再レンダリングされる。
 *
 * `memo` 付き (親の再レンダリングでも再評価されない)。
 */
const SideEffectRunners = memo(function SideEffectRunners(): null {
  usePlaceSearch();
  useRoutePlanner();
  useNavProgress();
  useAutoReroute();
  // 経由地への到着を検知して「経由地に到着しました」シートを出す (v2.1.2)。
  useWaypointArrival();
  useDemoDriver();
  // 走行中の音声案内と、画面スリープ防止。
  useNavVoice();
  useKeepScreenAwake();
  // 自転車モードのあいだは速度と走行統計を計測する。
  // サイコンの計測は常に有効にする。移動手段が車/徒歩でも
  // 速度・距離が生きて動くように (位置は共通のロケーションストアから)。
  useCycleComputer(true);

  return null;
});

/**
 * 1画面構成の本体。地図の上に状態(mode)に応じたオーバーレイを重ねる。
 *
 * - home        : 検索バー + 現在地ボタン
 * - searching   : 検索ボトムシート
 * - route_select: ダークな上部バー + ルート候補シート
 * - navigating  : ダークな上部バナー + 下部ステータスカード
 * - menu        : メニューシート
 * - favorites / history / offline / rides / settings : メニューから開く各画面
 */
export function MapScreen(): React.JSX.Element {
  const mode = useAppStore((state) => state.mode);
  // 「地図上で場所を選ぶ」モード (出発地指定) 中は経路確認シートを
  // 隠して、確定カードと地図を広く使えるようにする。
  const originMapPickMode = useAppStore((state) => state.originMapPickMode);
  // 経由地到着シートが開いているか (開いている間は記録中バッジを隠す、v2.1.4)。
  const waypointArrival = useAppStore((state) => state.waypointArrival);
  const themeName = useThemeName();
  const palette = useAppTheme();
  // PiP (小窓) 中かどうか。画面の高さが小さいときだけ true になる。
  const isPipWindow = useIsPipWindow();

  // Android の戻るボタンでオーバーレイを閉じる。
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // 音声検索のモーダルが出ているときは、先にそれを閉じる。
      if (useVoiceStore.getState().active) {
        useVoiceStore.getState().cancel();
        return true;
      }

      const store = useAppStore.getState();

      switch (store.mode) {
        case 'searching':
          store.closeSearch();
          return true;
        case 'place_detail':
          // 目的地詳細画面から検索画面へ戻る。
          store.closePlaceDetail();
          return true;
        case 'arrived':
          // 到着画面を閉じてホームへ戻る。
          store.resetDestination();
          return true;
        case 'menu':
          store.closeMenu();
          return true;
        case 'favorites':
        case 'history':
        case 'offline':
        case 'rides':
        case 'settings': {
          // 走行記録の「詳細」表示中は、モーダル全体を閉じずに
          // 一覧へ戻る (詳細を閉じる) のが正しい戻り先。
          if (store.mode === 'rides') {
            const rideState = useRideStore.getState();
            if (rideState.selectedRide != null) {
              rideState.setSelectedRide(null);
              return true;
            }
          }
          // サブ画面は直前の画面 (メニューか検索シート) へ戻る。
          store.closeSubScreen();
          return true;
        }
        case 'route_select':
          // 目的地のピンとルート線を残さないよう、まとめて破棄する。
          store.resetDestination();
          return true;
        case 'navigating':
          store.exitNavigation();
          return true;
        default:
          return false;
      }
    });

    return () => subscription.remove();
  }, []);

  // 画面の色は OS の設定に追従するので、ステータスバーもそれに合わせて切り替える。
  const statusBarStyle = themeName === 'dark' ? 'light' : 'dark';

  return (
    <View style={[styles.container, { backgroundColor: palette.mapBackdrop }]}>
      {/*
        副作用 (検索・経路探索・案内進捗・デモ走行・音声・サイコン) は
        何も描画しない runner に閉じ込める。これらの hook が購読する
        高頻度のストア値 (コンパス 10fps、位置 1fps) が更新されても
        再レンダリングするのは runner だけで、この画面本体と
        地図・オーバーレイは再レンダリングされない。
      */}
      <SideEffectRunners />
      {/*
        すべてのオーバーレイは <MapCanvas> の内側に置く。
        <LocationButton> が useMapControls() を使うため、Provider (MapCanvas) の
        外側だと "useMapControls must be used inside <MapCanvas>" で落ちる。
      */}
      <MapCanvas>
        {mode === 'home' && (
          <>
            <SettingsButton />
            <RideTracksButton />
            <SidewalksButton />
            <LocationButton />
            <SearchBar />
            {/*
              メディアコントローラー (v2.1.4): ナビ中以外のホーム画面でも
              右列に 🎵 ボタンを出し、タップでミニプレイヤーの展開・
              再生 / 一時停止・曲送りができる。
              (Web などメディアキー非対応環境では自動で何も出ない)
            */}
            {!isPipWindow && <NavFloatingButtons mediaOnly />}
          </>
        )}

        {/* コンパス (Apple Maps 風): 地図の回転に針が連動し、
            タップで真北・水平へリセット。ホーム / ルート確認 / ナビ中に表示。 */}
        {(mode === 'home' || mode === 'route_select' || mode === 'navigating') && (
          !isPipWindow && <CompassButton />
        )}

        {/* コースプランナー (v2.0.0): 地図タップでコースを作る操作パネル。 */}
        {mode === 'course_planner' && <CoursePlannerPanel />}

        {/*
          検索シート開いている間はホーム用ボタン (設定・経路記録など) を
          **完全に非表示**にする。歯車がクイックカテゴリや検索結果と
          重なって押しにくくなるのを防ぐ。
          シート自体は常時マウントし visible だけ切り替える —
          閉じるときのスライドアウトアニメーションを再生するため。
        */}
        <SearchSheet />

        {mode === 'route_select' && (
          <>
            <RouteTopBar />
            {!originMapPickMode && <RoutePlanSheet />}
            {/* 向かい風・追い風インジケーター (上部バーの下の右側)。 */}
            <WindIndicator />
            {/* 雨予報バッジ (風のインジケーターの下に重ならないよう同じ高さ帯で右端)。 */}
            <RainIndicator />
          </>
        )}

        {/* 出発地選択ピッカー (出発地ピル / メニューから開く)。 */}
        <OriginPickerSheet />

        {/*
          Web 限定デバッグシミュレーター (🧪 テストチップ)。
          Platform.OS === 'web' のときだけ左下にチップを出し、
          Android ネイティブでは null (何も表示されない)。
          シート類の下に描画されるため、メニュー等が開いたときは隠れる。
        */}
        <WebDebugPanel />

        {mode === 'place_detail' && (
          <>
            <MapBackButton
              onPress={() => {
                useAppStore.getState().closePlaceDetail();
              }}
            />
            <PlaceDetailSheet />
          </>
        )}

        {mode === 'arrived' && <ArrivedSheet />}

        {/* メニューシートは常時マウント (閉じアニメーションのため visible で切替)。 */}
        <MenuSheet />

        {mode === 'navigating' && (
          <>
            {/*
              PiP (小窓) 中は「地図 ＋ 上部の次の曲がり角と距離」だけを残す。
              下部のステータスカードや各種ボタンは隠す。
            */}
            <NavBanner compact={isPipWindow} />
            {/* この先の急な上り坂 (自転車ナビのみ。前方 150〜300m に 6% 以上の坂) */}
            {!isPipWindow && <ClimbWarningPill />}
            {/* 雨予報バッジ (60 分以内に目的地・現在地へ雨の予報があるときだけ)。 */}
            {!isPipWindow && <RainIndicator />}
            {/* 風速ピルは NavBanner 直下のサブ行 (デモチップの右) に置いたので、
                ナビ中にここへ絶対配置する必要はない。 */}
            {!isPipWindow && (
              // 小窓 (PiP) のときは「地図 + 上部のコンパクトピル」だけを残す。
              // ボタン群・ステータスカード・下部バーはすべて隠す。
              <>
                <NavFloatingButtons />
                <NavStatusCard />
                {/* 経由地に到着したときの専用シート / 休憩中バナー (v2.1.2)。 */}
                <WaypointArrivalOverlay />
              </>
            )}
          </>
        )}

        {mode === 'home' && <LocationNotice />}

        {/*
          走行記録中のバッジ。地図の隅に小さく出し、
          タップすると詳細と手動停止ができる。
          (検索シートやメニューで地図が隠れるモード、
           および PiP 小窓では出さない)
          経由地到着シートが開いている間は**隠す** (v2.1.4):
          シートが画面下から出るため「● 記録中」バッジが
          「経由地に到着しました」のタイトルに重なってしまう。
          記録そのものは継続し、シートを閉じたらまた出る。
        */}
        {!isPipWindow &&
          waypointArrival == null &&
          (mode === 'home' || mode === 'navigating') && (
            <RecordingBadge bottomOffset={mode === 'navigating' ? 176 : 84} />
          )}

        {/*
          サイコン (速度計) は地図が見えているあいだ常に出す。
          ルート未設定のホーム画面でも表示し、移動手段 (車/自転車/徒歩)
          が変わっても消えない。
          (経路確認シート中はシートが下から出るため非表示。
           検索シートやメニューで地図が隠れるモード、
           および PiP 小窓でも出さない)
        */}
        {!isPipWindow && (mode === 'home' || mode === 'navigating') && <SpeedMeter />}
      </MapCanvas>

      {/*
        メニューから開く各画面は、地図の上に全面のオーバーレイとして描く。
        地図の操作は使わないので <MapCanvas> の外側に置いている。
      */}
      {mode === 'favorites' && <FavoritesScreen />}
      {mode === 'history' && <HistoryScreen />}
      {mode === 'offline' && <OfflineMapScreen />}
      {mode === 'rides' && <RideLogScreen />}
      {mode === 'settings' && <SettingsScreen />}

      {/* 音声検索のモーダル。どの画面よりも上に描く。 */}
      <VoiceSearchModal />

      {/* トーストはどの画面のよりも上に描く。 */}
      <ToastHost />

      <StatusBar style={statusBarStyle} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingOverlay: {
    ...absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
  },
  loadingPhase: {
    fontSize: 12,
  },
  debugWrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: 56,
  },
  debugPanel: {
    gap: 3,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    ...shadow(2),
  },
  debugHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  debugTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  debugText: {
    fontSize: 12,
    lineHeight: 17,
  },
  debugError: {
    fontSize: 12,
    lineHeight: 17,
  },
  noticeCard: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '38%',
    alignItems: 'center',
    gap: 10,
    padding: spacing.xl,
    borderRadius: radius.lg,
    ...shadow(3),
  },
  noticeTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  noticeBody: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  noticeButton: {
    marginTop: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: radius.md,
  },
  noticeButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
