import { Ionicons } from '@expo/vector-icons';
import React, { memo } from "react";
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useAppStore } from '../store/useAppStore';
import { glassBlur, radius, shadow } from '../theme';
import { MicButton } from './MicButton';

/** ホーム画面下部のフローティング検索バー。 */
export const SearchBar = memo(function SearchBar(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const openSearch = useAppStore((state) => state.openSearch);
  const openMenu = useAppStore((state) => state.openMenu);

  return (
    <View style={[styles.wrapper, { bottom: insets.bottom + 16 }]} pointerEvents="box-none">
      <View style={[styles.bar, glassBlur, { backgroundColor: palette.glass, borderColor: palette.border }]}>
        <Pressable
          style={styles.searchArea}
          onPress={openSearch}
          accessibilityRole="button"
          accessibilityLabel="場所を検索"
        >
          <Ionicons name="search" size={20} color={palette.textMuted} />
          <Text style={[styles.placeholder, { color: palette.textMuted }]}>どこへ行く？</Text>
        </Pressable>

        <View style={[styles.divider, { backgroundColor: palette.border }]} />

        {/* 音声検索。 */}
        <MicButton />

        <Pressable
          style={styles.menuButton}
          onPress={openMenu}
          accessibilityRole="button"
          accessibilityLabel="メニューを開く"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="menu" size={22} color={palette.text} />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 60,
    paddingLeft: 18,
    paddingRight: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    ...shadow(2),
  },
  searchArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: '100%',
  },
  placeholder: {
    fontSize: 16,
    fontWeight: '500',
  },
  divider: {
    width: 1,
    height: 26,
    marginHorizontal: 8,
  },
  menuButton: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
