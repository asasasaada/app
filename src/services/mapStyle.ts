import {
  MAP_STYLE_DARK_URL,
  MAP_STYLE_URL,
  MAPTILER_STYLE_DARK_URL,
  MAPTILER_STYLE_LIGHT_URL,
} from '../config';
import { fetchWithTimeout } from './http';

/** スタイル JSON の取得タイムアウト (ms)。 */
const STYLE_TIMEOUT_MS = 8000;

/** 地図の見た目。ライトとダークを切り替える。 */
export type MapStyleTheme = 'light' | 'dark';

/**
 * MapTiler APIキーがある場合は MapTiler (streets-v2 / streets-v2-dark) を優先し、
 * なければ OpenFreeMap (liberty / dark) にフォールバックする。
 *
 * MapTiler / OpenFreeMap のスタイルには建物レイヤーが 2 つ含まれる。
 * - `Building` (fill, 家枠 / 建物輪郭線): minzoom 13 / maxzoom 14〜15
 * - `Building 3D` (fill-extrusion, 押し出し): minzoom 14〜15 / maxzoom なし
 *
 * `tuneStyle` では 3D の押し出しを **丸ごと削除** して GPU の 3D 描画負荷を
 * ゼロにし、代わりに 2D の家枠 (fill) を `minzoom 14.5 / maxzoom 24` へ
 * 引き延ばして最大拡大まで表示し続ける (押し出しが担っていたズーム帯も
 * 家枠が消えない)。塗りは薄い (fill-opacity 0.3) ため、輪郭線の強調と
 * あわせてテーマ別の見た目に調整する。
 * 日本語名はスタイル取得後の `tuneStyle` で `name:ja` 優先に書き換えるため、
 * MapTiler / OpenFreeMap どちらでも同等に表示される。
 */
function resolveStyleUrl(theme: MapStyleTheme): string {
  if (theme === 'light') {
    return MAPTILER_STYLE_LIGHT_URL || MAP_STYLE_URL;
  }
  return MAPTILER_STYLE_DARK_URL || MAP_STYLE_DARK_URL;
}

/** 名前の表示に使う属性の優先順。日本語名を最優先にする。 */
const NAME_KEYS = ['name:ja', 'name:nonlatin', 'name', 'name:latin', 'name_en'] as const;

const NAME_KEY_SET = new Set<string>(NAME_KEYS);

/**
 * POI ラベルの表示開始ズーム。
 *
 * 原始スタイルは z15 / z16 / z17 からしか POI を出さないため、
 * 実際の街路地図ではラベルが出すぎて見づらい。
 * 1 段ずつ下げることで、ズーム 14〜15 でも周囲の場所が読める。
 */
const POI_MINZOOM: Record<string, number> = {
  poi_r1: 14,
  poi_r7: 15,
  poi_r20: 16,
};

/**
 * 建物 (家枠) レイヤーの表示開始ズーム。
 *
 * ある程度近づいてから一軒一軒の家枠を出す。広域表示のうちでは
 * 建物がノイズになるため、z14.5 未満では非表示にする。
 */
const BUILDING_MINZOOM = 14.5;

/**
 * 建物 (家枠) レイヤーの表示終了ズーム。
 *
 * MapTiler / OpenFreeMap は家枠を maxzoom 14〜15 で切って、それ以降を
 * 3D 押し出しに任せている。押し出しを廃止したあとも最大拡大まで
 * 表示し続けるため、制限を解除して z24 まで引き延ばす。
 */
const BUILDING_MAXZOOM = 24;

/**
 * 2D 建物 (家枠) の見た目 (テーマ別)。
 *
 * - **塗りの濃さ**: 元スタイルの家枠は `fill-opacity 0.3` と薄く、
 *   z15 以降の見た目を 3D 押し出しが担当する設計。押し出しを廃止して
 *   2D 完全統一するため、z14.5 で出始めて z15.5 で完全にくっきり
 *   なるよう補間する (ナビのズーム 17.5 前後と最大拡大では不透明)。
 * - **輪郭線 (境界線)**: 家の形が一軒一軒読めるよう、塗りより
 *   少しだけ濃い (ダークでは明るい) 色に強調する。
 *   `fill-outline-color` は追加レイヤー不要で GPU コストが増えない。
 */
/**
 * 2D 建物 (家枠) の見た目 (テーマ別)。
 *
 * Apple Maps / Google Maps 風の明るいウォームライトグレー。
 * 塗りは明るいウォームオフホワイト、縁取りは控えめなウォームグレーで、
 * 道路の白・緑の歩道ライン・青いルート線がくっきり映える。
 */
