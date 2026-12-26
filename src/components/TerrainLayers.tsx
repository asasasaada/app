import {
  Layer,
  RasterDEMSource,
} from '@maplibre/maplibre-react-native';
import type { HillshadeLayerSpecification } from '@maplibre/maplibre-gl-style-spec';
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { useLocationStore } from '../store/useLocationStore';
import { computeSunPosition, type SunPosition } from '../utils/sunPosition';

/**
 * 3D 地形起伏 (テレイン) ＆ リアルタイム太陽光・陰影 (ヒルシェード)。
 *
 * - 無料公開の標高 DEM タイル (AWS Terrain Tiles / Terrarium 形式) から
 *   山や谷の陰影を描く (`HillshadeLayer` 相当の `type="hillshade"` レイヤー)。
 * - 光の表情は **現在地と現在時刻から計算した太陽高度角** を 1 分ごとに
 *   反映する。朝焼け・西日 (高度 10° 未満) は暖色ハイライト + 濃い影、
 *   日中は明るい中立トーン、夜間 (`isNight`) は月明かり風のクールトーン。
 *   ⚠️ Android ネイティブが `hillshade-illumination-direction` (number) で
 *   クラッシュするため、方向キーは使わず色彩だけで表現する。
 * - **3D 立体隆起** は Web 版のみ有効 (maplibre-gl の `map.setTerrain`)。
 *   ネイティブ版の maplibre-react-native は地形 API を公開していないため、
 *   陰影だけで立体感を出す (安全なフォールバック)。
 *
 * このコンポーネントは太陽位置の再計算 (1 分ごと) で自分だけが
 * 再レンダリングされるよう独立していて、地図本体には影響しない。
 */

/** Terrarium 形式の無料公開標高タイル (AWS Open Data)。 */
const TERRARIUM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];

/** 標高タイルのピクセルサイズ (Terrarium は 256)。 */
const DEM_TILE_SIZE = 256;

/** 元タイルの最大ズーム。 */
const DEM_MAXZOOM = 15;

/** 3D 立体隆起の強さ (Web 版のみ)。 */
const TERRAIN_EXAGGERATION = 1.3;

/** Web 版か (3D 立体隆起は Web のみ対応するための分岐定数)。 */
const IS_WEB = Platform.OS === 'web';

/** 太陽位置の再計算間隔 (ms)。方位角の移動は 1 分で約 0.25° なので十分。 */
const SUN_REFRESH_MS = 60 * 1000;

/** 位置の量子化幅 (度)。0.5° ≈ 55km — 太陽位置には十分な粒度。 */
const LOCATION_BUCKET_DEG = 0.5;

/** Web 版専用の terrain prop (モジュール定数にして再レンダー対象外に)。 */
const TERRAIN_PROP = { exaggeration: TERRAIN_EXAGGERATION } as const;

/** 太陽位置が取れないときのフォールバック座標 (東京駅)。 */
const FALLBACK_LAT = 35.6812;
const FALLBACK_LNG = 139.7671;

/**
 * 3D 地形・太陽影レイヤー群。
 *
 * 地図のベースレイヤーの上・ラベルの下に差し込む (`beforeId`)。
 */
