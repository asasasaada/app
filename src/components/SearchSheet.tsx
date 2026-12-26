import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { selectDestination } from '../hooks/useRoutePlanner';
import { reverseGeocode } from '../services/addresses';
import { searchSpotsAlongRoute } from '../services/geocoding';
import { searchHybridLocalSpots } from '../services/localSearchEngine';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { radius, spacing } from '../theme';
import type { Coordinate, SearchResult } from '../types';
import { coordinateAtRatio, haversine } from '../utils/geo';
import { savedPlaceToSearchResult } from '../utils/places';
import { routeOptionsOf } from '../utils/routes';
import {
  QUICK_CATEGORIES,
  SpotCategoryIcon,
  type QuickCategory,
} from '../utils/spotCategories';
import { BottomSheet } from './BottomSheet';
import { MicButton } from './MicButton';
import { useMapControls } from './MapCanvas';
import { SpotMiniCards } from './SpotMiniCards';

/**
 * 検索シート (**シンプル再構築版**)。
 *
 * UI は次の 3 要素だけ:
 *
 * 1. 検索バー (+ 音声検索)
 * 2. クイックカテゴリの横スクロールチップ (1 行)
 * 3. 検索結果 = **地図の番号ピン + 下部の横スクロールミニカード (1 種類のみ)**
 *
 * 古い「近い順 / 営業中」フィルター行や、縦リストとの二重表示は廃止した。
 * 検索結果はテキスト検索・カテゴリ検索とも同じ単一チャネル
 * (`spotResults`) に入るため、表示 UI はミニカード 1 種類で完結する。
 *
 * 検索のトリガーは「デバウンス後のテキスト入力 (usePlaceSearch)」か
 * 「このシートのクイックカテゴリタップ」のどちらか 1 系統のみ。
 * 同時に走る検索は `searchGeneration` (世代番号) で勝者を 1 つに絞り、
 * 負けた側の結果は破棄する。
 */
