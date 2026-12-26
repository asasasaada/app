import {
  ALONG_ROUTE_FETCH_RADIUS_M,
  ALONG_ROUTE_RADIUS_M,
  MIN_QUERY_LENGTH,
  PHOTON_ENDPOINT,
  SPOT_RESULT_LIMIT,
} from '../config';
import type { Coordinate, SearchResult } from '../types';
import { categoryInfoForValue } from '../utils/placeCategories';
import { joinAddressParts } from '../utils/format';
import {
  cumulativeDistances,
  haversine,
  projectOntoPolyline,
  sortByDistance,
} from '../utils/geo';
import { enrichAddresses, gsiForwardSearch } from './addresses';
import { fetchWithTimeout } from './http';
import { matchGenre, searchOverpassByGenre } from './overpass';

/** Photon への待ち上限 (ms)。 */
const PHOTON_TIMEOUT_MS = 5000;

/** テキスト検索で返す候補の上限件数。 */
const SEARCH_RESULT_LIMIT = 20;

/** この距離を超える結果は「遠方のノイズ」として除外する (m)。 */
const MAX_RESULT_DISTANCE_M = 50000;

/** この距離以内の座標重複は同じ場所とみなして統合する (m)。 */
const DUPLICATE_DISTANCE_M = 50;

/**
 * 検索のオプション。
 */
export interface SearchOptions {
  /**
   * 住所が 1 件補完されたときの通知。
   *
   * 確定結果を表示した**後**に、住所の無い行だけ
   * バックグラウンドで逆ジオコーディングし、1 行ずつ差し替える
   * (行の追加・削除はなく、リスト全体の入れ替えも起こらない)。
   */
  onAddress?: (result: SearchResult) => void;
  /** 検索を打ち切るためのシグナル。タイムアウトや入力変更で中止する。 */
  signal?: AbortSignal;
}

/** 検索語とパラメータを URL エンコード済みクエリ文字列にする。 */
function buildQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

/** 緯度経度を小数点以下 6 桁に丸める (クエリ文字列を短くするため)。 */
function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

// ===========================================================================
// Photon (メインエンジン)
// ===========================================================================

/** Photon のレスポンスを内部形式に正規化する。 */
function normalizePhoton(features: any[]): SearchResult[] {
  const results: SearchResult[] = [];

  for (const feature of features ?? []) {
    const props = feature?.properties ?? {};
    const coords = feature?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    const longitude = Number(coords[0]);
    const latitude = Number(coords[1]);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue;

    const name = (props.name || props.street || props.housenumber || '').toString().trim();
    if (!name) continue;

    const address = joinAddressParts([
      props.state,
      props.city,
      props.district,
      props.locality,
      props.street,
      props.housenumber,
    ]);

    const kind = props.osm_value?.toString();

    results.push({
      id: `photon:${props.osm_type ?? ''}:${props.osm_id ?? ''}:${props.osm_key ?? ''}:${latitude},${longitude}`,
      name,
      address: address || props.country || '',
      latitude,
      longitude,
      kind,
      // 日本語のカテゴリ名 (詳細画面の「カテゴリ • 距離」表示用)。
      categoryLabel: categoryInfoForValue(kind)?.label,
    });
  }

  return results;
}

/**
 * Photon で検索する。
 *
 * リクエストパラメータは標準の **`q` / `lat` / `lon` / `limit` のみ**
 * (非標準パラメータは 400 の原因になるため絶対に使わない)。
 * `lat` / `lon` は現在地を渡す Location Bias で、
 * 現在地に近い候補を優先的に返してもらう。
 */
async function searchPhoton(
  query: string,
  center: Coordinate | null,
  signal?: AbortSignal,
  options: { limit?: number } = {},
): Promise<SearchResult[]> {
  const params: Record<string, string> = {
    q: query,
    limit: String(options.limit ?? 20),
  };

  if (center) {
    params.lat = String(round6(center.latitude));
    params.lon = String(round6(center.longitude));
  }

  const url = `${PHOTON_ENDPOINT}?${buildQueryString(params)}`;
  const response = await fetchWithTimeout(url, undefined, PHOTON_TIMEOUT_MS, signal);
  if (!response.ok) {
    throw new Error(`Photon API error: ${response.status}`);
  }
  const json = await response.json();
  return normalizePhoton(json?.features ?? []);
}