export const TerrainLayers = memo(function TerrainLayers({
  enabled,
  beforeId,
  isDark,
}: {
  /** 「3D地形起伏・太陽影」設定 (OFF なら何も描かない)。 */
  enabled: boolean;
  /** ヒルシェードを差し込む位置 (最初のラベルレイヤーの ID)。 */
  beforeId: string | null;
  /** ダークテーマか (陰影の色を反転させる)。 */
  isDark: boolean;
}): React.JSX.Element | null {
  // 現在地は 0.5° 単位でのみ購読する (太陽位置には十分で、
  // GPS 更新のたびに再レンダリングしない)。
  const latBucket = useLocationStore((state) =>
    state.position != null
      ? Math.round(state.position.latitude / LOCATION_BUCKET_DEG) * LOCATION_BUCKET_DEG
      : null,
  );
  const lngBucket = useLocationStore((state) =>
    state.position != null
      ? Math.round(state.position.longitude / LOCATION_BUCKET_DEG) * LOCATION_BUCKET_DEG
      : null,
  );

  /** 太陽位置 (初回は現在時刻・現在地 or 東京で計算)。 */
  const [sun, setSun] = useState<SunPosition>(() =>
    computeSunPosition(latBucket ?? FALLBACK_LAT, lngBucket ?? FALLBACK_LNG),
  );

  // 太陽位置の再計算 (現在地が変わった直後 + 1 分ごと)。
  // setState は interval / マイクロタスク内 (effect 本体の同期実行ではない)。
  useEffect(() => {
    let cancelled = false;
    const latitude = latBucket ?? FALLBACK_LAT;
    const longitude = lngBucket ?? FALLBACK_LNG;
    // 初回位置確定時に 1 回だけ再計算 (マイクロタスクへ逃がす)。
    void Promise.resolve().then(() => {
      if (!cancelled) setSun(computeSunPosition(latitude, longitude));
    });
    const timer = setInterval(() => {
      if (!cancelled) setSun(computeSunPosition(latitude, longitude));
    }, SUN_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [latBucket, lngBucket]);

  /**
   * ヒルシェードの見た目。
   *
   * ⚠️ Android ネイティブ実装 (MLRNStyleFactory.setHillshadeIlluminationDirection)
   * は `hillshade-illumination-direction` に単一の number を渡すと
   * UnexpectedNativeTypeException でクラッシュするため、このキーは**使わない**。
   *
   * 代わりに太陽高度角 (時間帯) に応じた色彩で光の表情を表現する:
   *
   * - ゴールデンアワー (高度 0〜10°): 暖色ハイライト + 濃い影で
   *   朝焼け・西日のドラマチックな光。
   * - 日中 (高度 10° 以上): 明るく中立なハイライト、こげ茶の影。
   * - 夜間 (isNight): 月明かり風の青紺のクールトーン、陰影も控えめ。
   */
  const hillshadePaint = useMemo<HillshadeLayerSpecification['paint']>(() => {
    if (sun.isNight) {
      return {
        'hillshade-exaggeration': 0.28,
        'hillshade-shadow-color': isDark ? '#0B1120' : '#1B2540',
        'hillshade-highlight-color': isDark ? '#24314F' : '#33415E',
        'hillshade-accent-color': isDark ? '#16203A' : '#253052',
      };
    }
    // 太陽が地平線近く (朝焼け・西日) のときだけ暖色に傾ける。
    const goldenHour = sun.altitude < 10;
    if (goldenHour) {
      return {
        'hillshade-exaggeration': 0.45,
        'hillshade-shadow-color': isDark ? '#0E1524' : '#443A2D',
        'hillshade-highlight-color': isDark ? '#8A6A45' : '#FFD9A3',
        'hillshade-accent-color': isDark ? '#5C4630' : '#B98A4E',
      };
    }
    return {
      'hillshade-exaggeration': isDark ? 0.35 : 0.42,
      'hillshade-shadow-color': isDark ? '#141D30' : '#6B6154',
      'hillshade-highlight-color': isDark ? '#3D4E70' : '#FFFAF0',
      'hillshade-accent-color': isDark ? '#334155' : '#78716C',
    };
  }, [sun.isNight, sun.altitude, isDark]);

  if (!enabled) return null;

  return (
    <>
      {/*
        標高 DEM ソース (Terrarium 形式・AWS Open Data・無料・キー不要)。
        Web 版のみ `terrain` prop で立体隆起 (map.setTerrain, 1.3 倍) を有効化。
        ネイティブ版は地形 API が無いため陰影だけで立体感を出す。
      */}
      <RasterDEMSource
        id="terrain-dem"
        tiles={TERRARIUM_TILES}
        tileSize={DEM_TILE_SIZE}
        encoding="terrarium"
        maxzoom={DEM_MAXZOOM}
        // `terrain` は Web shim 独自の prop (ネイティブ型には無いため
        // spread で渡す — ネイティブでは IS_WEB = false で渡らない)。
        {...(IS_WEB ? { terrain: TERRAIN_PROP } : {})}
      >
        {/*
          陰影起伏 (ヒルシェード)。beforeId でラベル (道路名・建物名) の
          下に差し込むので、地名やアイコンは陰影の上にくっきり残る。
        */}
        <Layer
          id="terrain-hillshade"
          type="hillshade"
          source="terrain-dem"
          beforeId={beforeId ?? undefined}
          paint={hillshadePaint}
        />
      </RasterDEMSource>
    </>
  );
});
