/**
 * スポット検索 (クイックカテゴリ / テキスト検索 / ルート沿い) の
 * **横スクロールミニカード帯**。
 *
 * 地図の番号ピンと双方向に連動する:
 *
 * - カードをスワイプすると、そのカードに対応するピンが強調され、
 *   カメラがそのスポットへ滑らかに移動する
 *   (ピンがボトムシートに隠れないよう、カメラ中心は
 *   選択スポットの**南側**へ置いて画面上部に見せる)
 * - 地図のピンをタップすると、こちらの該当カードへスクロールする
 *
 * カードは 1 行のスリムな横型レイアウト:
 * 左にカテゴリアイコン、中央に「番号. 店舗名」と「住所 • 距離」、
 * 右端にコンパクトなカプセルボタン。**カード全体のタップで経路確認へ**進む。
 */
import { Ionicons } from '@expo/vector-icons';
import { memo, useEffect, useRef } from 'react';
import type * as React from 'react';
import type { ViewPadding } from '@maplibre/maplibre-react-native';
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AnimatedPressable, FadeUpIn } from './AnimatedPrimitives';
import { useAppStore } from '../store/useAppStore';
import { useAppTheme } from '../hooks/useAppTheme';
import { useNow } from '../hooks/useNow';
import { useLocationStore } from '../store/useLocationStore';
import { selectDestination } from '../hooks/useRoutePlanner';
import { useMapControls } from './MapCanvas';
import { radius, shadow, spacing } from '../theme';
import { evaluateOpeningHours, openingHoursFromOpenNow } from '../utils/openingHours';
import { conciseAddress, formatDistanceKm } from '../utils/format';
import { haversine } from '../utils/geo';
import {
  QUICK_CATEGORIES,
  SpotCategoryIcon,
  spotIconFor,
  type QuickCategory,
} from '../utils/spotCategories';
import type { SearchResult } from '../types';

/** ミニカード 1 枚の幅。snapToInterval の計算に使う。 */
const CARD_WIDTH = 240;
/** カード間のギャップ。 */
const CARD_GAP = 10;
/** スナップ間隔 (カード幅 + ギャップ)。 */
const SNAP_INTERVAL = CARD_WIDTH + CARD_GAP;

/**
 * スポットフォーカス時の MapLibre ビューポートパディング。
 *
 * ボトムシートの実高さに相当する下パディング (260pt) と
 * 左右 40pt・上 60pt を確保し、**center にスポットの正確な
 * 緯度経度をそのまま**渡すことで、ズームレベルに関係なく
 * 選択中のピンが常に「シートより上の見えている地図領域の
 * ちょうど中央」に収まる。MapLibre (ネイティブ / Web 両方) の
 * カメラ API が持つ公式 padding オプションのみを使用する。
 */
const SPOT_FOCUS_PADDING: ViewPadding = {
  top: 60,
  bottom: 260,
  left: 40,
  right: 40,
};

/** カテゴリラベルからクイックカテゴリの定義を逆引きする。 */
function quickCategoryFor(genreQuery: string): QuickCategory | null {
  return QUICK_CATEGORIES.find((category) => category.genreQuery === genreQuery) ?? null;
}

