import { Ionicons } from '@expo/vector-icons';
import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useToastStore } from '../store/useToastStore';
import { glassBlur, radius, shadowFloating } from '../theme';

/**
 * ルート選択画面の上部バー。
 *
 * 左に戻るボタン (丸)、中央に「現在地 → 目的地」のピルバー、
 * 右に目的地をお気に入りへ登録・解除する星のボタン。
 */
export const RouteTopBar = memo(function RouteTopBar(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const origin = useAppStore((state) => state.origin);
  const destination = useAppStore((state) => state.destination);
  const places = usePlacesStore((state) => state.places);
  const toggleFavorite = usePlacesStore((state) => state.toggleFavorite);

  const originLabel = origin ? origin.name : '現在地';
  const destinationLabel = destination ? destination.name : '目的地';

  /** 目的地がお気に入りに登録済みかどうか。 */
  const isFavorite = destination
    ? places.some((place) => place.category === 'favorite' && place.id === destination.id)
    : false;

  // 戻る時は目的地とルート候補をまとめて消す。
  // (地図にピンが残ったままホームへ戻らないようにする)
  const goBack = () => {
    useAppStore.getState().resetDestination();
  };

  return (
    <View style={[styles.wrapper, { top: insets.top + 10 }]} pointerEvents="box-none">
      <Pressable
        style={[
          styles.backButton,
          { backgroundColor: palette.glass, borderColor: palette.border },
        ]}
        onPress={goBack}
        accessibilityRole="button"
        accessibilityLabel="ルート選択を解除して地図に戻る"
      >
        <Ionicons name="chevron-back" size={22} color={palette.text} />
      </Pressable>

      <View
        style={[styles.pill, { backgroundColor: palette.glass, borderColor: palette.border }]}
      >
        {/* 出発地ピル: タップで出発地選択ピッカーを開く。 */}
        <Pressable
          style={({ pressed }) => [styles.originArea, pressed && styles.originPressed]}
          onPress={() => {
            useAppStore.getState().setOriginPickerVisible(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`出発地を選ぶ (現在: ${originLabel})`}
        >
          <Ionicons
            name={origin ? 'business-outline' : 'locate'}
            size={13}
            color={origin ? palette.accent : palette.textMuted}
          />
          <Text
            style={[
              styles.pillText,
              styles.pillOrigin,
              { color: origin ? palette.accent : palette.text },
            ]}
            numberOfLines={1}
          >
            {originLabel}
          </Text>
          <Ionicons name="chevron-down" size={12} color={palette.textMuted} />
        </Pressable>

        <Ionicons name="arrow-forward" size={14} color={palette.accent} />

        <Text
          style={[styles.pillText, styles.pillDestination, { color: palette.text }]}
          numberOfLines={1}
        >
          {destinationLabel}
        </Text>
      </View>

      {/* 出発地と目的地を入れ替える (swap-vertical)。 */}
      <Pressable
        style={[
          styles.swapButton,
          { backgroundColor: palette.glass, borderColor: palette.border },
        ]}
        onPress={() => {
          const store = useAppStore.getState();
          if (!store.destination) return;
          store.swapOriginDestination();
          useToastStore.getState().show('出発地と目的地を入れ替えました');
        }}
        accessibilityRole="button"
        accessibilityLabel="出発地と目的地を入れ替える"
      >
        <Ionicons name="swap-vertical" size={19} color={palette.text} />
      </Pressable>

      {/* 目的地をお気に入りへ登録・解除する。 */}
      {destination ? (
        <Pressable
          style={[
            styles.favoriteButton,
            { backgroundColor: palette.glass, borderColor: palette.border },
          ]}
          onPress={() => toggleFavorite(destination)}
          accessibilityRole="button"
          accessibilityState={{ selected: isFavorite }}
          accessibilityLabel={
            isFavorite
              ? '目的地をお気に入りから外す'
              : '目的地をお気に入りに登録する'
          }
        >
          <Ionicons
            name={isFavorite ? 'star' : 'star-outline'}
            size={20}
            color={isFavorite ? palette.accent : palette.textSecondary}
          />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...glassBlur,
    ...shadowFloating,
  },
  pill: {
    flex: 1,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    ...glassBlur,
    ...shadowFloating,
  },
  pillText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  /** 出発地部分 (タップで出発地選択ピッカーを開く)。 */
  originArea: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    maxWidth: '48%',
  },
  originPressed: {
    opacity: 0.6,
  },
  pillOrigin: {
    flexShrink: 1,
  },
  pillDestination: {
    flex: 1,
  },
  /** 出発地と目的地を入れ替えるボタン。 */
  swapButton: {
    width: 40,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...glassBlur,
    ...shadowFloating,
  },
  favoriteButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...glassBlur,
    ...shadowFloating,
  },
});