// ===========================================================================
// 辞書展開 (カテゴリ語・略称 → 代表的な検索語)
// ===========================================================================

/**
 * カテゴリ語・略称 → **代表的な検索語** の展開表。
 *
 * 一般名詞 (「コンビニ」) や略称 (「ファミマ」「ゲーセン」) は
 * Photon の店名検索にそのまま引っかからないため、マッチしたときだけ
 * **最大 4 つの代表的な検索語**へ展開して並列検索する。
 * それ以外の語 (店名・住所など) は展開せず 1 クエリで送る。
 *
 * キーは**完全一致** (クエリ全体, または空白区切りトークンのどれか) でのみ
 * 判定する。「東京駅」が「駅」展開に誤爆しないように部分一致は使わない。
 */
const SEARCH_TERM_EXPANSIONS: Record<string, string[]> = {
  コンビニ: ['ファミリーマート', 'ローソン', 'セブン-イレブン', 'ミニストップ'],
  ファミマ: ['ファミリーマート'],
  セブン: ['セブン-イレブン'],
  ゲーセン: ['ラウンドワン', 'GiGO', 'タイトーステーション', 'ナムコ'],
  ゲームセンター: ['ラウンドワン', 'GiGO', 'タイトーステーション', 'ナムコ'],
  スーパー: ['サニーマート', 'サニーアクシス', 'イオン', 'フジ'],
  'スーパー・買い物': ['サニーマート', 'サニーアクシス', 'イオン', 'フジ'],
  カフェ: ['スターバックス', 'コメダ珈琲', 'ドトール', 'カフェ'],
  'カフェ・喫茶': ['スターバックス', 'コメダ珈琲', 'ドトール', 'カフェ'],
  ドラッグストア: ['ツルハドラッグ', 'コスモス', 'よどや', 'マツモトキヨシ'],
  レストラン: ['マクドナルド', 'すき家', 'ガスト', 'スシロー'],
  'レストラン・食事': ['マクドナルド', 'すき家', 'ガスト', 'スシロー'],
  駅: ['駅', 'バスターミナル'],
  '駅・バス停': ['駅', 'バスターミナル'],
  公園: ['公園'],
  トイレ: ['公衆トイレ', '道の駅', '公園'],
  サニー: ['サニーアクシス', 'サニーマート'],
};

/** 1 クエリあたりに投げてよい検索語の上限 (元の語 + 辞書展開 最大 4)。 */
const MAX_SEARCH_QUERIES = 5;

/**
 * クエリを検索語へ展開する。
 *
 * 辞書に一致したときだけ `[元の語, ...展開語 (最大 4)]` を返す。
 * 一致しないときは `[元の語]` の 1 件のみ (余計なリクエストを出さない)。
 */
function expandedSearchTerms(query: string): string[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const compact = trimmed.replace(/\s+/g, '');
  const tokens = trimmed.split(/\s+/).filter(Boolean);

  const expansions = new Set<string>();
  for (const [key, targets] of Object.entries(SEARCH_TERM_EXPANSIONS)) {
    if (compact !== key && !tokens.includes(key)) continue;
    for (const target of targets) expansions.add(target);
  }

  return [trimmed, ...[...expansions].slice(0, 4)];
}

// ===========================================================================
// 統合・ソート (超軽量)
// ===========================================================================

