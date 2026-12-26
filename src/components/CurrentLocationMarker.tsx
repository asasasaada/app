import { Marker } from '@maplibre/maplibre-react-native';
import React, { memo, useSyncExternalStore } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { CURRENT_LOCATION_MARKER } from '../config';
import {
  getCameraHeading,
  subscribeCameraHeading,
} from '../utils/cameraHeading';
import { getSmoothPosition, subscribeSmoothPosition } from '../utils/smoothPosition';

/**
 * 現在地アイコンの画像。
 *
 * `scripts/generate_location_icons.py` (Python + Pillow) が生成した
 * 4 倍描画 → LANCZOS 縮小の透過 PNG。
 *
 * `require` はMetro が静的解析して解決するため、
 * パス文字列を必ずリテラルで書く必要がある
 * (変数経由で渡すとバンドラが画像として解決できない)。
 * 対応するパス定義は `CURRENT_LOCATION_MARKER` (src/config.ts) にも載せてある。
 */
const USER_DOT_IMAGE = require('../../assets/images/user-dot.png');
const USER_BEAM_IMAGE = require('../../assets/images/user-beam.png');
const NAV_ARROW_IMAGE = require('../../assets/images/nav-arrow.png');

/**
 * 現在地アイコンの見た目。
 *
 * - `normal`: ルート案内していないとき (ホーム・検索など)
 * - `navigating`: ルート案内中 (実走行・デモ走行)
 */
export type CurrentLocationMarkerVariant = 'normal' | 'navigating';

interface CurrentLocationMarkerProps {
  /** 経度。 */
  longitude: number;
  /** 緯度。 */
  latitude: number;
  /**
   * 進行方向 (degrees, 0 = 北)。
   *
   * 通常時は端末のコンパス (deviceHeading)、
   * ルート案内中はルート線の先へ向かう向き (routeBearing) を渡す。
   */
  bearing: number;
  /**
   * 地図の回転角 (degrees, 0 = 北)。
   *
   * 地図が `mapHeading` だけ回転しているとき、
   * 画面上の矢印は `bearing - mapHeading` だけ回さないと
   * 実際の進行方向とずれてしまう。
   */
  mapHeading?: number;
  /** 見た目のパターン。 */
  variant: CurrentLocationMarkerVariant;
}

/**
 * 現在地マーカー。
 *
 * 2 つのパターンを持ち、ルート案内の有無で自動的に切り替わる。
 *
 * - 通常時: 背面に `user-beam.png` (96px の扇形ビーム) + 前面に `user-dot.png` (42px)
 * - ルート案内中: `nav-arrow.png` (42px の白丸 + 青い矢じり)
 *
 * どちらも進行方向 (bearing) に合わせて回転するが、
 * 地図の回転角 (`mapHeading`) を差し引いて **画面上** の向きに直す。
 * マーカーはルート線や他のピンより前面に出すため `zIndex` を明示する。
 *
 * なお `zIndex` は props ではなく `style` 経由で渡す。
 * MapLibre の `Marker` は v11.5.2 の時点で `zIndex` を props の型に
 * 宣言していないが、ネイティブ実装 (iOS は `layer.zPosition`、
 * Android は `translationZ`) はどちらも対応している。
 * React Native は `style` の中身(props と同じ有效期)を
 * ネイティブ側のトップレベル props に平坦化するため、
 * `style` 経由で渡せばネイティブに確実に届き、
 * ルート線・ルート候補ピン・バッジより前面に描画される。
 */
export const CurrentLocationMarker = memo(function CurrentLocationMarker({
  longitude,
  latitude,
  bearing,
  mapHeading = 0,
  variant,
}: CurrentLocationMarkerProps): React.JSX.Element {
  return (
    <Marker
      lngLat={[longitude, latitude]}
      anchor="center"
      style={{ zIndex: CURRENT_LOCATION_MARKER.zIndex }}
    >
      {variant === 'navigating' ? (
        <NavigatingArrow bearing={bearing} mapHeading={mapHeading} />
      ) : (
        <NormalArrow bearing={bearing} mapHeading={mapHeading} />
      )}
    </Marker>
  );
});

/**
 * 滑らかに補間された現在地マーカー。
 *
 * GPS の更新 (1 秒ごと) をそのまま描画すると、自車アイコンが
 * 1 秒おきにカクッと飛ぶ。ここでは補間エンジンからの通知を受けて
 * 60fps で位置を更新する。
 *
 * 地図全体ではなくこの小さな要素だけが再描画されるよう、
 * 購読 (`useSyncExternalStore`) はこのコンポーネントの中で行う。
 * 地図の回転角もかつては親 (`MapCanvas`) の state で持っていたが、
 * それだとカメラを回すたびに全画面地図が再レンダリングされて
 * 指の操作に引っかかるため、親の state ではなく
 * `utils/cameraHeading` の外部ストアを直接購読する
 * (親は再レンダリングされず、この小さなマーカーだけが動く)。
 */