const BUILDING_APPEARANCE: Record<
  MapStyleTheme,
  { opacity: unknown; fill: string; outline: string }
> = {
  light: {
    opacity: ['interpolate', ['linear'], ['zoom'], 14.5, 0.8, 15.5, 1],
    fill: '#EFECE6',
    outline: '#DDD9D0',
  },
  dark: {
    opacity: ['interpolate', ['linear'], ['zoom'], 14.5, 0.8, 15.5, 1],
    fill: '#262B36',
    outline: '#333A48',
  },
};

/** POI ラベルの文字サイズ (ズーム別)。 */
const POI_TEXT_SIZE = [
  'interpolate',
  ['linear'],
  ['zoom'],
  13,
  11,
  15,
  12.5,
  17,
  14.5,
  19,
  16,
];

/** スタイル JSON のうち、扱う部分だけを緩く型付けする。 */
interface StyleLayer {
  id?: string;
  type?: string;
  source?: unknown;
  'source-layer'?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: unknown;
  layout?: Record<string, unknown>;
  paint?: Record<string, unknown>;
}

interface StyleDocument {
  layers?: StyleLayer[];
  [key: string]: unknown;
}

interface MapStyleBundle {
  /** MapLibre の `mapStyle` に渡すスタイル JSON 文字列。 */
  style: string;
  /** 日本語名表示に調整したレイヤーの ID (デバッグ用)。 */
  adjustedLayers: string[];
  /**
   * 道路 (transportation) のベクタータイルソースの ID。
   *
   * 歩道・自転車道の強調レイヤー (MapCanvas の実行時レイヤー) が、
   * スタイルに含まれるソースを参照するために使う。
   * MapTiler / OpenFreeMap どちらも `openmaptiles` だが、
   * スタイルから実測して取る (変わっても追従できるように)。
   */
  vectorSourceId: string;
  /**
   * ヒルシェード (陰影起伏) を差し込む位置 (beforeId)。
   *
   * 「ベース地形 (土地・緑地・水系) の上、道路・建物・ラベルの下」に
   * なるよう、**最初の道路系レイヤー** (OpenMapTiles の
   * `transportation` ソースレイヤー = road_ / highway_ / tunnel_ など)
   * の ID を実測して返す。
   *
   * 見つからなければ建物レイヤー → 最初のラベル (symbol) レイヤー →
   * null (末尾追加) の順にフォールバックする (どれも無くても
   * クラッシュしない)。実行時レイヤーはこの ID の直前に差し込まれる。
   */
  hillshadeBeforeLayerId: string | null;
  /**
   * スタイル内で最初のラベル (symbol) レイヤーの ID。
   *
   * 3D 建物 (fill-extrusion) の beforeId に使い、建物を
   * **すべてのテキスト / アイコンラベルより下** に置く。
   * これで 3D 建物が地名・施設ラベルに被らなくなる。
   * 見つからなければ null (末尾追加 = 従来どおり安全に動く)。
   */
  firstLabelLayerId: string | null;
}

/** 式の中に名前属性への参照があるか調べる。 */
function referencesNameKey(value: unknown): boolean {
  if (typeof value === 'string') return NAME_KEY_SET.has(value);
  if (Array.isArray(value)) return value.some(referencesNameKey);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(referencesNameKey);
  }
  return false;
}

/**
 * 日本語名を優先する `text-field` 式を作る。
 *
 * 原始スタイルは `concat(name:latin, "\n", name:nonlatin)` を使っており、
 * `name:latin` を持たない POI (セブンイレブンの店舗など) では
 * 式全体が null になって **ラベルごと描画されない**。
 *
 * `case` + `has` で「値がある属性」を順に選ぶことで、
 * 必ず日本語名が 1 つだけ出るようにしている。
 */
function buildJapaneseTextField(): unknown[] {
  const branches: unknown[] = ['case'];

  for (const key of NAME_KEYS) {
    branches.push(['all', ['has', key], ['!=', ['get', key], '']], ['get', key]);
  }

  // どの属性も無い場合は空文字 (ラベルを出さない)。
  branches.push('');

  return branches;
}

