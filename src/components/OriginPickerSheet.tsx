import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { searchPlacesHybrid } from '../services/geocoding';
import { pickAndParseGpx, GpxPickCanceledError } from '../services/gpxImport';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useToastStore } from '../store/useToastStore';
import type { SearchResult } from '../types';
import { radius } from '../theme';
import { BottomSheet } from './BottomSheet';

/**
 * 出発地を選ぶ 1 行ボタン。
 */
const PickerRow = memo(function PickerRow({
  icon,
  title,
  subtitle,
  accent,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
  accent?: boolean;
  onPress: () => void;
}) {
  const palette = useAppTheme();
  return (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: palette.surfaceAlt },
        pressed && styles.rowPressed,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View
        style={[
          styles.rowIconWrap,
          { backgroundColor: accent ? palette.accent : palette.surface },
        ]}
      >
        <Ionicons
          name={icon}
          size={17}
          color={accent ? palette.onAccent : palette.accent}
        />
      </View>
      <View style={styles.rowTextWrap}>
        <Text
          style={[styles.rowTitle, { color: accent ? palette.accent : palette.text }]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.rowSubtitle, { color: palette.textMuted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
    </Pressable>
  );
});

/**
 * 出発地選択ピッカー。
 *
 * 経路確認シート (RouteTopBar) の出発地ピルをタップすると開く。
 * 「現在地に戻す」「地図上で場所を選ぶ」「検索」「自宅 / 職場 /
 * お気に入り / 履歴」から出発地を設定できる。
 *
 * 検索は既存のハイブリッド検索 (`searchPlacesHybrid`) を直接使う
 * (検索シートを開き直さず、このシートの中で完結する)。
 */
export const OriginPickerSheet = memo(function OriginPickerSheet(): React.JSX.Element | null {
  const palette = useAppTheme();
  const visible = useAppStore((state) => state.originPickerVisible);
  const close = useCallback(() => {
    useAppStore.getState().setOriginPickerVisible(false);
  }, []);

  const places = usePlacesStore((state) => state.places);
  const history = usePlacesStore((state) => state.history);

  /** 検索語。ピッカーを開き直すたびに空にする (シートは都度 unmount される)。 */
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // 検索語のデバウンス (400ms)。既存のハイブリッド検索を再利用する。
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      abortRef.current?.abort();
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const center = useLocationStore.getState().position;
      void searchPlacesHybrid(trimmed, center, { signal: controller.signal })
        .then((found) => {
          if (controller.signal.aborted) return;
          setResults(found.slice(0, 6));
          setSearching(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setResults([]);
          setSearching(false);
        });
    }, 400);
    return () => clearTimeout(timer);
  }, [query]);

  /** 出発地を確定してシートを閉じる。 */
  const choose = useCallback((place: SearchResult, label: string) => {
    useAppStore.getState().setOrigin(place);
    useToastStore.getState().show(`${label}を出発地に設定しました`);
  }, []);

  const homePlace = places.find((place) => place.category === 'home');
  const workPlace = places.find((place) => place.category === 'work');
  const favoritePlaces = places.filter((place) => place.category === 'favorite').slice(0, 5);

  const toResult = useCallback(
    (place: { id: string; name: string; address: string; lat: number; lon: number }): SearchResult => ({
      id: place.id,
      name: place.name,
      address: place.address,
      latitude: place.lat,
      longitude: place.lon,
    }),
    [],
  );

  return (
    <BottomSheet visible={visible} onClose={close} dimBackdrop>
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.text }]}>出発地を選ぶ</Text>
        <Pressable
          style={[styles.closeButton, { backgroundColor: palette.surfaceAlt }]}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="出発地選択を閉じる"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="close" size={20} color={palette.textSecondary} />
        </Pressable>
      </View>

      {/* --- 現在地に戻す (最上部に固定) --- */}
      <PickerRow
        icon="locate"
        title="現在地 (GPS) に戻す"
        subtitle="ルートを出発地なし (現在地出発) に戻します"
        onPress={() => {
          useAppStore.getState().setOrigin(null);
          useToastStore.getState().show('現在地出発に戻しました');
        }}
      />

      {/* --- 地図上で場所を選ぶ --- */}
      <PickerRow
        icon="location-outline"
        title="地図上で場所を選ぶ"
        subtitle="地図の中心に照準ピンを合わせて指定します"
        onPress={() => {
          useAppStore.getState().setOriginMapPickMode(true);
        }}
      />

      {/* --- GPX コースを読み込む --- */}
      <PickerRow
        icon="map-outline"
        title="GPXコースを読み込む"
        subtitle=".gpx ファイルからコースをインポートして案内します"
        onPress={() => {
          void (async () => {
            try {
              const course = await pickAndParseGpx();
              useAppStore.getState().loadGpxCourse(course);
              useToastStore
                .getState()
                .show(`コース「${course.name}」を読み込みました`);
            } catch (error) {
              if (error instanceof GpxPickCanceledError) return;
              useToastStore
                .getState()
                .show(
                  error instanceof Error
                    ? `GPXを読み込めませんでした (${error.message})`
                    : 'GPXを読み込めませんでした',
                );
            }
          })();
        }}
      />

      {/* --- 検索 (既存のハイブリッド検索を再利用) --- */}
      <View style={[styles.searchBox, { backgroundColor: palette.surfaceAlt }]}>
        <Ionicons name="search" size={16} color={palette.textMuted} />
        <TextInput
          style={[styles.searchInput, { color: palette.text }]}
          placeholder="施設・住所を検索"
          placeholderTextColor={palette.textMuted}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          autoCorrect={false}
        />
        {searching ? <ActivityIndicator size="small" color={palette.accent} /> : null}
      </View>
      {results.map((result) => (
        <PickerRow
          key={result.id}
          icon="business-outline"
          title={result.name}
          subtitle={result.address || undefined}
          onPress={() => choose(result, result.name)}
        />
      ))}
      {query.trim().length >= 2 && !searching && results.length === 0 ? (
        <Text style={[styles.emptyText, { color: palette.textMuted }]}>
          該当する場所が見つかりませんでした
        </Text>
      ) : null}

      {/* --- 自宅 / 職場 --- */}
      {homePlace ? (
        <PickerRow
          icon="home-outline"
          title="自宅"
          subtitle={homePlace.address || undefined}
          onPress={() => choose(toResult(homePlace), '自宅')}
        />
      ) : null}
      {workPlace ? (
        <PickerRow
          icon="briefcase-outline"
          title="職場"
          subtitle={workPlace.address || undefined}
          onPress={() => choose(toResult(workPlace), '職場')}
        />
      ) : null}

      {/* --- お気に入り --- */}
      {favoritePlaces.map((place) => (
        <PickerRow
          key={place.id}
          icon="star-outline"
          title={place.name}
          subtitle={place.address || undefined}
          onPress={() => choose(toResult(place), place.name)}
        />
      ))}

      {/* --- 履歴 --- */}
      {history.length > 0 ? (
        <>
          <Text style={[styles.sectionLabel, { color: palette.textMuted }]}>最近の目的地</Text>
          {history.slice(0, 5).map((entry) => (
            <PickerRow
              key={entry.id}
              icon="time-outline"
              title={entry.name}
              subtitle={entry.address || undefined}
              onPress={() =>
                choose(
                  { id: entry.id, name: entry.name, address: entry.address, latitude: entry.lat, longitude: entry.lon },
                  entry.name,
                )
              }
            />
          ))}
        </>
      ) : null}

      <View style={styles.footerSpacer} />
    </BottomSheet>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  closeButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginVertical: 3,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.md,
  },
  rowPressed: {
    opacity: 0.7,
  },
  rowIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTextWrap: {
    flex: 1,
    gap: 1,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  rowSubtitle: {
    fontSize: 11,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginVertical: 6,
    paddingHorizontal: 12,
    height: 38,
    borderRadius: radius.md,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  emptyText: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 2,
  },
  footerSpacer: {
    height: 6,
  },
});
