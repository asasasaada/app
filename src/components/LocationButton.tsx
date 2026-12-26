import { Ionicons } from '@expo/vector-icons';
import React, { memo } from "react";
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { useLocationStore } from '../store/useLocationStore';
import { glassBlur, radius, shadow } from '../theme';
import { useMapControls } from './MapCanvas';

/** 右下に浮く「現在地へ移動」ボタン。 */
export const LocationButton = memo(function LocationButton(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const { focusCurrentLocation, isCameraFollowing } = useMapControls();
  const position = useLocationStore((state) => state.position);

  // 追従が切れているときはアイコンを淡い色にして、
  // 「今は現在地を追っていない」ことが分かるようにする。
  const locateColor = !position
    ? palette.textMuted
    : isCameraFollowing
      ? palette.accent
      : palette.textMuted;

  return (
    <View style={[styles.wrapper, { bottom: insets.bottom + 84 }]} pointerEvents="box-none">
      <Pressable
        style={({ pressed }) => [
          styles.button,
          glassBlur,
          { backgroundColor: palette.glass, borderColor: palette.border },
          pressed && styles.pressed,
        ]}
        onPress={focusCurrentLocation}
        accessibilityRole="button"
        accessibilityState={{ selected: isCameraFollowing }}
        accessibilityLabel={
          isCameraFollowing ? '現在地に追従しています' : '現在地へ移動して追従を再開'
        }
      >
        <Ionicons name="locate" size={22} color={locateColor} />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    right: 16,
  },
  button: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow(2),
  },
  pressed: {
    opacity: 0.7,
  },
});