/**
 * スタイル JSON を日本語表示向けに調整する。
 *
 * - **3D 建物 (`fill-extrusion`) の削除** — 押し出し描画は GPU 負荷が高く、
 *   MapTiler 導入後に地図のスクロール・ズームが重くなる原因になる。
 *   レイヤーごと**丸ごと削除**して GPU の 3D 描画負荷をゼロにする。
 *   押し出しが担っていたズーム帯 (z15 以降) は、2D の家枠 (fill) を
 *   最大拡大まで引き延ばすことで建物が消えない (下の正規化を参照)。
 * - **建物レイヤーのズーム範囲の正規化** — 家枠 (建物ポリゴン・輪郭線) を
 *   `minzoom 14.5 / maxzoom 24` へそろえる。MapTiler は家枠を maxzoom 15 で
 *   切っているため、そのままでは拡大すると家枠が消えて見えた
 *   (近づいたら最大拡大まで表示し続け、離したら非表示にする)。
 *   塗りは薄い (fill-opacity 0.3) ため、テーマ別の濃さ + 輪郭線の強調も
 *   ここで行う。
 * - 名前を使うすべての symbol レイヤーの `text-field` を日本語名優先に変更
 * - POI レイヤーの表示開始ズームを 1 段下げる
 * - POI レイヤーの文字サイズ・フォント・縁取りを調整
 * - ダークテーマでは文字色を明るい色にして、背景と区別できるようにする
 */
function tuneStyle(
  style: StyleDocument,
  theme: MapStyleTheme = 'light',
): {
  style: StyleDocument;
  adjustedLayers: string[];
  hillshadeBeforeLayerId: string | null;
  firstLabelLayerId: string | null;
} {
  const layers = style.layers ?? [];
  const adjustedLayers: string[] = [];

  const isDark = theme === 'dark';
  const labelColor = isDark ? '#CBD5E1' : '#4A4A4A';
  const haloColor = isDark ? '#0F172A' : '#FFFFFF';

  for (const layer of layers) {
    // 3D 建物の押し出しは GPU 負荷が高いのでレイヤーごと削除する。
    // (家枠の 2D 表示は下の正規化処理が z15 以降も引き受ける)
    if (layer.type === 'fill-extrusion') continue;

    if (layer.type !== 'symbol') continue;

    const layout = layer.layout ?? {};
    const paint = layer.paint ?? {};

    if (!referencesNameKey(layout['text-field'])) continue;

    // 日本語名を優先する 1 行ラベルにする。
    layout['text-field'] = buildJapaneseTextField();

    // ダークスタイルは `text-transform: uppercase` で英字を大文字にするため、
    // そのままでは日本語地名与世界地図の印象が合わない。
    // ダークテーマでは大文字化をやめる。
    if (isDark && layout['text-transform']) {
      delete layout['text-transform'];
    }

    if (layer['source-layer'] === 'poi') {
      layout['text-size'] = POI_TEXT_SIZE;
      // 斜体の日本語は読みにくいので通常体にする。
      layout['text-font'] = ['Noto Sans Regular'];
      layout['text-max-width'] = 10;

      paint['text-color'] = labelColor;
      paint['text-halo-color'] = haloColor;
      paint['text-halo-width'] = 1.8;
      paint['text-halo-blur'] = 0.8;

      const explicit = layer.id ? POI_MINZOOM[layer.id] : undefined;
      if (explicit != null) {
        layer.minzoom = explicit;
      } else if (typeof layer.minzoom === 'number' && layer.minzoom > 0) {
        layer.minzoom = layer.minzoom - 1;
      }
    } else if (isDark) {
      // 道路名・地名などの symbol も、暗い背景では白い縁取りが必要になる。
      paint['text-color'] = labelColor;
      paint['text-halo-color'] = haloColor;
      paint['text-halo-width'] = 1.4;
      paint['text-halo-blur'] = 0.6;
    }

    layer.layout = layout;
    layer.paint = paint;
    adjustedLayers.push(layer.id ?? '(unknown)');
  }

  // 押し出し (fill-extrusion) を除いたレイヤーだけを残す。
  const keptLayers: StyleLayer[] = layers.filter(
    (layer) => layer.type !== 'fill-extrusion',
  );

  // 建物レイヤー (家枠) の表示ズーム範囲と見た目を統一する。
  // - z14.5 以上で一軒一軒の家枠を出す (z14.5 未満では非表示)
  // - MapTiler / OpenFreeMap は家枠を maxzoom 14〜15 で切っているため、
  //   そのままでは拡大すると家枠が消えて見えた。z24 (最大拡大) まで
  //   表示し続ける。
  // - 塗りは元スタイルでは fill-opacity 0.3 と薄い (3D 押し出しが
  //   見た目を担当する設計)。押し出しを廃止したため、テーマ別の
  //   濃さ + 輪郭線の強調に置き換えて 2D でも家の形が読めるようにする。
  const buildingAppearance = BUILDING_APPEARANCE[theme];
  for (const layer of keptLayers) {
    const sourceLayer = layer['source-layer'];
    if (sourceLayer !== 'building' && sourceLayer !== 'building-part') {
      continue;
    }

    const alreadyTuned =
      layer.minzoom === BUILDING_MINZOOM &&
      layer.maxzoom === BUILDING_MAXZOOM &&
      layer.paint?.['fill-color'] === buildingAppearance.fill &&
      layer.paint?.['fill-outline-color'] === buildingAppearance.outline;
    if (alreadyTuned) continue;

    if (layer.type === 'fill') {
      // 塗りと輪郭線をテーマ別の明るいトーンへ
      // (追加レイヤー不要で GPU コスト増なし)。
      layer.paint = {
        ...layer.paint,
        'fill-color': buildingAppearance.fill,
        'fill-opacity': buildingAppearance.opacity,
        'fill-outline-color': buildingAppearance.outline,
      };
    }

    layer.minzoom = BUILDING_MINZOOM;
    layer.maxzoom = BUILDING_MAXZOOM;
    adjustedLayers.push(
      `${layer.id ?? '(building)'} → 2D 強調 (minzoom ${BUILDING_MINZOOM} / maxzoom ${BUILDING_MAXZOOM})`,
    );
  }

  style.layers = keptLayers;

  // ヒルシェードの差し込み位置: 土地・水系の上、道路・建物・ラベルの下。
  // 最初の道路系 (transportation) レイヤーの直前に差し込む。
  const hillshadeBeforeLayerId =
    keptLayers.find((layer) => layer['source-layer'] === 'transportation')?.id ??
    keptLayers.find((layer) => layer['source-layer'] === 'building')?.id ??
    keptLayers.find((layer) => layer.type === 'symbol')?.id ??
    null;

  // 最初のラベル (symbol) レイヤー (3D 建物の beforeId 用)。
  // `label` / `poi` 系の ID も symbol 型に含まれるので型一致で十分。
  const firstLabelLayerId =
    keptLayers.find((layer) => layer.type === 'symbol')?.id ?? null;

  return { style, adjustedLayers, hillshadeBeforeLayerId, firstLabelLayerId };
}

