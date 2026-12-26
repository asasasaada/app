import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SubScreen } from '../components/SubScreen';
import { useAppTheme } from '../hooks/useAppTheme';
import { selectDestination } from '../hooks/useRoutePlanner';
import { useLocationStore } from '../store/useLocationStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { radius, shadow, spacing } from '../theme';
import type { SavedPlace, SavedPlaceCategory } from '../types';
import { formatDistance } from '../utils/format';
import { haversine } from '../utils/geo';
import { savedPlaceToSearchResult } from '../utils/places';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

interface Section {
  category: SavedPlaceCategory;
  title: string;
  icon: IoniconName;
}

/** 表示する区分。 */
const SECTIONS: Section[] = [
  { category: 'home', title: '自宅', icon: 'home' },
  { category: 'work', title: '職場', icon: 'briefcase' },
  { category: 'favorite', title: 'お気に入り', icon: 'star' },
];

/**
 * お気に入り画面。
 *
 * 自宅・職場・一般のお気に入りを一覧する。
 * 行をタップするとルート選択画面へ進み、
 * 長押しまたはゴミ箱ボタンで削除できる。
 */
export function FavoritesScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const places = usePlacesStore((state) => state.places);
  const removePlace = usePlacesStore((state) => state.removePlace);

  const total = places.length;

  return (
    <SubScreen title="お気に入り">
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        showsVerticalScrollIndicator={false}
      >
        {total === 0 ? (
          <View style={styles.emptyBox}>
            <Ionicons name="star-outline" size={26} color={palette.textMuted} />
            <Text style={[styles.emptyTitle, { color: palette.text }]}>
              保存された地点がありません
            </Text>
            <Text style={[styles.emptyBody, { color: palette.textMuted }]}>
              場所の詳細画面にある☆ボタンから登録できます。{'\n'}
              検索画面の「自宅」「職場」チップからも登録できます。
            </Text>
          </View>
        ) : null}

        {SECTIONS.map((section) => {
          const items = places.filter((place) => place.category === section.category);
          if (items.length === 0) return null;

          return (
            <View key={section.category} style={styles.section}>
              <View style={styles.sectionHeader}>
                <Ionicons name={section.icon} size={15} color={palette.accent} />
                <Text style={[styles.sectionTitle, { color: palette.text }]}>
                  {section.title}
                </Text>
                <Text style={[styles.sectionCount, { color: palette.textMuted }]}>
                  {items.length}件
                </Text>
              </View>

              <View style={styles.list}>
                {items.map((place) => (
                  <PlaceRow
                    key={`${section.category}-${place.id}`}
                    place={place}
                    icon={section.icon}
                    onDelete={() => removePlace(section.category, place.id)}
                  />
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </SubScreen>
  );
}

/** 保存された地点 1 行。 */
function PlaceRow({
  place,
  icon,
  onDelete,
}: {
  place: SavedPlace;
  icon: IoniconName;
  onDelete: () => void;
}): React.JSX.Element {
  const palette = useAppTheme();
  const position = useLocationStore((state) => state.position);

  const distance = position
    ? haversine(position, { latitude: place.lat, longitude: place.lon })
    : null;

  return (
    <View
      style={[
        styles.row,
        { backgroundColor: palette.surface, borderColor: palette.border },
        shadow(1),
      ]}
    >
      <Pressable
        style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
        onPress={() => selectDestination(savedPlaceToSearchResult(place))}
        onLongPress={onDelete}
        accessibilityRole="button"
        accessibilityLabel={`${place.name}へルートを計算`}
        accessibilityHint="長押しで削除します"
      >
        <View style={[styles.rowIcon, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name={icon} size={18} color={palette.accent} />
        </View>

        <View style={styles.rowBody}>
          <Text style={[styles.rowName, { color: palette.text }]} numberOfLines={1}>
            {place.name}
          </Text>
          <Text style={[styles.rowAddress, { color: palette.textMuted }]} numberOfLines={1}>
            {place.address}
          </Text>
        </View>

        {distance != null ? (
          <Text style={[styles.rowDistance, { color: palette.textSecondary }]}>
            {formatDistance(distance)}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        style={({ pressed }) => [styles.deleteButton, pressed && styles.rowPressed]}
        onPress={onDelete}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={`${place.name}を削除`}
      >
        <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    gap: spacing.lg,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.xs,
  },
  sectionTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  sectionCount: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  list: {
    gap: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingRight: spacing.sm,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  rowPressed: {
    opacity: 0.6,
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
  rowName: {
    fontSize: 15,
    fontWeight: '600',
  },
  rowAddress: {
    fontSize: 13,
  },
  rowDistance: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  deleteButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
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
});
