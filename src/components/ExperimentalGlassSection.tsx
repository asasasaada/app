import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView, BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useThemeName } from '../hooks/useAppTheme';
import { shadow } from '../theme';
import { AnimatedSwitch, FadeUpIn } from './AnimatedPrimitives';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

interface ExperimentalGlassSectionProps {
  showBuildings3D: boolean;
  showTerrain3D: boolean;
  realRideEta: boolean;
  onChangeBuildings3D: (value: boolean) => void;
  onChangeTerrain3D: (value: boolean) => void;
  onChangeRealRideEta: (value: boolean) => void;
}

interface ExperimentalItem {
  key: string;
  icon: IoniconName;
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
  gradient: readonly [string, string];
}

/**
 * Apple の Liquid Glass を Android / Expo 上で再現する試験的機能パネル。
 *
 * 本物の Liquid Glass は背景の屈折・反射・明度適応まで GPU で行うため、
 * ここでは次の層を重ねて質感を近づける。
 *
 * 1. 地図を思わせる鮮やかな背景 (ぼかす対象)
 * 2. `expo-blur` による実ブラー (Android 12 以降)
 * 3. 左上から入る光のグラデーションと縁のスペキュラハイライト
 * 4. ガラス面の内側に置く、弱いバイブラントフィル
 *
 * Apple の指針どおり、ガラスはこの操作パネルだけに限定し、
 * 中の行までガラス化する「ガラス・オン・ガラス」は避ける。
 */