export const SpotMiniCards = memo(function SpotMiniCards({
  genreQuery,
  alongRoute,
}: {
  /** 選択中のクイックカテゴリのジャンル語 (アイコン・ラベル表示に使う)。 */
  genreQuery: string;
  /** ルート沿い検索の結果かどうか (見出しの文言が変わる)。 */
  alongRoute: boolean;
}): React.JSX.Element | null {
  const palette = useAppTheme();
  const spots = useAppStore((state) => state.spotResults);
  const selectedIndex = useAppStore((state) => state.selectedSpotIndex);
  const position = useLocationStore((state) => state.position);
  const waypointPickMode = useAppStore((state) => state.waypointPickMode);
  const { focusCoordinate } = useMapControls();
  // 営業バッジ判定に使う現在時刻 (render 内で new Date() しないため)。
  const now = useNow(60_000);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  // 選択スポットが変わったら (ピンをタップしたら) カードをスクロールして
  // 該当カードを見せる + カメラをそのスポットへ寄せる。
  // カメラ移動は MapLibre 公式の padding を使い、**スポットの座標は
  // そのまま**渡す — ボトムシートの高さぶん下パディングを確保する
  // ことで、ズームレベルに関係なくピンが「シートより上の見えている
  // 地図領域のちょうど中央」に収まる (自前の緯度ずらし計算は廃止)。
  useEffect(() => {
    if (selectedIndex == null) return;
    scrollRef.current?.scrollTo({
      x: selectedIndex * SNAP_INTERVAL,
      animated: true,
    });
    const spot = spots[selectedIndex];
    if (!spot) return;

    focusCoordinate(
      { latitude: spot.latitude, longitude: spot.longitude },
      { padding: SPOT_FOCUS_PADDING },
    );
  }, [selectedIndex, spots, focusCoordinate]);

  if (spots.length === 0) return null;

  const quickCategory = quickCategoryFor(genreQuery);
  const icon = quickCategory?.icon ?? { set: 'ion' as const, name: 'location-outline' as const };

  return (
    <View style={styles.wrap}>
      {/* 見出し: 件数 + (ルート沿いのとき) 範囲の説明。 */}
      <View style={styles.header}>
        <SpotCategoryIcon icon={icon} size={13} color={palette.accent} />
        <Text style={[styles.headerText, { color: palette.textSecondary }]}>
          {alongRoute
            ? 'ルート沿い 1km 以内'
            : quickCategory
              ? `${quickCategory.label} · 現在地周辺`
              : '検索結果 · 現在地近い順'}
          {' · '}
          {spots.length}件
        </Text>
        <Text style={[styles.headerHint, { color: palette.textMuted }]}>
          スワイプで地図も動きます
        </Text>
      </View>

      <ScrollView
        ref={scrollRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={SNAP_INTERVAL}
        decelerationRate="fast"
        contentContainerStyle={styles.row}
        keyboardShouldPersistTaps="handled"
        onMomentumScrollEnd={(event) => {
          // スワイプが止まったカードに合わせて選択を切り替える。
          // → 選択変更を地図ピン + カメラに反映させる。
          const x = event.nativeEvent.contentOffset.x;
          const index = Math.max(0, Math.round(x / SNAP_INTERVAL));
          const store = useAppStore.getState();
          if (index !== store.selectedSpotIndex) store.selectSpot(index);
        }}
      >
        {spots.map((spot, index) => (
          <SpotCard
            key={spot.id}
            spot={spot}
            index={index}
            selected={index === selectedIndex}
            distance={
              position
                ? haversine(position, {
                    latitude: spot.latitude,
                    longitude: spot.longitude,
                  })
                : null
            }
            waypointPickMode={waypointPickMode}
            now={now}
          />
        ))}
      </ScrollView>
    </View>
  );
});

/** ミニカード 1 枚 (1 行のスリムな横型レイアウト)。 */
const SpotCard = memo(function SpotCard({
  spot,
  index,
  selected,
  distance,
  waypointPickMode,
  now,
}: {
  spot: SearchResult;
  index: number;
  selected: boolean;
  distance: number | null;
  waypointPickMode: boolean;
  now: Date | null;
}): React.JSX.Element {
  const palette = useAppTheme();
  const icon = spotIconFor(spot);

  // サブテキスト: 「簡潔な住所 • 距離」。
  // 店舗名だけでは同じチェーンの区別がつかないため、
  // 住所 (市区町村・町名・番地) を必ず添える。
  // 住所が取れていないときだけカテゴリ名で代替する。
  const place = spot.address?.trim()
    ? conciseAddress(spot.address)
    : (spot.categoryLabel ?? spot.kind ?? '');
  const distanceText = distance != null ? formatDistanceKm(distance) : '';
  const subText = [place, distanceText].filter(Boolean).join(' • ');

  // 営業バッジ: Foursquare の open_now を最優先し、無ければ
  // OSM の opening_hours タグを評価 (v2.1.0)。
  const hoursInfo =
    openingHoursFromOpenNow(spot.openNow) ??
    (spot.openingHours != null ? evaluateOpeningHours(spot.openingHours, now) : null);
  const openBadge =
    hoursInfo != null && (hoursInfo.status === 'open' || hoursInfo.status === 'closed')
      ? hoursInfo.label
      : null;

  return (
    // 検索結果カードは段階的にふわりと出現する (遅延は先頭付近だけ段階化)。
    <FadeUpIn delay={Math.min(index, 6) * 45}>
    <AnimatedPressable
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: palette.sheet,
          borderColor: selected ? palette.accent : palette.border,
        },
        selected && styles.cardSelected,
        pressed && styles.cardPressed,
      ]}
      onPress={() => {
        // カード全体のタップで経路確認へ直行。
        // 経由地ピック中はワンタップで経由地として追加して
        // 経路確認シートへ戻る (selectDestination が両方を面倒みる)。
        selectDestination(spot);
      }}
      accessibilityRole="button"
      accessibilityLabel={
        waypointPickMode
          ? `${index + 1}. ${spot.name} を経由地にする`
          : `${index + 1}. ${spot.name} への経路を確認`
      }
    >
      {/* 左: カテゴリアイコンバッジ (選択中は塗りで強調)。 */}
      <View
        style={[
          styles.cardIcon,
          { backgroundColor: selected ? palette.accent : palette.accentSoft },
        ]}
      >
        <SpotCategoryIcon
          icon={icon}
          size={15}
          color={selected ? palette.onAccent : palette.accent}
        />
      </View>

      {/* 中央: 「番号. 店舗名」 + 「住所 • 距離」 (+ 営業バッジ)。 */}
      <View style={styles.cardTexts}>
        <View style={styles.cardNameRow}>
          <Text style={[styles.cardName, { color: palette.text }]} numberOfLines={1}>
            {index + 1}. {spot.name}
          </Text>
          {openBadge != null ? (
            <Text
              style={[
                styles.openBadge,
                {
                  color:
                    hoursInfo?.status === 'open' ? palette.accent : palette.textMuted,
                },
              ]}
              numberOfLines={1}
            >
              {openBadge}
            </Text>
          ) : null}
        </View>
        <Text
          style={[styles.cardSub, { color: palette.textMuted }]}
          numberOfLines={1}
        >
          {subText}
        </Text>
      </View>

      {/* 右端: コンパクトなカプセル型アクションボタン。 */}
      <View style={styles.routePillContainer}>
        <View
          style={[
            styles.routePill,
            {
              backgroundColor: selected ? palette.accent : palette.accentSoft,
            },
          ]}
        >
          <Text
            style={[
              styles.routePillText,
              { color: selected ? palette.onAccent : palette.accent },
            ]}
          >
            {waypointPickMode ? '経由地' : '経路'}
          </Text>
          <Ionicons
            name="arrow-forward"
            size={11}
            color={selected ? palette.onAccent : palette.accent}
          />
        </View>
      </View>
    </AnimatedPressable>
    </FadeUpIn>
  );
});

const styles = StyleSheet.create({
  wrap: {
    marginTop: spacing.xs,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xs,
  },
  headerText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  headerHint: {
    fontSize: 11,
    marginLeft: 'auto',
  },
  row: {
    gap: CARD_GAP,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
  },
  card: {
    width: CARD_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: radius.md,
    borderWidth: 1.5,
    paddingVertical: 9,
    paddingLeft: 10,
    paddingRight: 8,
    ...shadow(1),
  },
  cardSelected: {
    // 枠の色はインラインで palette.accent。
  },
  cardPressed: {
    opacity: 0.85,
  },
  cardIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTexts: {
    flex: 1,
    gap: 1,
  },
  cardName: {
    fontSize: 13,
    fontWeight: '800',
  },
  /** 店舗名 + 営業バッジの行。 */
  cardNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  /** 営業中 / 営業時間外バッジ。 */
  openBadge: {
    fontSize: 9,
    fontWeight: '700',
    flexShrink: 0,
  },
  cardSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  routePillContainer: {
    // 長い店舗名・住所に押し潰されないようカプセルは固定幅で確保する。
    flexShrink: 0,
  },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 26,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
  },
  routePillText: {
    fontSize: 11,
    fontWeight: '800',
  },
});
