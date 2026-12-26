import type { Coordinate, SearchResult } from '../types';
import { haversine } from '../utils/geo';
import { matchGenre, searchOverpassByGenre } from './overpass';
import { searchCategorySpots, searchPlacesHybrid } from './geocoding';
import { searchYahooLocalSpots } from './yahooLocalSearch';

/**
 * VeloMap ハイブリッド超ローカル検索エンジン (v2.1.0)。
 *
 * 3 つの検索源を **並列に走らせて統合** し、「今いる場所の本当に近い
 * スポット」を最優先で返す:
 *
 * 1. **Yahoo! ローカルサーチ** (Yahoo! Client ID 設定時): 現在地中心・
 *    距離順 (`sort=dist`)。チェーン店の支店名が最も正確。
 * 2. **OSM Overpass**: ジャンル辞書 (コンビニ / トイレ / 公園…) の
 *    半径検索 (`around:1500` → 見つからなければ `around:5000`)。
 *    Nominatim の全国検索ノイズ (他都道府県の同名チェーン) を出さない。
 * 3. **Photon (既存のジオコーダ)**: チェーン店名を展開して geocode。
 *
 * 統合時は **チェーン店略称のスマート展開** (ファミマ → ファミリーマート
 * など) を行い、汎用名 (「コンビニ」だけの店名) は近傍の Yahoo! 結果から
 * ブランド名・支店名を補完する。結果は **現在地からの直線距離の近い順**
 * に並べ、カテゴリ検索では 30km を超える遠方ノイズを除外する。
 */

/** チェーン店略称 → 正式ブランド名の展開辞書 (Yahoo! / Photon 併用)。 */
const CHAIN_EXPANSIONS: Record<string, string[]> = {
  コンビニ: ['ファミリーマート', 'ローソン', 'セブン-イレブン', 'ミニストップ'],
  ファミマ: ['ファミリーマート'],
  セブン: ['セブン-イレブン'],
  ローソン: ['ローソン', 'ローソンストア100'],
  マック: ['マクドナルド'],
  マクド: ['マクドナルド'],
  スタバ: ['スターバックス'],
  ドンキ: ['ドン・キホーテ', 'MEGAドン・キホーテ'],
  ミスド: ['ミスタードーナツ'],
  ココカラ: ['ココカラファイン'],
  ウエルシア: ['ウエルシア'],
  スーパー: ['イオン', 'マックスバリュ', 'ライフ', 'コープ', 'マルエツ'],
  カフェ: ['スターバックス', 'ドトール', 'コメダ珈琲', 'タリーズ'],
  ドラッグストア: ['マツモトキヨシ', 'ツルハ', 'ウエルシア', 'スギ薬局'],
  ホームセンター: ['カインズ', 'コーナン', 'DCM'],
  书店: ['蔦屋書店', 'ブックオフ'],
};

/** 汎用名だけの店名を補完する対象となる語 (住所・ブランドで具体化する)。 */
const GENERIC_STORE_NAMES = new Set([
  'コンビニ',
  'スーパー',
  'スーパーマーケット',
  'カフェ',
  'レストラン',
  'ドラッグストア',
  'ドラッグストアー',
  '薬局',
  '書店',
  'ホームセンター',
  '店',
]);

/** カテゴリ検索で許容する最大直線距離 (m)。これより遠いのはノイズ。 */
const NEARBY_MAX_METERS = 30_000;

/** Overpass で最初に試す半径 (m)。 */
const OVERPASS_FIRST_RADIUS_M = 1500;

/** Overpass で 1 回目で見つからなかったときの半径 (m)。 */
const OVERPASS_RETRY_RADIUS_M = 5000;

/** Yahoo! / Photon / Overpass で追加投げする展開語の上限。 */
const MAX_ENGINE_TERMS = 4;

/**
 * 検索語をチェーン店名へ展開する (元の語 + ブランド名 最大 4)。
 * 「コンビニ」「ファミマ」「スタバ」のような略称・カテゴリ語が
 * 正式店名で確実にヒットするようにする。
 */
export function expandedChainTerms(query: string): string[] {
  const compact = query.replace(/\s+/g, '');
  const tokens = query.split(/\s+/).filter(Boolean);
  const expansions = new Set<string>();
  for (const [key, targets] of Object.entries(CHAIN_EXPANSIONS)) {
    if (compact !== key && !tokens.includes(key)) continue;
    for (const target of targets) expansions.add(target);
  }
  return [query, ...[...expansions].slice(0, MAX_ENGINE_TERMS - 1)];
}

/** 住所・地名を直接検索しているように見える語か (遠方ヒットを許すかの判定)。 */
export function looksLikeAddressQuery(query: string): boolean {
  return /(都|道|府|県|市|区|町|村|郡|丁目|番地|駅$)/.test(query.trim());
}

/** 汎用名かどうか (ブランド補完の対象)。 */
function isGenericName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length === 0) return true;
  return GENERIC_STORE_NAMES.has(trimmed);
}

/**
 * 名前の重複判定用キー (空白・括弧・全半角ゆらぎを潰す)。
 * 「セブン-イレブン 仙台五橋店」と「セブンイレブン仙台五橋店」を同一視する。
 */
function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s\-ー―‐・（）()「」『』]/g, '')
    .trim();
}