/** 既定の道路ベクタータイルソース ID (スタイルから実測できなかったときの値)。 */
const DEFAULT_VECTOR_SOURCE_ID = 'openmaptiles';

/**
 * スタイル JSON から道路 (transportation) のソース ID を実測する。
 *
 * MapTiler / OpenFreeMap のどちらのスタイルでも
 * `transportation` ソースレイヤーを持つソースをそのまま使うことで、
 * 歩道・自転車道の強調レイヤーが確実に参照できるようにする。
 */
function resolveVectorSourceId(style: StyleDocument): string {
  for (const layer of style.layers ?? []) {
    if (layer['source-layer'] !== 'transportation') continue;
    const source = layer.source;
    if (typeof source === 'string' && source.length > 0) return source;
  }
  return DEFAULT_VECTOR_SOURCE_ID;
}

/** 取得済みのスタイルをキャッシュする (切り替え時の再取得を避ける)。 */
const styleCache = new Map<MapStyleTheme, MapStyleBundle>();

/**
 * 調整済みの地図スタイルを取得する。
 *
 * MapLibre v11 には実行時のスタイル変更 API がないため、
 * スタイル JSON を取得して書き換え、JSON 文字列として `mapStyle` に渡す。
 * ネイティブ側 (MLRNMapView.setReactMapStyle) が JSON 文字列を
 * 検出して `Style.Builder().fromJson()` に渡すので、書き換えが反映される。
 *
 * MapTiler APIキーがある場合は MapTiler (streets-v2 / streets-v2-dark) を優先し、
 * なければ OpenFreeMap (liberty / dark) にフォールバックする。
 */
export async function loadTunedMapStyle(
  theme: MapStyleTheme = 'light',
): Promise<MapStyleBundle> {
  const cached = styleCache.get(theme);
  if (cached) return cached;

  const styleUrl = resolveStyleUrl(theme);
  const response = await fetchWithTimeout(styleUrl, undefined, STYLE_TIMEOUT_MS);
  if (!response.ok) {
    throw new Error(`Map style error: ${response.status}`);
  }

  const json = await response.json();
  const { style, adjustedLayers, hillshadeBeforeLayerId, firstLabelLayerId } = tuneStyle(
    json as StyleDocument,
    theme,
  );

  const bundle: MapStyleBundle = {
    style: JSON.stringify(style),
    adjustedLayers,
    vectorSourceId: resolveVectorSourceId(style),
    hillshadeBeforeLayerId,
    firstLabelLayerId,
  };

  styleCache.set(theme, bundle);
  return bundle;
}