export const SearchSheet = memo(function SearchSheet(): React.JSX.Element {
  const palette = useAppTheme();
  const query = useAppStore((state) => state.query);
  const setQuery = useAppStore((state) => state.setQuery);
  const loading = useAppStore((state) => state.searchLoading);
  const error = useAppStore((state) => state.searchError);
  const closeSearch = useAppStore((state) => state.closeSearch);
  const openSubScreen = useAppStore((state) => state.openSubScreen);
  /** 常時マウントして visible だけ切り替える (閉じアニメーションのため)。 */
  const visible = useAppStore((state) => state.mode === 'searching');

  // --- 検索結果 (単一チャネル) ---
  const spotResults = useAppStore((state) => state.spotResults);
  const searchSpotMode = useAppStore((state) => state.searchSpotMode);
  const waypointPickMode = useAppStore((state) => state.waypointPickMode);
  /** 選択中のクイックカテゴリ (ジャンル語)。null で未選択。 */
  const [activeGenre, setActiveGenre] = useState<string | null>(null);
  /**
   * 表示に効く選択カテゴリ。テキスト検索へ戻ったときは
   * 選択を解除したものとして扱う (setState を伴う effect を避ける)。
   */
  const displayGenre = searchSpotMode ? activeGenre : null;
  /**
   * ルート沿い検索モード。
   * 経由地ピック (「＋ 経由地」) から開いたときは既定で ON。
   * (シートはモード遷移のたびに作り直されるため mount 時値でよい)
   */
  const [alongRoute] = useState(waypointPickMode);
  /** 前回のスポット検索を打ち切るための AbortController。 */
  const spotAbortRef = useRef<AbortController | null>(null);
  /**
   * 直近の検索基準点 (現在地 / 地図中心) と、地図がそこから離れたか。
   * 「🔄 このエリアで再検索」チップの表示条件 (store で持つ — effect から
   * 更新しても React の連鎖レンダーにならない)。
   */
  const searchBaseCenter = useAppStore((state) => state.areaSearchBase);
  const mapMovedAway = useAppStore((state) => state.areaSearchMoved);

  const places = usePlacesStore((state) => state.places);

  const homePlace = useMemo(
    () => places.find((place) => place.category === 'home') ?? null,
    [places],
  );
  const workPlace = useMemo(
    () => places.find((place) => place.category === 'work') ?? null,
    [places],
  );
  const favoriteIds = useMemo(
    () =>
      new Set(places.filter((place) => place.category === 'favorite').map((place) => place.id)),
    [places],
  );

  const { getMapCenter } = useMapControls();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 「自宅 / 職場」の登録方法の選択待ち (未登録チップを押した直後)。 */
  const [registerPending, setRegisterPending] = useState<'home' | 'work' | null>(null);

  // シートを開いたら入力欄へフォーカスする。
  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 250);
    return () => clearTimeout(timer);
  }, []);

  /**
   * 「自宅」「職場」を**検索結果 (1 件目)** で登録する。
   *
   * 地図の中心で登録すると「見ていた場所が自宅になる」事故になるため、
   * 検索結果が無いときは登録せず案内だけ出す。
   */
  const registerFromSearchResult = useCallback((kind: 'home' | 'work') => {
    const label = kind === 'home' ? '自宅' : '職場';
    const topResult = useAppStore.getState().spotResults[0];

    if (!topResult) {
      setNotice('検索結果がありません。住所やスポット名で検索してからもう一度お試しください。');
      return;
    }

    if (kind === 'home') {
      usePlacesStore.getState().setHomePlace(topResult);
    } else {
      usePlacesStore.getState().setWorkPlace(topResult);
    }
    setRegisterPending(null);
    setNotice(`「${label}」に「${topResult.name}」を登録しました。`);
  }, []);

  /**
   * 「自宅」「職場」を**現在の GPS 位置 (現在地)** で登録する。
   *
   * ストアに実測位置が無いときだけ `expo-location` で 1 回取得する。
   * 地図の中心 (カメラ位置) は使わない — 「今見ている場所」ではなく
   * 「自分がいる場所」を登録するのが目的。
   */
  const registerFromCurrentLocation = useCallback(async (kind: 'home' | 'work') => {
    const label = kind === 'home' ? '自宅' : '職場';

    let coordinate = useLocationStore.getState().position;
    if (!coordinate) {
      // 実測がまだ届いていない (権限待ち・屋内など) ときは 1 回だけ取得を試みる。
      try {
        const response = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        coordinate = { latitude: response.coords.latitude, longitude: response.coords.longitude };
      } catch {
        setNotice('現在地を取得できませんでした。位置情報の許可を確認してください。');
        return;
      }
    }

    const address = await reverseGeocode(coordinate).catch(() => '');
    const place: SearchResult = {
      id: `current:${coordinate.latitude.toFixed(6)},${coordinate.longitude.toFixed(6)}`,
      name: '現在地',
      address,
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
    };

    if (kind === 'home') {
      usePlacesStore.getState().setHomePlace(place);
    } else {
      usePlacesStore.getState().setWorkPlace(place);
    }
    setRegisterPending(null);
    setNotice(`「${label}」に現在地を登録しました。`);
  }, []);

  const handleShortcut = (kind: 'home' | 'work' | 'favorites') => {
    if (kind === 'favorites') {
      if (favoriteIds.size === 0) {
        setNotice('お気に入りはまだありません。場所の詳細画面から登録できます。');
        return;
      }
      setNotice(null);
      openSubScreen('favorites');
      return;
    }

    const saved = kind === 'home' ? homePlace : workPlace;
    if (saved) {
      // 登録済みなら 1 タップでルート選択画面へ進む。
      selectDestination(savedPlaceToSearchResult(saved));
      return;
    }

    // 未登録なら「現在地で登録 / 検索して登録」の選択を出す。
    // (地図の中心を黙って登録しない)
    setNotice(null);
    setRegisterPending(kind);
  };

  /**
   * クイックカテゴリのタップ処理 (**もう 1 つの検索トリガー**)。
   *
   * - 通常時: 現在地 (なければ地図の中心) の周辺でカテゴリ一括検索して
   *   地図ピン + ミニカードに出す。
   * - 経由地ピック中 & ルート沿いモード: 選択中ルートの線から
   *   1km 以内のスポットだけを抽出する (寄り道スポット追加)。
   * - もう一度同じチップを押したら解除する。
   *
   * 検索開始時に `searchGeneration` を進め、完了時に自分の世代が
   * まだ最新かを確認してから結果を適用する。テキスト入力と
   * ほぼ同時にタップされても、適用される結果は 1 つだけ。
   */
  const handleQuickCategory = useCallback(
    async (quickCategory: QuickCategory, forceCenter?: Coordinate) => {
      const store = useAppStore.getState();

      // 同じチップをもう一度押したら結果を閉じる。
      if (displayGenre === quickCategory.genreQuery && store.searchSpotMode) {
        spotAbortRef.current?.abort();
        setActiveGenre(null);
        store.clearSpotResults();
        store.setSearchLoading(false);
        setNotice(null);
        return;
      }

      setActiveGenre(quickCategory.genreQuery);
      setNotice(null);
      spotAbortRef.current?.abort();
      const controller = new AbortController();
      spotAbortRef.current = controller;
      // 新しい世代を発行 (古い検索の結果は破棄対象になる)。
      const generation = store.nextSearchGeneration();
      store.setSearchLoading(true);

      try {
        // --- ルート沿い検索 (経由地ピック中) ---
        if (alongRoute && store.waypointPickMode) {
          const options = routeOptionsOf(store.routePlans[store.travelMode]);
          const selectedIndex = store.selectedRouteIndexes[store.travelMode] ?? 0;
          const selected = options[selectedIndex] ?? options[0];
          const routeCoords = selected?.geometry.coordinates ?? [];

          if (routeCoords.length >= 2) {
            // ルートの重心まわりで広めに取得してから、
            // ルート線から 1km 以内だけを残す (サービス側で絞り込む)。
            const midpoint = coordinateAtRatio(routeCoords, 0.5);
            if (midpoint) {
              const spots = await searchSpotsAlongRoute(
                quickCategory.genreQuery,
                routeCoords,
                midpoint,
                controller.signal,
              );

              if (useAppStore.getState().searchGeneration !== generation) return;
              if (spots.length === 0) {
                setNotice(
                  `${quickCategory.label}はルート沿い 1km 以内に見つかりませんでした`,
                );
                return;
              }
              useAppStore.getState().setSpotResults(spots);
              return;
            }
          }
          // ルートがまだ無い (フェッチ中) ときは現在地周辺へフォールバック。
        }

        // --- 通常の周辺検索 (ハイブリッド超ローカル: Yahoo! + Overpass + Photon) ---
        // 「このエリアで再検索」のときは **地図中心** を優先する。
        let center =
          forceCenter ?? useLocationStore.getState().position;
        if (!center) center = await getMapCenter();
        if (useAppStore.getState().searchGeneration !== generation) return;
        if (!center) {
          setNotice('現在地を取得できないため検索できませんでした。');
          return;
        }
        useAppStore.getState().setAreaSearchBase(center);

        const spots = await searchHybridLocalSpots(
          quickCategory.genreQuery,
          center,
          controller.signal,
        );
        if (useAppStore.getState().searchGeneration !== generation) return;

        if (spots.length === 0) {
          setNotice(`${quickCategory.label}は周辺に見つかりませんでした`);
          return;
        }
        useAppStore.getState().setSpotResults(spots);
      } catch {
        if (!controller.signal.aborted) {
          setNotice('スポット検索に失敗しました。もう一度お試しください。');
        }
      } finally {
        // 自分の世代がまだ最新のときだけローディングを解除する
        // (新しい検索が始まっていたらそちらに任せる)。
        if (useAppStore.getState().searchGeneration === generation) {
          useAppStore.getState().setSearchLoading(false);
        }
      }
    },
    [displayGenre, alongRoute, getMapCenter],
  );

  /** 検索結果が出ているか (ミニカードを出す条件)。 */
  const hasResults = spotResults.length > 0;

  // 経由地ピック検索を「ルート沿いのコンビニ」などのワンタップで開いたときは
  // 指定カテゴリを自動実行する (store の pendingRouteGenre を 1 度だけ消費)。
  useEffect(() => {
    if (!visible || !waypointPickMode) return;
    const genre = useAppStore.getState().pendingRouteGenre;
    if (genre == null) return;
    useAppStore.getState().clearPendingRouteGenre();
    const quickCategory = QUICK_CATEGORIES.find(
      (item) => item.genreQuery === genre,
    );
    if (quickCategory == null) return;
    // setState を含む検索開始は effect の同時呼び出しを避けて次 tick へ。
    const timer = setTimeout(() => {
      void handleQuickCategory(quickCategory);
    }, 0);
    return () => clearTimeout(timer);
  }, [visible, waypointPickMode, handleQuickCategory]);

  // 「🔄 このエリアで再検索」チップ: 地図が検索基準点から離れたら出す。
  // (開いている間 2 秒ごとに地図中心を比較する軽いポーリング。
  //  更新先は zustand の store — effect からの React setState を避ける)
  useEffect(() => {
    if (!visible || !hasResults || searchBaseCenter == null) return;
    let cancelled = false;
    const check = (): void => {
      void (async () => {
        const mapCenter = await getMapCenter();
        if (cancelled || mapCenter == null) return;
        useAppStore
          .getState()
          .setAreaSearchMoved(haversine(searchBaseCenter, mapCenter) > 500);
      })();
    };
    const timer = setInterval(check, 2000);
    const kickoff = setTimeout(check, 50);
    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(kickoff);
    };
  }, [visible, hasResults, searchBaseCenter, getMapCenter]);

  /**
   * 「🔄 このエリアで再検索」: **今見ている地図の中心** 周辺で
   * 直近の検索 (カテゴリ / フリーワード) をやり直す。
   */
  const handleResearchHere = useCallback(() => {
    const store = useAppStore.getState();
    void (async () => {
      const mapCenter = await getMapCenter();
      if (mapCenter == null) {
        setNotice('地図の中心を取得できませんでした。');
        return;
      }
      // カテゴリ検索なら同じカテゴリを地図中心で再実行。
      if (activeGenre != null) {
        const quickCategory = QUICK_CATEGORIES.find(
          (item) => item.genreQuery === activeGenre,
        );
        if (quickCategory != null) {
          void handleQuickCategory(quickCategory, mapCenter);
          return;
        }
      }
      // フリーワード検索なら地図中心をオーバーライドして同じ語を再検索
      // (setQuery('') → setQuery(query) で usePlaceSearch の effect を再発火)。
      const currentQuery = store.query.trim();
      if (currentQuery.length === 0) return;
      store.setReSearchCenter(mapCenter);
      setQuery('');
      setTimeout(() => {
        useAppStore.getState().setQuery(currentQuery);
      }, 30);
    })();
  }, [activeGenre, getMapCenter, handleQuickCategory, setQuery]);

  return (
    <BottomSheet visible={visible} onClose={closeSearch} dimBackdrop={false} liftForKeyboard>
      <View style={styles.searchRow}>
        <View style={[styles.inputWrapper, { backgroundColor: palette.chip }]}>
          <Ionicons name="search" size={18} color={palette.textMuted} />
          <TextInput
            ref={inputRef}
            value={query}
            onChangeText={setQuery}
            placeholder="施設名・住所を検索"
            placeholderTextColor={palette.textMuted}
            style={[styles.input, { color: palette.text }]}
            returnKeyType="search"
            autoCorrect={false}
            selectionColor={palette.accent}
          />
          {query.length > 0 && (
            <Pressable
              onPress={() => setQuery('')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="検索をクリア"
            >
              <Ionicons name="close-circle" size={18} color={palette.textMuted} />
            </Pressable>
          )}

          {/* 音声検索。 */}
          <MicButton size={18} />
        </View>
      </View>

      {/* 経由地ピック中は「ルート沿いから探す」モードの案内。 */}
      {waypointPickMode && (
        <View style={styles.alongRouteBanner}>
          <Ionicons name="navigate" size={14} color={palette.accent} />
          <Text
            style={[styles.alongRouteText, { color: palette.textSecondary }]}
            numberOfLines={1}
          >
            ルート沿い 1km 以内から探します
          </Text>
          <View
            style={[
              styles.alongRouteToggle,
              { backgroundColor: palette.accentSoft },
            ]}
          >
            <Text style={[styles.alongRouteToggleText, { color: palette.accent }]}>
              {alongRoute ? 'ルート沿い' : '現在地周辺'}
            </Text>
          </View>
        </View>
      )}

      {/* 「🔄 このエリアで再検索」チップ (地図を動かして結果が別エリアのとき)。 */}
      {hasResults && mapMovedAway && (
        <View style={styles.researchRow}>
          <Pressable
            style={({ pressed }) => [
              styles.researchChip,
              { backgroundColor: palette.accentSoft, borderColor: palette.accent },
              pressed && styles.researchPressed,
            ]}
            onPress={handleResearchHere}
            accessibilityRole="button"
            accessibilityLabel="このエリアで再検索"
          >
            <Ionicons name="refresh" size={13} color={palette.accent} />
            <Text style={[styles.researchChipText, { color: palette.accent }]}>
              このエリアで再検索
            </Text>
          </Pressable>
        </View>
      )}

      {/* クイックカテゴリ (1 行横スクロール)。 */}
      <ScrollView
        horizontal
        style={styles.quickScroll}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.quickRow}
        keyboardShouldPersistTaps="handled"
      >
        {QUICK_CATEGORIES.map((quickCategory) => {
          const active = displayGenre === quickCategory.genreQuery;
          return (
            <Pressable
              key={quickCategory.label}
              style={({ pressed }) => [
                styles.quickChip,
                {
                  backgroundColor: active ? palette.accent : palette.chip,
                  borderColor: active ? palette.accent : palette.border,
                },
                pressed && styles.chipPressed,
              ]}
              onPress={() => {
                void handleQuickCategory(quickCategory);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${quickCategory.label}を探す`}
            >
              <SpotCategoryIcon
                icon={quickCategory.icon}
                size={14}
                color={active ? palette.onAccent : palette.accent}
              />
              <Text
                style={[
                  styles.quickChipText,
                  { color: active ? palette.onAccent : palette.text },
                ]}
              >
                {quickCategory.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* 自宅・職場・お気に入りへのショートカット (結果が出ていないときだけ)。 */}
      {!searchSpotMode && (
        <View style={styles.chipRow}>
          <ShortcutChip
            icon="home"
            label="自宅"
            active={registerPending === 'home'}
            onPress={() => handleShortcut('home')}
          />
          <ShortcutChip
            icon="briefcase"
            label="職場"
            active={registerPending === 'work'}
            onPress={() => handleShortcut('work')}
          />
          <ShortcutChip
            icon="star"
            label="お気に入り"
            active={false}
            onPress={() => handleShortcut('favorites')}
          />
        </View>
      )}

      {/* 未登録の「自宅 / 職場」チップを押したときの登録方法の選択。
          地図の中心を黙って登録しない (現在地 or 検索結果のどちらかから選ぶ)。 */}
      {registerPending != null && (
        <View style={[styles.registerChoice, { borderColor: palette.border }]}>
          <Text style={[styles.registerChoiceTitle, { color: palette.text }]}>
            {registerPending === 'home' ? '自宅' : '職場'}の登録方法を選んでください
          </Text>
          <View style={styles.registerChoiceRow}>
            <Pressable
              style={({ pressed }) => [
                styles.registerChoiceButton,
                { backgroundColor: palette.chip, borderColor: palette.border },
                pressed && styles.chipPressed,
              ]}
              onPress={() => {
                const kind = registerPending;
                setRegisterPending(null);
                void registerFromCurrentLocation(kind);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${registerPending === 'home' ? '自宅' : '職場'}を現在地で登録する`}
            >
              <Ionicons name="locate" size={16} color={palette.accent} />
              <Text style={[styles.registerChoiceText, { color: palette.text }]}>現在地を登録</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [
                styles.registerChoiceButton,
                { backgroundColor: palette.chip, borderColor: palette.border },
                pressed && styles.chipPressed,
              ]}
              onPress={() => {
                const kind = registerPending;
                registerFromSearchResult(kind);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${registerPending === 'home' ? '自宅' : '職場'}を検索結果で登録する`}
            >
              <Ionicons name="search" size={16} color={palette.accent} />
              <Text style={[styles.registerChoiceText, { color: palette.text }]}>検索して登録</Text>
            </Pressable>
          </View>
          <Pressable
            onPress={() => setRegisterPending(null)}
            accessibilityRole="button"
            accessibilityLabel="登録方法の選択を閉じる"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.registerChoiceCancel, { color: palette.textMuted }]}>やめる</Text>
          </Pressable>
        </View>
      )}

      {notice && (
        <View style={[styles.notice, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="information-circle" size={16} color={palette.accentDark} />
          <Text style={[styles.noticeText, { color: palette.accentDark }]}>{notice}</Text>
        </View>
      )}

      {/* 検索中のステータスはこの 1 行だけ (二重表示はしない)。 */}
      {loading && (
        <View style={styles.stateBox}>
          <ActivityIndicator color={palette.accent} />
          <Text style={[styles.stateText, { color: palette.textMuted }]}>検索中…</Text>
        </View>
      )}

      {/* 検索結果: 地図ピンと連動するミニカード帯 (縦リストは廃止)。 */}
      {!loading && hasResults && (
        <SpotMiniCards
          genreQuery={displayGenre ?? ''}
          alongRoute={alongRoute && waypointPickMode}
        />
      )}

      {/* エラーは結果が 1 件もないときだけ出す。 */}
      {!loading && !hasResults && error && (
        <View style={styles.stateBox}>
          <Ionicons name="alert-circle" size={22} color={palette.danger} />
          <Text style={[styles.errorText, { color: palette.danger }]}>{error}</Text>
        </View>
      )}

      {/* 0 件のときの案内 (入力途中・初回表示では出さない)。 */}
      {!loading && !error && !hasResults && query.trim().length >= 2 && (
        <View style={styles.stateBox}>
          <Ionicons name="search" size={22} color={palette.textMuted} />
          <Text style={[styles.stateText, { color: palette.textMuted }]}>
            該当する場所が見つかりませんでした
          </Text>
        </View>
      )}
    </BottomSheet>
  );
});

function ShortcutChip({
  icon,
  label,
  active,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: active ? palette.chipActive : palette.chip },
        pressed && styles.chipPressed,
      ]}
      accessibilityRole="button"
    >
      <Ionicons
        name={icon}
        size={15}
        color={active ? palette.onAccent : palette.textSecondary}
      />
      <Text
        style={[
          styles.chipText,
          { color: active ? palette.onAccent : palette.textSecondary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: radius.lg,
  },
  input: {
    flex: 1,
    fontSize: 16,
    padding: 0,
  },
  /** 経由地ピック中の「ルート沿いから探す」案内。 */
  alongRouteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  alongRouteText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  alongRouteToggle: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  alongRouteToggleText: {
    fontSize: 11,
    fontWeight: '700',
  },
  /** 「このエリアで再検索」チップの行。 */
  researchRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  /** 再検索チップ本体。 */
  researchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  /** 再検索チップの文字。 */
  researchChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  researchPressed: {
    opacity: 0.8,
  },
  /** クイックカテゴリチップの横スクロール帯。 */
  quickScroll: {
    flexGrow: 0,
    // 検索結果を並べているときに親のフレックス圧縮で
    // チップの上下が見切れないよう縮みを禁止する。
    flexShrink: 0,
    overflow: 'visible',
  },
  quickRow: {
    gap: 8,
    paddingHorizontal: spacing.lg,
    // チップ (32px) + 上下パディング 6px = 44px を確保して押し潰しを防ぐ。
    minHeight: 44,
    paddingVertical: 6,
    alignItems: 'center',
  },
  quickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  chipPressed: {
    opacity: 0.7,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  /** 自宅・職場の登録方法の選択ブロック。 */
  registerChoice: {
    gap: 8,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  registerChoiceTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  registerChoiceRow: {
    flexDirection: 'row',
    gap: 8,
  },
  registerChoiceButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  registerChoiceText: {
    fontSize: 13,
    fontWeight: '600',
  },
  registerChoiceCancel: {
    alignSelf: 'center',
    fontSize: 12,
    paddingVertical: 2,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    padding: 10,
    borderRadius: radius.md,
  },
  noticeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  stateBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 32,
  },
  stateText: {
    fontSize: 14,
  },
  errorText: {
    fontSize: 14,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
    lineHeight: 20,
  },
});