/**
 * 複数の検索源の結果を統合する。
 *
 * - 座標・名前が同一の重複を除去
 * - 異なる検索源でも **50m 以内で名前が似ている** 結果は同一店舗とみなす
 *   (近い方 = 情報が新しい方を優先。Yahoo! の結果を先に渡すと
 *    ブランド・支店名つきの名前が採用される)
 * - 現在地からの直線距離を必ず再計算して近い順に並べ替える
 */
function mergeAndSort(
  groups: SearchResult[][],
  center: Coordinate,
  maxDistanceMeters: number,
): SearchResult[] {
  const collected: SearchResult[] = [];
  const seen = new Set<string>();

  // Yahoo! の結果を先に (ブランド・支店名が正確なため)。
  for (const group of groups) {
    for (const result of group) {
      const key = `${nameKey(result.name)}|${result.latitude.toFixed(4)}|${result.longitude.toFixed(4)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push({ ...result, distance: haversine(center, result) });
    }
  }

  // 近距離の似た名前 ( = 同一店舗の別ソース) を統合する。
  const merged: SearchResult[] = [];
  for (const result of collected) {
    const duplicate = merged.find((kept) => {
      if (kept.distance == null || result.distance == null) return false;
      if (Math.abs(kept.distance - result.distance) > 50) return false;
      const keptKey = nameKey(kept.name);
      const resultKey = nameKey(result.name);
      if (keptKey === resultKey) return true;
      // 片方が汎用名のときは「同一店舗」とみなして名前を具体化する。
      return isGenericName(keptKey) || isGenericName(resultKey);
    });
    if (duplicate == null) {
      merged.push(result);
      continue;
    }
    // 汎用名 → 具体名へ補完 (Yahoo! の支店名つきの名前を優先)。
    if (isGenericName(duplicate.name) && !isGenericName(result.name)) {
      duplicate.name = result.name;
    }
    if (duplicate.address == null || duplicate.address.length === 0) {
      duplicate.address = result.address;
    }
    if (duplicate.openingHours == null && result.openingHours != null) {
      duplicate.openingHours = result.openingHours;
    }
  }

  return merged
    .filter((result) => (result.distance ?? Infinity) <= maxDistanceMeters)
    .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
}

/**
 * ハイブリッド超ローカル検索 (カテゴリ・チェーン店・ジャンル語向け)。
 *
 * `query` は「コンビニ」「ファミマ」「トイレ」「スタバ」のような
 * カテゴリ語・略称を想定。Yahoo! (ID 設定時) + Overpass (半径 1500 →
 * 5000) + Photon を並列実行して統合し、**現在地からの近い順** で返す。
 *
 * 30km を超える遠方の結果は除外する (カテゴリ検索に遠方ヒットはノイズ)。
 */
export async function searchHybridLocalSpots(
  query: string,
  center: Coordinate,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const terms = expandedChainTerms(trimmed);
  const genre = matchGenre(trimmed);

  const yahooTask = (async () => {
    // 元の語 + ブランド名 1 件 (最大 2 リクエスト) を並列で。
    const queries = terms.slice(0, 2);
    const responses = await Promise.allSettled(
      queries.map((term) => searchYahooLocalSpots(term, center, signal)),
    );
    const collected: SearchResult[] = [];
    for (const response of responses) {
      if (response.status === 'fulfilled') collected.push(...response.value);
      else if (signal?.aborted) throw response.reason;
    }
    return collected;
  })();

  const overpassTask = (async () => {
    if (genre == null) return [] as SearchResult[];
    // まず 1500m。0 件なら 5000m に広げる (田舎のトイレ・駐輪場対策)。
    const first = await searchOverpassByGenre(
      genre,
      center,
      signal,
      OVERPASS_FIRST_RADIUS_M,
    ).catch(() => [] as SearchResult[]);
    if (first.length > 0 || signal?.aborted) return first;
    return searchOverpassByGenre(
      genre,
      center,
      signal,
      OVERPASS_RETRY_RADIUS_M,
    ).catch(() => [] as SearchResult[]);
  })();

  const photonTask = searchCategorySpots(trimmed, center, signal).catch(
    () => [] as SearchResult[],
  );

  const [yahoo, overpass, photon] = await Promise.all([
    yahooTask,
    overpassTask,
    photonTask,
  ]);

  return mergeAndSort([yahoo, overpass, photon], center, NEARBY_MAX_METERS);
}

/**
 * ハイブリッドフリーテキスト検索。
 *
 * 既存の Photon + 国土地理院 (`searchPlacesHybrid`) に **Yahoo! ローカル
 * サーチ (ID 設定時)** を並列に足して統合する。近い順に並べ替え、
 * 住所・地名を直接検索している語以外は 30km を超える遠方ヒットを
 * 除外する (他都道府県の同名チェーン店などの全国検索ノイズ対策)。
 */
export async function searchHybridFreeText(
  query: string,
  center: Coordinate | null | undefined,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const photonTask = searchPlacesHybrid(trimmed, center, { signal });
  const yahooTask =
    center != null
      ? searchYahooLocalSpots(trimmed, center, signal).catch(() => [] as SearchResult[])
      : Promise.resolve([] as SearchResult[]);

  const [photon, yahoo] = await Promise.all([photonTask, yahooTask]);
  if (center == null) return photon;

  // 住所・地名 (「○○市□□町」など) を直接検索しているときは遠方ヒットも
  // 残す (地図を移動しなくても目的地検索が成立するように)。
  const maxMeters = looksLikeAddressQuery(trimmed)
    ? Number.POSITIVE_INFINITY
    : NEARBY_MAX_METERS;
  return mergeAndSort([yahoo, photon], center, maxMeters);
}
