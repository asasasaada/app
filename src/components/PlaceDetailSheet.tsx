import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React, { memo, useCallback, useMemo, useState } from "react";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import { useNow } from '../hooks/useNow';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useToastStore } from '../store/useToastStore';
import type { TravelMode } from '../types';
import {
  cyclingCruiseSpeedKmh,
  displayDurationFor,
} from '../utils/cyclingDuration';
import { formatDistanceKm, formatDuration } from '../utils/format';
import { haversine } from '../utils/geo';
import { evaluateOpeningHours, openingHoursFromOpenNow, openingHoursLine } from '../utils/openingHours';
import { categoryInfoForValue } from '../utils/placeCategories';
import { FadeUpIn, LoadingPulse } from './AnimatedPrimitives';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { glassBlur, radius, shadow, shadowFloating, spacing } from '../theme';

/** ドラッグハンドルの色 (ライト / ダーク共通のシンプルグレー)。 */
const HANDLE_COLOR = '#CBD5E1';

/** 移動手段のピル。並び順は地図の配色と合わせる。 */
const TRAVEL_PILLS: {
  mode: TravelMode;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
}[] = [
  { mode: 'driving', icon: 'car', label: '車' },
  { mode: 'cycling', icon: 'bicycle', label: '自転車' },
  { mode: 'walking', icon: 'walk', label: '徒歩' },
];

/**
 * 目的地詳細画面の下部シート。
 *
 * 1 段目 : 施設名・カテゴリ・距離とお気に入り / 閉じるボタン
 * 2 段目 : 移動手段ごとの所要時間 (タップで選択)
 * 3 段目 : 「経路」「ナビ開始」の 2 つのボタン
 * 4 段目 : 住所・営業時間・電話番号・経由地追加の詳細行
 */