/** 同じ座標・同じ名前の重複を除去する。 */
function dedupe(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  const out: SearchResult[] = [];

  for (const result of results) {
    const key = `${result.name}|${result.latitude.toFixed(5)}|${result.longitude.toFixed(5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(result);
  }

  return out;
}

/** 名前の空白・記号を取り除いて比較するための文字列。 */
function compactName(name: string): string {
  return name.replace(/[\s\-ー–—·・･'’"./、,]/g, '');
}

/** 正規化した名称同士が「類似」か (片方にもう片方が含まれる / 完全一致)。 */
function namesSimilar(a: string, b: string): boolean {
  const na = compactName(a).toLowerCase();
  const nb = compactName(b).toLowerCase();
  if (na.length === 0 || nb.length === 0) return false;
  if (na === nb) return true;
  // 「セブンイレブン」↔「セブンイレブン 池上店」のような包含関係を統合する。
  return na.includes(nb) || nb.includes(na);
}

/** 結果の情報量 (多いほど採用する)。 */
function richnessOf(result: SearchResult): number {
  return (
    (result.address ? 1 : 0) +
    (result.openingHours || result.hoursDisplay ? 1 : 0) +
    (result.phone ? 1 : 0) +
    (result.categoryLabel || result.kind ? 1 : 0)
  );
}

/**
 * **座標重複 (50m 以内) を除外**して統合する。
 *
 * 50m 以内で名称が類似する結果は同じ場所とみなし、
 * 住所・営業時間など情報の多いほうを採用する。
 * 店舗名は支店名を含む**長いほう**を採用する
 * (「ローソン」と「ローソン 港南台店」の統合で支店名を落とさない)。
 */
function mergeNearbyDuplicates(results: SearchResult[]): SearchResult[] {
  const merged: SearchResult[] = [];

  for (const candidate of results) {
    const point = { latitude: candidate.latitude, longitude: candidate.longitude };
    const hit = merged.find((existing) => {
      const distance = haversine(
        { latitude: existing.latitude, longitude: existing.longitude },
        point,
      );
      if (distance > DUPLICATE_DISTANCE_M) return false;
      return namesSimilar(existing.name, candidate.name);
    });

    if (!hit) {
      merged.push(candidate);
      continue;
    }

    // 情報の多いほうを残す (id は既存を維持してリストの入れ替えを防ぐ)。
    if (richnessOf(candidate) > richnessOf(hit)) {
      const keepId = hit.id;
      Object.assign(hit, candidate, { id: keepId });
    }
    if (candidate.name.length > hit.name.length) {
      hit.name = candidate.name;
    }
  }

  return merged;
}

/**
 * 検索結果の後処理 (重複統合 → 遠方除外 → **現在地からの近い順** → 上位抽出)。
 *
 * - 座標重複 (50m 以内 + 名称類似) は 1 件に統合する。
 * - **現在地 (未取得時は呼び出し側が渡した地図中心) から 50km を超える
 *   遠方の結果は除外する**。ただし全部が遠方のとき (遠方の目的地を
 *   検索したケース) は 0 件にせずそのまま残す。
 * - 残りを**直線距離の近い順**で並べ替える。
 *
 * 住所の無い行は、返した**後**にバックグラウンドで逆ジオコーディングし、
 * `onAddress` で 1 行ずつ差し替える。
 */
function finalizeResults(
  collected: SearchResult[],
  searchCenter: Coordinate | null,
  limit: number,
  options: SearchOptions,
): SearchResult[] {
  const merged = mergeNearbyDuplicates(dedupe(collected));

  let results = merged;
  if (searchCenter) {
    const distanceOf = (result: SearchResult) =>
      haversine(searchCenter, {
        latitude: result.latitude,
        longitude: result.longitude,
      });

    const nearby = merged.filter((result) => distanceOf(result) < MAX_RESULT_DISTANCE_M);
    // 全部が遠方のときだけ遠方の結果を残す (遠方の目的地検索を殺さない)。
    results = nearby.length > 0 ? nearby : merged;
    results = sortByDistance(results, searchCenter);
  }

  const top = results.slice(0, limit);

  if (top.some((result) => !result.address)) {
    void enrichAddresses(top, options.onAddress, options.signal).catch(() => undefined);
  }

  return top;
}

// ===========================================================================
// テキスト検索 (Photon + GSI の 2 ソースのみ)
// ===========================================================================

/**
 * テキスト検索エンジン。
 *
 * **超軽量設計**: 重い Overpass / Foursquare / Nominatim は使わず、
 * 応答が速く安定した 2 ソースだけを `Promise.allSettled` で並列に叩く。
 *
 * 1. **Photon** (Komoot 製・無料): 辞書展開した検索語 (最大 5 クエリ) を
 *    並列に投げる。標準パラメータは `q` / `lat` / `lon` / `limit` のみ。
 * 2. **国土地理院 (GSI) 住所検索**: 正式な住所表記を返す。
 *
 * どちらかが失敗してももう一方の結果で応答する
 * (1 ソースの失敗で検索全体は落とさない)。
 * 返すのは整列済みの確定結果 1 回だけ (段階的な上書き表示はない)。
 */
export async function searchPlacesHybrid(
  query: string,
  center?: Coordinate | null,
  options: SearchOptions = {},
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < MIN_QUERY_LENGTH) return [];

  const searchCenter = center ?? null;
  const terms = expandedSearchTerms(trimmed).slice(0, MAX_SEARCH_QUERIES);

  const tasks: Promise<SearchResult[]>[] = [
    // ① Photon: 展開した検索語ごとに並列リクエスト。
    ...terms.map((term) =>
      searchPhoton(term, searchCenter, options.signal, { limit: 12 }).catch(
        () => [] as SearchResult[],
      ),
    ),
    // ② 国土地理院の住所検索。
    gsiForwardSearch(trimmed, options.signal).catch(() => [] as SearchResult[]),
  ];

  const settled = await Promise.allSettled(tasks);
  const collected: SearchResult[] = [];
  for (const response of settled) {
    if (response.status === 'fulfilled') collected.push(...response.value);
  }

  // 統合・ソート段で想定外の例外が出ても、取得済みの候補は
  // 必ず画面に表示されるようにする (1 件でも返れば表示)。
  try {
    return finalizeResults(collected, searchCenter, SEARCH_RESULT_LIMIT, options);
  } catch (finalizeError) {
    if (options.signal?.aborted) throw finalizeError;
    return collected.slice(0, SEARCH_RESULT_LIMIT);
  }
}

// ===========================================================================
// クイックカテゴリ検索 (Photon のみ)
// ===========================================================================

/**
 * クイックカテゴリ (コンビニ・トイレなど) の周辺スポット検索。
 *
 * **Photon だけ**で完結させる: 辞書展開した代表チェーン店名
 * (「コンビニ」→ ファミリーマート / ローソン / セブン-イレブン / ミニストップ)
 * を現在地付きで並列に投げ、近い順に並べて返す。
 * 地図ピン + 横スクロールミニカードに出すため件数は SPOT_RESULT_LIMIT に抑える。
 */
export async function searchCategorySpots(
  genreQuery: string,
  center: Coordinate,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const terms = expandedSearchTerms(genreQuery).slice(0, MAX_SEARCH_QUERIES);
  if (terms.length === 0) return [];

  const settled = await Promise.allSettled(
    terms.map((term) =>
      searchPhoton(term, center, signal, { limit: 12 }).catch(() => [] as SearchResult[]),
    ),
  );

  const collected: SearchResult[] = [];
  for (const response of settled) {
    if (response.status === 'fulfilled') collected.push(...response.value);
  }

  // 統合・ソート段で想定外の例外が出ても、取得済みの候補は
  // 必ず画面に表示されるようにする (1 件でも返れば表示)。
  try {
    return finalizeResults(collected, center, SPOT_RESULT_LIMIT, { signal });
  } catch (finalizeError) {
    if (signal?.aborted) throw finalizeError;
    return collected.slice(0, SPOT_RESULT_LIMIT);
  }
}

// ===========================================================================
// ルート沿い検索 (経路確認中・ナビ中の「寄り道スポット追加」)
// ===========================================================================

/**
 * **ルート沿い検索**。
 *
 * ルート線から ALONG_ROUTE_RADIUS_M (1km) 以内のスポットだけを残し、
 * ルートの進行順 (沿道距離) に並べる。線形評価が必須のため
 * ここだけ Overpass (種別タグ指定の軽量クエリ 1 発) を使う。
 */
export async function searchSpotsAlongRoute(
  genreQuery: string,
  routeCoords: [number, number][],
  fetchCenter: Coordinate,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const genre = matchGenre(genreQuery);
  if (!genre || routeCoords.length < 2) return [];

  const cumulative = cumulativeDistances(routeCoords);
  if ((cumulative[cumulative.length - 1] ?? 0) <= 0) return [];

  // ルートの重心まわりを広めに取得 (あとでルート線からの距離で絞る)。
  const broad = await searchOverpassByGenre(
    genre,
    fetchCenter,
    signal,
    ALONG_ROUTE_FETCH_RADIUS_M,
  ).catch(() => [] as SearchResult[]);

  const projected = broad.map((result) => ({
    result,
    projection: projectOntoPolyline(routeCoords, cumulative, {
      latitude: result.latitude,
      longitude: result.longitude,
    }),
  }));

  return projected
    .filter((entry) => entry.projection.distanceToLine <= ALONG_ROUTE_RADIUS_M)
    .sort((a, b) => a.projection.distanceAlong - b.projection.distanceAlong)
    .slice(0, SPOT_RESULT_LIMIT)
    .map((entry) => entry.result);
}