export const SmoothedCurrentLocationMarker = memo(
  function SmoothedCurrentLocationMarker({
    variant,
  }: {
    variant: CurrentLocationMarkerVariant;
  }): React.JSX.Element {
    const position = useSyncExternalStore(subscribeSmoothPosition, getSmoothPosition);
    /** 地図の回転角 (degrees, 0 = 北)。カメラが動いているあいだ毎フレーム更新される。 */
    const mapHeading = useSyncExternalStore(subscribeCameraHeading, getCameraHeading);

    return (
      <CurrentLocationMarker
        longitude={position.coordinate.longitude}
        latitude={position.coordinate.latitude}
        bearing={position.bearing}
        mapHeading={mapHeading}
        variant={variant}
      />
    );
  },
);

/**
 * 通常時の現在地アイコン。
 *
 * 背面: `user-beam.png` (96px) — 扇形の光が進行方向へ伸びる。
 *       回転角は `bearing - mapHeading` (画面上の進行方向)。
 * 前面: `user-dot.png` (42px) — 回転しない (どの方向を向いていても同じ円)。
 *
 * `Ionicons` の `navigate` は初期状態で右上 (45 度) を向いているため、
 * 静止時 (heading = 0) に真上を向かせるには `-45deg` の補正が必要だが、
 * PNG 版は回転しないドットなので補正は不要。
 */
const NormalArrow = memo(function NormalArrow({
  bearing,
  mapHeading,
}: {
  bearing: number;
  mapHeading: number;
}): React.JSX.Element {
  return (
    <View style={styles.normalWrapper} pointerEvents="none">
      {/* 背面: 進行方向へ伸びる扇形ビーム。画面上の向きに回転する。 */}
      <Image
        source={USER_BEAM_IMAGE}
        style={[
          styles.userBeam,
          { transform: [{ rotate: `${bearing - mapHeading}deg` }] },
        ]}
        resizeMode="contain"
      />

      {/* 前面: 中心ドット (回転しない)。 */}
      <Image
        source={USER_DOT_IMAGE}
        style={styles.userDot}
        resizeMode="contain"
      />
    </View>
  );
});

/**
 * ルート案内中の現在地アイコン。
 *
 * 外側: React Native 標準 `View` で描く **直径 42px の純白の円形台座**
 * (`borderRadius: 21` + ドロップシャドウ + 極細グレー枠線)。
 * 画像に台座を含めないため、**縦横比が歪まない**。
 *
 * 内側: `nav-arrow.png` (青い矢じりだけの透過 PNG) を
 * **正方形 24×24** (`resizeMode: 'contain'`) で中央に配置。
 * 回転は矢じりのコンテナだけにかけ、白い台座は回さない
 * (円なので回しても見た目は変わらないが、枠線の AA が動くのを防ぐ)。
 *
 * 回転角は `routeBearing - mapCameraHeading`。
 * ヘディングアップで地図が進行方向へ回転しているときは
 * 地図側の回転を打ち消して、矢じりが画面上で
 * 常にルート線の先 (真上) を向くようにするため。
 */
const NavigatingArrow = memo(function NavigatingArrow({
  bearing,
  mapHeading,
}: {
  bearing: number;
  mapHeading: number;
}): React.JSX.Element {
  return (
    <View style={styles.navigatingWrapper} pointerEvents="none">
      {/* 外側: 純白の円形台座 (回転しない)。 */}
      <View style={styles.navBase}>
        {/* 内側: 矢じりだけを回転させる。 */}
        <View
          style={[
            styles.navArrowRotator,
            // 画面上の進行方向 = ルート方位 - 地図の回転角
            { transform: [{ rotate: `${bearing - mapHeading}deg` }] },
          ]}
        >
          <Image
            source={NAV_ARROW_IMAGE}
            style={styles.navArrowImage}
            resizeMode="contain"
          />
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  // 通常時 -------------------------------------------------------
  normalWrapper: {
    width: 96,
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** 扇形ビーム (背面)。中心をドットの位置に合わせる。 */
  userBeam: {
    position: 'absolute',
    width: 96,
    height: 96,
  },
  /** 中心ドット (前面)。回転しない。 */
  userDot: {
    width: 42,
    height: 42,
  },

  // ルート案内中 -------------------------------------------------
  navigatingWrapper: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /**
   * 純白の円形台座 (直径 42px)。
   *
   * 画像ではなく `View` で描くことで、どの端末密度でも
   * 正確な円 (歪みなし) になり、シャドウと枠線も確実に出る。
   */
  navBase: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(15, 23, 42, 0.08)',
    shadowColor: '#0A2540',
    shadowOpacity: 0.25,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  /** 矢じりを載せる回転コンテナ (正方形を保つ)。 */
  navArrowRotator: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** 青い矢じりの透過 PNG (正方形・contain で歪みなし)。 */
  navArrowImage: {
    width: 24,
    height: 24,
  },
});