export const PlaceDetailSheet = memo(function PlaceDetailSheet(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const themeName = useThemeName();
  // 移動手段ピル (iOS 風セグメント) の選択ピルの背景。
  const selectedPillBackground = themeName === 'dark' ? '#475569' : '#FFFFFF';

  const place = useAppStore((state) => state.placeDetail);
  const closePlaceDetail = useAppStore((state) => state.closePlaceDetail);
  const travelMode = useAppStore((state) => state.travelMode);
  // 自転車モードのリアル所要時間モデルに渡す巡航速度 (設定の巡航ペース)。
  const cyclingPace = useSettingsStore((state) => state.settings.cyclingPace);
  const setTravelMode = useAppStore((state) => state.setTravelMode);
  const routePlans = useAppStore((state) => state.routePlans);
  const routeLoading = useAppStore((state) => state.routeLoading);
  const waypoints = useAppStore((state) => state.waypoints);
  // 経由地ピック中 (「経由地を追加」から検索して開いたとき) は
  // 目的地に設定せず経由地として追加する。
  const waypointPickMode = useAppStore((state) => state.waypointPickMode);
  const addWaypoint = useAppStore((state) => state.addWaypoint);

  const position = useLocationStore((state) => state.position);
  const places = usePlacesStore((state) => state.places);
  const toggleFavorite = usePlacesStore((state) => state.toggleFavorite);

  /** 営業時間の詳細を開いているか。 */
  const [showHoursDetail, setShowHoursDetail] = useState(false);

  // 営業時間は時間とともに変わるので、現在時刻を定期取得する。
  const now = useNow();

  const isFavorite = useMemo(
    () => places.some((item) => item.category === 'favorite' && item.id === place?.id),
    [places, place?.id],
  );

  /**
   * 営業状態。
   *
   * Foursquare の `hours.open_now` が取れているときはそちらを使う
   * (OSM の `opening_hours` タグより信頼できる)。
   * 無ければ OSM のタグから現在時刻で判定する。
   */
  const hours = useMemo(() => {
    const fromFoursquare = openingHoursFromOpenNow(place?.openNow);
    if (fromFoursquare) return fromFoursquare;
    return evaluateOpeningHours(place?.openingHours, now ?? null);
  }, [place?.openNow, place?.openingHours, now]);

  const distance = useMemo(() => {
    if (!place || !position) return null;
    return haversine(position, { latitude: place.latitude, longitude: place.longitude });
  }, [place, position]);

  const categoryLabel = place?.categoryLabel ?? categoryInfoForValue(place?.kind)?.label;

  /** 経由地として登録済みか。 */
  const isWaypoint = useMemo(
    () => waypoints.some((item) => item.id === place?.id),
    [waypoints, place?.id],
  );

  /** 住所をクリップボードへコピーして通知する。 */
  const copyAddress = useCallback(async () => {
    if (!place) return;
    const address = place.address || place.name;

    try {
      await Clipboard.setStringAsync(address);
      useToastStore.getState().show('住所をコピーしました');
    } catch {
      useToastStore.getState().show('住所をコピーできませんでした');
    }
  }, [place]);

  /** 電話番号へ発信する。 */
  const callPhone = useCallback(() => {
    if (!place?.phone) return;
    const number = place.phone.replace(/[^\d+]/g, '');
    void Linking.openURL(`tel:${number}`).catch(() => {
      useToastStore.getState().show('電話アプリを開けませんでした');
    });
  }, [place]);

  /** ルート選択画面へ進む。 */
  const openRouteSelect = useCallback(() => {
    if (!place) return;
    const store = useAppStore.getState();
    // 経由地ピック中 (経路確認シートの「経由地を追加」から来たとき) は
    // 目的地に設定せず、経由地へ追加してルート選択画面へ戻る。
    // ルートは waypoints の変化を見た useRoutePlanner が自動で取り直す。
    if (store.waypointPickMode) {
      if (store.waypoints.some((item) => item.id === place.id)) {
        useToastStore.getState().show('すでに経由地に登録しています');
        return;
      }
      store.addWaypoint(place);
      store.setWaypointPickMode(false);
      // 検索結果 (ピン + ミニカード) はここで確実に片付ける (v2.1.3)。
      store.clearSpotResults();
      store.setMode('route_select');
      useToastStore.getState().show(`${place.name} を経由地に追加しました`);
      return;
    }
    // 経路を選んだ時点で検索結果 (ピン + ミニカード) は用済み。
    // ルート選択画面に残らないよう確実に消す (v2.1.3)。
    store.clearSpotResults();
    store.setDestination(place);
    // 目的地の履歴へ自動保存する (同じ場所は先頭へ移動)。
    usePlacesStore.getState().pushHistory(place);
    // ルート選択画面を開くときは移動手段を既定 (自転車) に戻してから計算させる。
    // (詳細画面で触ったタブの状態を持ち越して「車で開いてしまう」のを防ぐ)
    store.setTravelMode(useSettingsStore.getState().settings.defaultTravelMode);
    store.setMode('route_select');
  }, [place]);

  /** 選んだ移動手段でそのままナビを開始する。 */
  const startNavigation = useCallback(() => {
    if (!place) return;
    const store = useAppStore.getState();
    if (!store.routePlans[travelMode]) return;

    // ナビ開始でも検索結果 (ピン + ミニカード) を確実に消す (v2.1.3)。
    store.clearSpotResults();
    store.setDestination(place);
    // 目的地の履歴へ自動保存する (同じ場所は先頭へ移動)。
    usePlacesStore.getState().pushHistory(place);
    store.setCameraFollowing(true);
    store.setMode('navigating');
  }, [place, travelMode]);

  if (!place) {
    return <View />;
  }

  const canNavigate = routePlans[travelMode] != null;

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
        <LiquidGlassOverlay />
        {/* ハンドルバー */}
        <View style={[styles.handle, { backgroundColor: HANDLE_COLOR }]} />

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {/* 1 段目: 施設名・カテゴリ・距離 */}
          <View style={styles.headerRow}>
            <View style={styles.headerBody}>
              <Text style={[styles.title, { color: palette.text }]} numberOfLines={2}>
                {place.name}
              </Text>
              <Text style={[styles.subtitle, { color: palette.textSecondary }]} numberOfLines={1}>
                {[categoryLabel, distance != null ? formatDistanceKm(distance) : null]
                  .filter(Boolean)
                  .join(' • ')}
              </Text>
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.circleButton,
                { backgroundColor: palette.surfaceAlt },
                pressed && styles.pressed,
              ]}
              onPress={() => {
                if (place) toggleFavorite(place);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: isFavorite }}
              accessibilityLabel={
                isFavorite ? 'お気に入りから外す' : 'お気に入りに登録する'
              }
            >
              <Ionicons
                name={isFavorite ? 'star' : 'star-outline'}
                size={20}
                color={isFavorite ? palette.accent : palette.textSecondary}
              />
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.circleButton,
                { backgroundColor: palette.surfaceAlt },
                pressed && styles.pressed,
              ]}
              onPress={closePlaceDetail}
              accessibilityRole="button"
              accessibilityLabel="閉じる"
            >
              <Ionicons name="close" size={20} color={palette.textSecondary} />
            </Pressable>
          </View>

          {/* 2 段目: 移動手段ごとの所要時間 (経由地ピック中は出さない) */}
          <View style={[styles.pillRow, { backgroundColor: palette.surfaceAlt }]}>
            {!waypointPickMode && TRAVEL_PILLS.map((pill) => {
              const selected = pill.mode === travelMode;
              const plan = routePlans[pill.mode];
              // 自転車モードはリアル計算モデル (坂・曲がり角・信号待ち) の所要時間。
              const duration =
                plan != null
                  ? formatDuration(
                      displayDurationFor(plan.primary, pill.mode, cyclingCruiseSpeedKmh(cyclingPace)),
                    )
                  : null;

              return (
                <Pressable
                  key={pill.mode}
                  style={[
                    styles.pill,
                    selected
                      ? { backgroundColor: selectedPillBackground, ...shadow(1) }
                      : { backgroundColor: 'transparent' },
                  ]}
                  onPress={() => setTravelMode(pill.mode)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${pill.label}（所要時間 ${duration}）`}
                >
                  <Ionicons
                    name={pill.icon}
                    size={16}
                    color={selected ? palette.accent : palette.textMuted}
                  />
                  {duration != null ? (
                    <Text
                      style={[
                        styles.pillText,
                        { color: selected ? palette.text : palette.textSecondary },
                      ]}
                    >
                      {duration}
                    </Text>
                  ) : routeLoading ? (
                    // 計算中は「…」が静かに呼吸する (点滅ではなく滑らかなパルス)。
                    <LoadingPulse>
                      <Text
                        style={[
                          styles.pillText,
                          { color: palette.textMuted },
                        ]}
                      >
                        …
                      </Text>
                    </LoadingPulse>
                  ) : (
                    // 取得に失敗した手段は「--」のまま (計算中ではない)。
                    <Text
                      style={[
                        styles.pillText,
                        { color: palette.textMuted },
                      ]}
                    >
                      --
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>

          {/* 3 段目: 経路・ナビ開始 */}
          <View style={styles.actionRow}>
            <Pressable
              style={({ pressed }) => [
                styles.primaryButton,
                { backgroundColor: palette.accent },
                pressed && styles.pressed,
              ]}
              onPress={openRouteSelect}
              accessibilityRole="button"
              accessibilityLabel={waypointPickMode ? '経由地に追加する' : 'ルートを選ぶ'}
            >
              <Ionicons
                name={waypointPickMode ? 'git-commit-outline' : 'map-outline'}
                size={18}
                color={palette.onAccent}
              />
              <Text style={[styles.primaryButtonText, { color: palette.onAccent }]}>
                {waypointPickMode ? '経由地にする' : '経路'}
              </Text>
            </Pressable>

            {!waypointPickMode && (
              <Pressable
                style={({ pressed }) => [
                  styles.secondaryButton,
                  { borderColor: palette.accent },
                  pressed && styles.pressed,
                ]}
                onPress={startNavigation}
                disabled={!canNavigate}
                accessibilityRole="button"
                accessibilityLabel="ナビを開始"
              >
                <Ionicons name="navigate" size={18} color={palette.accent} />
                <Text
                  style={[
                    styles.secondaryButtonText,
                    { color: palette.accent },
                    !canNavigate && styles.disabledText,
                  ]}
                >
                  ナビ開始
                </Text>
              </Pressable>
            )}
          </View>

          {/* 4 段目: 詳細情報 */}
          <View style={[styles.detailList, { borderTopColor: palette.divider }]}>
            {/* 住所 */}
            <View style={styles.detailRow}>
              <Ionicons name="location-outline" size={18} color={palette.textMuted} />
              <Text style={[styles.detailText, { color: palette.textSecondary }]} numberOfLines={2}>
                {place.address || '住所情報なし'}
              </Text>
              <Pressable
                style={({ pressed }) => [styles.copyButton, pressed && styles.pressed]}
                onPress={() => void copyAddress()}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="住所をコピー"
              >
                <Ionicons name="copy-outline" size={18} color={palette.accent} />
              </Pressable>
            </View>

            {/* 営業時間 */}
            <Pressable
              style={styles.detailRow}
              onPress={() => setShowHoursDetail((value) => !value)}
              accessibilityRole="button"
              accessibilityLabel="営業時間を表示"
            >
              <Ionicons name="time-outline" size={18} color={palette.textMuted} />
              <View style={styles.detailBody}>
                <Text
                  style={[
                    styles.detailText,
                    {
                      color:
                        hours.status === 'open'
                          ? palette.success
                          : hours.status === 'closing_soon'
                            ? palette.danger
                            : palette.textSecondary,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {openingHoursLine(hours)}
                </Text>
                {/*
                  営業時間の詳細。
                  Foursquare の `hours.display` (日本語) を優先し、
                  無ければ OSM の `opening_hours` タグをそのまま出す。
                */}
                {showHoursDetail && (place.hoursDisplay || place.openingHours) ? (
                  <Text style={[styles.detailSubText, { color: palette.textMuted }]}>
                    {place.hoursDisplay ?? place.openingHours}
                  </Text>
                ) : null}
              </View>
              <Ionicons
                name={showHoursDetail ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={palette.textMuted}
              />
            </Pressable>

            {/* 電話番号 */}
            {place.phone ? (
              <View style={styles.detailRow}>
                <Ionicons name="call-outline" size={18} color={palette.textMuted} />
                <Text style={[styles.detailText, { color: palette.textSecondary }]} numberOfLines={1}>
                  {place.phone}
                </Text>
                <Pressable
                  style={({ pressed }) => [styles.callButton, pressed && styles.pressed]}
                  onPress={callPhone}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`${place.phone} に発信する`}
                >
                  <Text style={[styles.callButtonText, { color: palette.accent }]}>発信</Text>
                </Pressable>
              </View>
            ) : null}

            {/* 経由地 */}
            <Pressable
              style={({ pressed }) => [styles.detailRow, pressed && styles.pressed]}
              onPress={() => {
                if (!place) return;
                addWaypoint(place);
                useToastStore
                  .getState()
                  .show(isWaypoint ? 'すでに経由地に登録しています' : '経由地に追加しました');
              }}
              accessibilityRole="button"
              accessibilityLabel="経由地に追加"
            >
              <Ionicons name="add-circle-outline" size={18} color={palette.accent} />
              <Text style={[styles.waypointText, { color: palette.accent }]}>
                {isWaypoint ? '経由地に登録済み' : '+ 経由地に追加'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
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
    borderRadius: radius.sheet,
    paddingTop: 8,
    ...shadowFloating,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 10,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  headerBody: {
    flex: 1,
    gap: 4,
    paddingRight: 4,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    lineHeight: 27,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  circleButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.65,
  },
  pillRow: {
    flexDirection: 'row',
    gap: 0,
    marginTop: spacing.lg,
    borderRadius: radius.pill,
    padding: 3,
  },
  pill: {
    flex: 1,
    height: 38,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pillText: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: spacing.md,
  },
  primaryButton: {
    flex: 1,
    height: 50,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryButton: {
    flex: 1,
    height: 50,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: '800',
  },
  disabledText: {
    opacity: 0.45,
  },
  detailList: {
    marginTop: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    gap: 6,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 6,
  },
  detailBody: {
    flex: 1,
    gap: 2,
  },
  detailText: {
    flex: 1,
    fontSize: 14,
  },
  detailSubText: {
    fontSize: 12,
  },
  copyButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  callButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  waypointText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