export function ExperimentalGlassSection({
  showBuildings3D,
  showTerrain3D,
  realRideEta,
  onChangeBuildings3D,
  onChangeTerrain3D,
  onChangeRealRideEta,
}: ExperimentalGlassSectionProps): React.JSX.Element {
  const themeName = useThemeName();
  const dark = themeName === 'dark';
  const blurTarget = useRef<ComponentRef<typeof View> | null>(null);

  // 表示直後に一度だけ光が表面を横切り、ガラスの反射を感じさせる。
  const [sheen] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(sheen, {
      toValue: 1,
      duration: 1400,
      delay: 250,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [sheen]);

  const sheenTranslateX = sheen.interpolate({
    inputRange: [0, 1],
    outputRange: [-220, 520],
  });
  const sheenOpacity = sheen.interpolate({
    inputRange: [0, 0.18, 0.72, 1],
    outputRange: [0, 0.5, 0.28, 0],
  });

  const textColor = dark ? '#FFFFFF' : '#102033';
  const secondaryColor = dark
    ? 'rgba(255, 255, 255, 0.72)'
    : 'rgba(16, 32, 51, 0.68)';
  const rowFill = dark
    ? 'rgba(255, 255, 255, 0.09)'
    : 'rgba(255, 255, 255, 0.34)';
  const rowBorder = dark
    ? 'rgba(255, 255, 255, 0.16)'
    : 'rgba(255, 255, 255, 0.58)';

  const items: ExperimentalItem[] = [
    {
      key: 'buildings',
      icon: 'business-outline',
      title: '3D建物表示',
      description: '建物を立体化し、地図を傾けて眺められます',
      value: showBuildings3D,
      onChange: onChangeBuildings3D,
      gradient: ['#38BDF8', '#2563EB'],
    },
    {
      key: 'terrain',
      icon: 'triangle-outline',
      title: '3D地形・太陽影',
      description: '山の陰影と、時間帯で変わる光を描きます',
      value: showTerrain3D,
      onChange: onChangeTerrain3D,
      gradient: ['#34D399', '#059669'],
    },
    {
      key: 'eta',
      icon: 'speedometer-outline',
      title: '脚力学習ETA',
      description: '実走ペースから到着時刻を予測します',
      value: realRideEta,
      onChange: onChangeRealRideEta,
      gradient: ['#FBBF24', '#F97316'],
    },
  ];

  return (
    <FadeUpIn>
      <View style={[styles.shell, shadow(3)]}>
        {/* ぼかす対象。地図の色とルート線がガラス越しに滲む。 */}
        <BlurTargetView ref={blurTarget} style={StyleSheet.absoluteFill}>
          <LinearGradient
            colors={
              dark
                ? ['#075985', '#134E4A', '#713F12', '#581C87']
                : ['#7DD3FC', '#A7F3D0', '#FDE68A', '#FDA4AF']
            }
            locations={[0, 0.38, 0.72, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <Svg
            width="100%"
            height="100%"
            viewBox="0 0 360 430"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Circle cx="318" cy="34" r="58" fill="none" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="10" />
            <Circle cx="318" cy="34" r="104" fill="none" stroke="#FFFFFF" strokeOpacity="0.34" strokeWidth="12" />
            <Circle cx="318" cy="34" r="154" fill="none" stroke="#FFFFFF" strokeOpacity="0.22" strokeWidth="14" />
            <Circle cx="24" cy="398" r="86" fill="#FFFFFF" fillOpacity="0.22" />
            <Path
              d="M-18 356 C62 302 72 250 138 252 C214 254 218 166 292 132 C330 114 356 82 382 38"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.78"
              strokeWidth="13"
              strokeLinecap="round"
            />
            <Path
              d="M-18 356 C62 302 72 250 138 252 C214 254 218 166 292 132 C330 114 356 82 382 38"
              fill="none"
              stroke={dark ? '#7DD3FC' : '#0284C7'}
              strokeOpacity="0.82"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </Svg>
        </BlurTargetView>

        {/* 実ブラー。Android 11 以前では半透明面へフォールバックする。 */}
        <BlurView
          blurTarget={blurTarget}
          blurMethod="dimezisBlurViewSdk31Plus"
          blurReductionFactor={2.4}
          intensity={58}
          tint={dark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
          style={StyleSheet.absoluteFill}
        />

        {/* 明度適応と光の入り方を模したオーバーレイ。 */}
        <LinearGradient
          colors={
            dark
              ? [
                  'rgba(255, 255, 255, 0.20)',
                  'rgba(255, 255, 255, 0.05)',
                  'rgba(2, 6, 23, 0.24)',
                ]
              : [
                  'rgba(255, 255, 255, 0.52)',
                  'rgba(255, 255, 255, 0.16)',
                  'rgba(255, 255, 255, 0.04)',
                ]
          }
          locations={[0, 0.42, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />

        {/* 表面を一度だけ横切る反射光。 */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sheen,
            {
              opacity: sheenOpacity,
              transform: [{ translateX: sheenTranslateX }, { rotate: '18deg' }],
            },
          ]}
        >
          <LinearGradient
            colors={[
              'rgba(255, 255, 255, 0)',
              'rgba(255, 255, 255, 0.42)',
              'rgba(255, 255, 255, 0)',
            ]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        <View style={styles.content}>
          <View style={styles.header}>
            <View style={styles.headerText}>
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: rowFill,
                    borderColor: rowBorder,
                  },
                ]}
              >
                <Ionicons name="flask-outline" size={12} color={textColor} />
                <Text style={[styles.badgeText, { color: textColor }]}>
                  BETA · LIQUID GLASS
                </Text>
              </View>
              <Text style={[styles.title, { color: textColor }]}>試験的機能</Text>
              <Text style={[styles.subtitle, { color: secondaryColor }]}>
                正式版より先に試せる、新しい走りのための実験室です。
              </Text>
            </View>
            <View
              style={[
                styles.orb,
                {
                  backgroundColor: rowFill,
                  borderColor: rowBorder,
                },
              ]}
            >
              <Ionicons name="sparkles-outline" size={23} color={textColor} />
              <View style={styles.orbHighlight} />
            </View>
          </View>

          <View style={styles.items}>
            {items.map((item) => (
              <View
                key={item.key}
                style={[
                  styles.item,
                  {
                    backgroundColor: rowFill,
                    borderColor: rowBorder,
                  },
                ]}
              >
                <LinearGradient
                  colors={item.gradient}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.iconCapsule}
                >
                  <Ionicons name={item.icon} size={19} color="#FFFFFF" />
                  <View style={styles.iconHighlight} />
                </LinearGradient>
                <View style={styles.itemBody}>
                  <Text style={[styles.itemTitle, { color: textColor }]}>
                    {item.title}
                  </Text>
                  <Text
                    style={[styles.itemDescription, { color: secondaryColor }]}
                  >
                    {item.description}
                  </Text>
                </View>
                <AnimatedSwitch
                  value={item.value}
                  onValueChange={item.onChange}
                  accessibilityLabel={item.title}
                />
              </View>
            ))}
          </View>

          <Text style={[styles.footnote, { color: secondaryColor }]}>
            試験中のため、表示や電池消費が不安定な場合があります。
          </Text>
        </View>

        {/* 縁全体の細い反射と、上辺の強いスペキュラハイライト。 */}
        <View pointerEvents="none" style={styles.rim} />
        <LinearGradient
          colors={[
            'rgba(255, 255, 255, 0)',
            'rgba(255, 255, 255, 0.92)',
            'rgba(255, 255, 255, 0.18)',
            'rgba(255, 255, 255, 0)',
          ]}
          locations={[0, 0.28, 0.72, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={styles.topHighlight}
          pointerEvents="none"
        />
        <LinearGradient
          colors={[
            'rgba(255, 255, 255, 0.72)',
            'rgba(255, 255, 255, 0.08)',
            'rgba(255, 255, 255, 0)',
          ]}
          locations={[0, 0.45, 1]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.leftHighlight}
          pointerEvents="none"
        />
      </View>
    </FadeUpIn>
  );
}

const styles = StyleSheet.create({
  shell: {
    borderRadius: 32,
    overflow: 'hidden',
  },
  content: {
    padding: 20,
    gap: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
  },
  headerText: {
    flex: 1,
    gap: 8,
  },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  title: {
    fontSize: 27,
    lineHeight: 32,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  orb: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  orbHighlight: {
    position: 'absolute',
    top: 5,
    left: 9,
    width: 22,
    height: 11,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
    transform: [{ rotate: '-18deg' }],
  },
  items: {
    gap: 10,
  },
  item: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 23,
    borderWidth: 1,
  },
  iconCapsule: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  iconHighlight: {
    position: 'absolute',
    top: 4,
    left: 7,
    width: 17,
    height: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
    transform: [{ rotate: '-18deg' }],
  },
  itemBody: {
    flex: 1,
    gap: 2,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  itemDescription: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
  footnote: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  rim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 32,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.58)',
  },
  topHighlight: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    height: 1.5,
    borderRadius: 999,
  },
  leftHighlight: {
    position: 'absolute',
    top: 24,
    bottom: 24,
    left: 0,
    width: 1.5,
    borderRadius: 999,
  },
  sheen: {
    position: 'absolute',
    top: -90,
    bottom: -90,
    left: 0,
    width: 110,
  },
});
