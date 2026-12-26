import React, { memo, useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/**
 * Apple Maps 風のドロップ型 (しずく型) ピン — 地図上の全ピンの共通描画。
 *
 * - **本体フォルム**: 上部が円形で下部へ滑らかに細くなるティアドロップ形。
 *   **最下端の先端 (針先) が正確に緯度経度を指す** (SVG の下端 = 先端)。
 *   Marker 側では `anchor="bottom"` (下端中央) を必ず設定すること。
 * - **立体感**: 本体の下にずらした半透明の影パスを重ね、白の極細フチ
 *   (`stroke #FFFFFF`) で輪郭をくっきりさせる。プラットフォームの
 *   影 API を使わないため、Android / Web で全く同じ見え方になる。
 * - **中央バッジ**: 頭部の円内に白い正円を置き、その中へ
 *   アイコン / 番号を重ねて表示する (`badge` に React ノードを渡す)。
 * - **接地アクセント**: `DropPinGround` を同じ座標に anchor="center"
 *   で重ねると、先端の地面に半透明の接地ドット (+ 選択時はパルス
 *   リング) が表示される。
 */

/** ピンのベース座標系 (幅 38 × 高さ 48・先端は (19, 47))。 */
const PIN_VIEW_WIDTH = 38;
const PIN_VIEW_HEIGHT = 48;
/** 頭部の円の中心 Y (ビュー座標系)。 */
const PIN_HEAD_CY = 15.2;
/** 頭部の円の半径 (ビュー座標系)。側面の接続点 (±13.5) と一致させる。 */
const PIN_HEAD_R = 13.5;

/** ピンの高さは幅に連動 (アスペクト比 38:48 を維持)。 */
function pinHeight(width: number): number {
  return (width * PIN_VIEW_HEIGHT) / PIN_VIEW_WIDTH;
}

/**
 * しずく型の本体パス (先端 → 左側面 → 頭部円弧 → 右側面 → 先端)。
 *
 * 側面のベジェ曲線は円弧の端点で**接線が鉛直**になるよう制御点を
 * 置いているため、円形の頭部から先端へ滑らか (連続) に細くなる。
 */
const PIN_BODY_PATH =
  `M19 47 ` +
  `C15.8 41.5 5.5 27.5 5.5 ${PIN_HEAD_CY} ` +
  `A${PIN_HEAD_R} ${PIN_HEAD_R} 0 0 1 ${PIN_VIEW_WIDTH - 5.5} ${PIN_HEAD_CY} ` +
  `C${PIN_VIEW_WIDTH - 5.5} 27.5 22.2 41.5 19 47 Z`;

/** 用途別のピン色 (MapCanvas と共通で使う)。 */
export const DROP_PIN_COLORS = {
  /** 目的地 (ゴール)。 */
  destination: '#FF3B30',
  /** 経由地 (立ち寄り・長押し追加地点)。v2.1.3 からオレンジ。 */
  waypoint: '#FF9500',
  /** 検索結果スポット。 */
  spot: '#007AFF',
} as const;

export interface DropPinProps {
  /** 本体の色。 */
  color: string;
  /** ピンの幅 (px)。高さは幅から自動計算される。 */
  width: number;
  /** 頭部の白い円の中に重ねる内容 (アイコン / 番号など)。 */
  badge?: React.ReactNode;
  /** ピン全体の不透明度 (未選択のスポットピンなど)。 */
  opacity?: number;
}

/**
 * しずく型ピンの本体。**必ず `anchor="bottom"` の Marker に入れて
 * 使う** (SVG の下端中央 = 先端 = 指定座標)。
 */
export const DropPin = memo(function DropPin({
  color,
  width,
  badge,
  opacity = 1,
}: DropPinProps): React.JSX.Element {
  const height = pinHeight(width);
  const scale = width / PIN_VIEW_WIDTH;

  // 頭部の白いバッジ (ビュー座標系 → 実ピクセルへ変換)。
  const badgeRadius = 8.6 * scale;
  const badgeCenterX = (PIN_VIEW_WIDTH / 2) * scale;
  const badgeCenterY = PIN_HEAD_CY * scale;

  return (
    <View
      pointerEvents="none"
      style={{
        width,
        height,
        opacity,
        // 影パスがはみ出しても切り取らない。
        overflow: 'visible',
      }}
    >
      <Svg width={width} height={height} viewBox={`0 0 ${PIN_VIEW_WIDTH} ${PIN_VIEW_HEIGHT}`}>
        {/* 柔らかいドロップシャドウ (本体を少しずらした半透明パス)。 */}
        <Path
          d={PIN_BODY_PATH}
          fill="rgba(15, 23, 42, 0.24)"
          transform="translate(0.9 2)"
        />
        {/* 本体 (白の極細フチ付き)。 */}
        <Path
          d={PIN_BODY_PATH}
          fill={color}
          stroke="#FFFFFF"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {/* 頭部の白い正円バッジ。 */}
        <Circle
          cx={PIN_VIEW_WIDTH / 2}
          cy={PIN_HEAD_CY}
          r={8.6}
          fill="#FFFFFF"
        />
      </Svg>
      {badge != null ? (
        <View
          pointerEvents="none"
          style={[
            styles.badge,
            {
              left: badgeCenterX - badgeRadius,
              top: badgeCenterY - badgeRadius,
              width: badgeRadius * 2,
              height: badgeRadius * 2,
              borderRadius: badgeRadius,
            },
          ]}
        >
          {badge}
        </View>
      ) : null}
    </View>
  );
});

export interface DropPinGroundProps {
  /** 接地ドットの色 (ピンの本体色とそろえる)。 */
  color: string;
  /** true のとき淡いパルスリングを表示する (選択中のピン)。 */
  selected?: boolean;
}

/**
 * ピンの先端 (地面) に置く接地アクセント。
 *
 * **必ず `anchor="center"` の Marker で同じ座標に重ねる** —
 * 中心がそのまま緯度経度に一致するため、先端が刺さっている位置に
 * 波紋が広がる。選択中は淡いパルスリングが波打つ。
 */
export const DropPinGround = memo(function DropPinGround({
  color,
  selected = false,
}: DropPinGroundProps): React.JSX.Element {
  const GROUND = 44;
  // Animated.Value は描画中に作らない (useState の初期化子で 1 度だけ)。
  const [pulse] = useState(() => new Animated.Value(0));

  // 選択中だけパルスをループさせる (拡大しながらフェードアウト)。
  useEffect(() => {
    if (!selected) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1400,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [selected, pulse]);

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.6] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] });

  return (
    <View style={{ width: GROUND, height: GROUND }} pointerEvents="none">
      <View style={[styles.groundFill, StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
        {selected ? (
          <Animated.View
            style={[
              styles.groundRing,
              {
                borderColor: color,
                transform: [{ scale: ringScale }],
                opacity: ringOpacity,
              },
            ]}
          />
        ) : null}
        {/* 半透明の接地ドット (常に表示)。 */}
        <View style={[styles.groundDot, { backgroundColor: color }]} />
      </View>
    </View>
  );
});

/**
 * 番号バッジの中身 (経由地・スポットピン用)。
 *
 * 等幅 (tabular-nums) 太字で「1」「2」…を表示する。
 */
export function DropPinNumber({
  number,
  color,
  size,
}: {
  /** 表示する番号 (1 始まり)。 */
  number: number;
  /** 数字の色 (白いバッジの上に載る)。 */
  color: string;
  /** ピンの幅 (フォントサイズの基準)。 */
  size: number;
}): React.JSX.Element {
  return (
    <Text
      style={{
        color,
        fontSize: Math.max(10, Math.round(size * 0.34)),
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
        // Android でテキストが縦にずれるのを防ぐ。
        lineHeight: undefined,
        includeFontPadding: false,
        textAlign: 'center',
      }}
    >
      {number}
    </Text>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  groundFill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  groundDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    opacity: 0.4,
  },
  groundRing: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2.5,
    opacity: 0.55,
  },
});
