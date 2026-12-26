import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useLiquidGlassDesign, useThemeName } from '../hooks/useAppTheme';

/**
 * シートやカードの内側へ敷く Liquid Glass の光学レイヤー。
 *
 * 親要素の背景色はテーマ側で半透明化されるため、ここでは
 * ブラーの質感、左上からの入光、上辺のスペキュラハイライトだけを
 * 重ねる。試験的機能が OFF のときは何も描かない。
 */
export function LiquidGlassOverlay({
  borderRadius = 28,
}: {
  borderRadius?: number;
}): React.JSX.Element | null {
  const enabled = useLiquidGlassDesign();
  const dark = useThemeName() === 'dark';

  if (!enabled) return null;

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { borderRadius, overflow: 'hidden' }]}
    >
      <BlurView
        intensity={42}
        tint={dark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={
          dark
            ? [
                'rgba(255, 255, 255, 0.16)',
                'rgba(255, 255, 255, 0.03)',
                'rgba(2, 6, 23, 0.16)',
              ]
            : [
                'rgba(255, 255, 255, 0.42)',
                'rgba(255, 255, 255, 0.10)',
                'rgba(186, 230, 253, 0.08)',
              ]
        }
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={[
          'rgba(255, 255, 255, 0)',
          'rgba(255, 255, 255, 0.92)',
          'rgba(255, 255, 255, 0.22)',
          'rgba(255, 255, 255, 0)',
        ]}
        locations={[0, 0.3, 0.72, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={styles.topHighlight}
      />
      <View style={[styles.rim, { borderRadius }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  topHighlight: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    height: 1.5,
    borderRadius: 999,
  },
  rim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.48)',
  },
});
