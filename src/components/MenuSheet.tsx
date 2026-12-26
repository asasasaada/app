import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AnimatedPressable } from './AnimatedPrimitives';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { useAppTheme } from '../hooks/useAppTheme';
import { loadOfflinePacks } from '../services/offlineMap';
import { buildReverseCourse } from '../services/reverseCourse';
import { useAppStore } from '../store/useAppStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useRideStore } from '../store/useRideStore';
import { useToastStore } from '../store/useToastStore';
import { absoluteFill, glassBlur, radius, shadow, spacing } from '../theme';
import type { SubScreenMode } from '../types';

interface MenuItem {
  key: SubScreenMode;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  description: string;
}

/** シート上部のハンドル領域の高さ (BottomSheet とそろえる)。 */
const HANDLE_HEIGHT = 24;

/** シートの高さの上下限 (画面比)。 */
const MIN_SHEET_RATIO = 0.45;
const MAX_SHEET_RATIO = 0.85;

/** メニュー画面のボトムシート。 */
export const MenuSheet = memo(function MenuSheet(): React.JSX.Element {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const closeMenu = useAppStore((state) => state.closeMenu);
  const openSubScreen = useAppStore((state) => state.openSubScreen);
  const places = usePlacesStore((state) => state.places);
  const history = usePlacesStore((state) => state.history);
  const rideCount = useRideStore((state) => state.rides.length);
  const [offlineCount, setOfflineCount] = useState<number | null>(null);
  /** 常時マウントして visible だけ切り替える (閉じアニメーションのため)。 */
  const visible = useAppStore((state) => state.mode === 'menu');

  // 各部の高さ。5 項目が収まる分だけシートを高くする。
  const [headerHeight, setHeaderHeight] = useState(0);
  const [listHeight, setListHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  // app.json の expo.version を控えめに表示する。
  // expo-constants はネイティブビルドの時点で値を焼き込むため、
  // CNG 前の古いビルドで実行すると前バージョン (例: 1.3.0) が返る。
  // そこで既知の現在バージョンをフォールバックにし、実機でも
  // 常に 2.1.5 を表示する (app.json / package.json と同一の値)。
  const version = Constants.expoConfig?.version ?? '2.1.5';

  // 保存済みのオフラインマップの件数 (メニューを開いたときに数える)。
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const packs = await loadOfflinePacks();
        if (cancelled) return;
        setOfflineCount(packs.length);
      } catch {
        // 読み込めないときは件数を伏せる。
        if (!cancelled) setOfflineCount(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const favoritesCount = places.filter((place) => place.category === 'favorite').length;

  const items: MenuItem[] = [
    {
      key: 'course_planner',
      icon: 'map',
      label: 'コースプランナー',
      description: 'カスタムコース作成・おまかせ周回ルート',
    },
    {
      key: 'favorites',
      icon: 'star',
      label: 'お気に入り',
      description: favoritesCount > 0 ? `${favoritesCount}件登録済み` : 'まだ登録がありません',
    },
    {
      key: 'history',
      icon: 'time',
      label: '履歴',
      description: history.length > 0 ? `${history.length}件の履歴` : 'まだ履歴がありません',
    },
    {
      key: 'offline',
      icon: 'cloud-offline',
      label: 'オフラインマップ',
      description:
        offlineCount != null && offlineCount > 0
          ? `${offlineCount}件保存済み`
          : '現在地周辺約5kmを保存',
    },
    {
      key: 'rides',
      icon: 'bicycle',
      label: '走行記録（ライドログ）',
      description:
        rideCount > 0 ? `${rideCount}件の走行記録` : '保存された走行記録',
    },
    {
      key: 'settings',
      icon: 'settings',
      label: '設定',
      description: '配色・移動手段・デモ速度など',
    },
  ];

  const handlePress = (item: MenuItem) => {
    openSubScreen(item.key);
  };

  /**
   * 「通った道で帰る (軌跡逆再生)」を実行する。
   *
   * 直近の有効な走行軌跡 (記録中なら現在のトラック、
   * 無ければ直近の保存済み走行ログ) を逆順に並べ替えて、
   * ターンバイターン案内 (残り距離・到着予想・曲がり角案内) を
   * 即座に開始する。軌跡が無いときはトーストで案内する。
   */
  const handleReverseCourse = async () => {
    closeMenu();
    const course = await buildReverseCourse();
    if (!course) {
      useToastStore.getState().show('直近の走行記録がありません。1 回走行すると使えるようになります');
      return;
    }
    useAppStore.getState().startReverseCourseNavigation(course);
    useToastStore.getState().show('通ってきた道を逆から辿ります。出発地点までご案内します');
  };

  // リストの 5 項目とヘッダー・フッターがちょうど収まる高さをシートに与える。
  // 高さが足りないと最後の項目が下へ押し出されてスクロールが必要になり、
  // 余分に高くすると下に余白が出るため、内容に合わせて高さを決める。
  const desiredHeight =
    HANDLE_HEIGHT + headerHeight + listHeight + footerHeight + insets.bottom;
  const sheetHeight = Math.min(
    screenHeight * MAX_SHEET_RATIO,
    Math.max(screenHeight * MIN_SHEET_RATIO, desiredHeight),
  );

  // --- 開閉アニメーション (常時マウントの Animated.View オーバーレイ) ---
  //
  // 以前は BottomSheet (閉じたら中身をアンマウント) を使っていたため、
  // 展開の冒頭で「中身の初回マウント + すりガラス (glassBlur) の初回描画」
  // がアニメーションと重なり、カクつきが見えていた。
  // メニューの中身は軽量 (5 項目) なので、**常時マウント**して
  // translateY / opacity のネイティブ駆動 (GPU) アニメーションだけに
  // することで、初回も含めて常にヌルヌル動く。
  // 開: 220ms の減速カーブで下から滑り上がる。閉: 200ms で滑り落ちる。
  const [sheet] = useState(() => ({ progress: new Animated.Value(0) }));

  // ドラッグ開始時の progress。ネイティブ駆動中の値は JS から読めないため
  // リスナーで毎フレーム受け取る (イベントハンドラ内でのみ参照)。
  const dragStart = useRef(0);

  useEffect(() => {
    const id = sheet.progress.addListener(({ value }) => {
      dragStart.current = value;
    });
    return () => sheet.progress.removeListener(id);
  }, [sheet]);

  useEffect(() => {
    if (visible) {
      Animated.timing(sheet.progress, {
        toValue: 1,
        duration: 220,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(sheet.progress, {
        toValue: 0,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start();
    }
    // 開閉のたびに再生するだけなので依存は visible のみ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const panResponder = useMemo(
    () =>
      // dragStart はジェスチャーのコールバック内 (描画外) でのみ参照するため安全。
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          sheet.progress.stopAnimation();
        },
        onPanResponderMove: (_, gesture) => {
          const next = Math.max(0, Math.min(1, dragStart.current - gesture.dy / sheetHeight));
          sheet.progress.setValue(next);
        },
        onPanResponderRelease: (_, gesture) => {
          const current = Math.max(
            0,
            Math.min(1, dragStart.current - gesture.dy / sheetHeight),
          );
          if (current < 0.62 || gesture.vy > 0.7) {
            closeMenu();
          } else {
            Animated.spring(sheet.progress, {
              toValue: 1,
              useNativeDriver: true,
              damping: 20,
              stiffness: 190,
            }).start();
          }
        },
      }),
    [sheet, sheetHeight, closeMenu],
  );

  const translateY = sheet.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [sheetHeight, 0],
  });
  // 背景の明るいオーバーレイ (開閉に合わせてフェード)。
  const backdropOpacity = sheet.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });
  // シート本体の淡いフェード (opacity も native driver)。
  const sheetOpacity = sheet.progress.interpolate({
    inputRange: [0, 0.55, 1],
    outputRange: [0, 0.9, 1],
  });

  return (
    // 常時マウント。開いているときだけタッチを受け、閉じている間は
    // 地図の操作を完全に素通しさせる。
    <View style={absoluteFill} pointerEvents={visible ? 'auto' : 'none'}>
      {/*
        明るい背景オーバーレイ (rgba(0,0,0,0.08))。
        検索シートと同じく地図が暗く沈まない軽やかな見た目に統一。
      */}
      <Animated.View
        style={[
          styles.backdrop,
          { opacity: backdropOpacity, backgroundColor: 'rgba(0, 0, 0, 0.08)' },
        ]}
        pointerEvents="none"
      />
      {/* 背面タップで閉じる。 */}
      <Pressable style={absoluteFill} onPress={closeMenu} accessibilityLabel="メニューを閉じる" />

      <Animated.View
        style={[
          styles.sheet,
          glassBlur,
          {
            // height は plain 値 (ネイティブ駆動ノードは transform / opacity のみ)。
            height: sheetHeight,
            paddingBottom: insets.bottom,
            backgroundColor: palette.sheet,
            opacity: sheetOpacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <LiquidGlassOverlay />
        {/* ハンドル領域 (下ドラッグで閉じる)。 */}
        <View style={styles.handleArea} {...panResponder.panHandlers}>
          <View style={[styles.handle, { backgroundColor: '#CBD5E1' }]} />
        </View>
      <View
        style={styles.header}
        onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
      >
        <Text style={[styles.title, { color: palette.text }]}>メニュー</Text>
        <Pressable
          onPress={closeMenu}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityLabel="メニューを閉じる"
        >
          <Ionicons name="close" size={24} color={palette.textSecondary} />
        </Pressable>
      </View>

      <ScrollView
        style={styles.list}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={(_width, height) => setListHeight(height)}
      >
        <View style={[styles.listInner, { borderTopColor: palette.border }]}>
          {/* 「通った道で帰る (軌跡逆再生)」: 直近の走行軌跡を逆順に辿る
              ワンタップ帰還ナビ。サブ画面を開かずに即ナビを始める。 */}
          <AnimatedPressable
            style={({ pressed }) => [
              styles.item,
              styles.reverseCourseItem,
              { backgroundColor: palette.accentSoft, borderColor: palette.divider },
              pressed && { backgroundColor: palette.chip },
            ]}
            onPress={() => {
              void handleReverseCourse();
            }}
            accessibilityRole="button"
            accessibilityLabel="通った道で帰る。直近の走行軌跡を逆順に辿るナビを開始する"
          >
            <View style={[styles.itemIcon, { backgroundColor: palette.accent }]}>
              <Ionicons name="return-up-back" size={20} color={palette.onAccent} />
            </View>
            <View style={styles.itemBody}>
              <Text style={[styles.itemLabel, { color: palette.text }]}>
                通った道で帰る（軌跡逆再生）
              </Text>
              <Text style={[styles.itemDescription, { color: palette.textMuted }]}>
                直近の走行軌跡を逆順にたどって出発地点へ戻る
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
          </AnimatedPressable>

          {items.map((item, index) => (
            <AnimatedPressable
              key={item.key}
              style={({ pressed }) => [
                styles.item,
                index < items.length - 1 && styles.itemDivider,
                { borderColor: palette.divider },
                pressed && { backgroundColor: palette.chip },
              ]}
              onPress={() => handlePress(item)}
              accessibilityRole="button"
              accessibilityLabel={`${item.label}を開く`}
            >
              <View style={[styles.itemIcon, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name={item.icon} size={20} color={palette.accent} />
              </View>

              <View style={styles.itemBody}>
                <Text style={[styles.itemLabel, { color: palette.text }]}>{item.label}</Text>
                <Text style={[styles.itemDescription, { color: palette.textMuted }]}>
                  {item.description}
                </Text>
              </View>

              <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
            </AnimatedPressable>
          ))}
        </View>
      </ScrollView>

      {/* リストの下・余白の部分にバージョン番号を控えめに表示する。 */}
      <View
        style={styles.footer}
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
      >
        {version ? (
          <Text style={[styles.version, { color: palette.textMuted }]}>Version {version}</Text>
        ) : null}
      </View>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  list: {
    flex: 1,
  },
  listInner: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
  },
  /** 「通った道で帰る」バナー (通常項目の上に置く強調スタイル)。 */
  reverseCourseItem: {
    borderRadius: 12,
    marginTop: spacing.sm,
    marginHorizontal: spacing.md,
  },
  itemDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  itemIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: {
    flex: 1,
    gap: 2,
  },
  itemLabel: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  itemDescription: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  footer: {
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  version: {
    fontSize: 11,
    textAlign: 'center',
  },
  backdrop: {
    ...absoluteFill,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden',
    ...shadow(3),
  },
  handleArea: {
    height: HANDLE_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
});
