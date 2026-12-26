import {
  OVERPASS_BUILDING_RADIUS_M,
  OVERPASS_ENDPOINTS,
  OVERPASS_GENRE_RADIUS_M,
  OVERPASS_MAX_ELEMENTS,
  OVERPASS_MIN_RETRY_BUDGET_MS,
  OVERPASS_NAME_TIMEOUT_MS,
  OVERPASS_RETRY_DELAY_MS,
  OVERPASS_RETRY_WINDOW_MS,
  OVERPASS_SPARSE_GENRE_RADIUS_M,
  OVERPASS_TIMEOUT_MS,
  REQUEST_USER_AGENT,
} from '../config';
import type { Coordinate, SearchResult } from '../types';
import { joinAddressParts } from '../utils/format';
import { sortByDistance } from '../utils/geo';
import { categoryInfoForTags } from '../utils/placeCategories';
import { fetchWithTimeout } from './http';

/** 公開インスタンス間の最小間隔 (ms)。 */
const OVERPASS_MIN_INTERVAL_MS = 800;

/** Overpass QL 側のタイムアウト (秒)。クライアント側の待ち上限とほぼ揃える。 */
const OVERPASS_QUERY_TIMEOUT_S = 6;

/** 検索結果のキャッシュ時間 (ms)。 */
const CACHE_TTL_MS = 60_000;

/** ジャンル検索の定義。 */
export interface GenreRule {
  /** UI に表示するジャンル名。 */
  label: string;
  /** このジャンルとみなす検索語。 */
  keywords: string[];
  /** Overpass のタグフィルタ (`["shop"="convenience"]` 形式)。 */
  filters: string[];
  /** 数が少ないジャンルは広めの範囲を調べる。 */
  sparse?: boolean;
}

/**
 * ジャンル検索の変換表。
 *
 * `filters` は OSM のタグで種別を指定する。コンビニなら `shop=convenience` のように、
 * 検索語ではなく「施設の種類」で絞り込む。
 */
const GENRE_RULES: GenreRule[] = [
  {
    label: 'コンビニ',
    keywords: ['コンビニ', 'コンビニストア', 'コンビニストアー', 'konbini'],
    filters: ['["shop"="convenience"]'],
  },
  {
    label: 'スーパー',
    keywords: ['スーパー', 'スーパーマーケット', 'supermarket', 'grocery'],
    filters: [
      '["shop"="supermarket"]',
      '["shop"="grocery"]',
      '["shop"="department_store"]',
      '["shop"="wholesale"]',
    ],
  },
  {
    label: 'カフェ',
    keywords: ['カフェ', 'cafe'],
    filters: ['["amenity"="cafe"]'],
  },
  {
    label: '駅',
    keywords: ['駅', 'station'],
    filters: [
      '["railway"="station"]',
      '["railway"="halt"]',
      '["public_transport"="station"]',
      '["highway"="bus_stop"]',
      '["amenity"="bus_station"]',
    ],
    sparse: true,
  },
  {
    label: '公園',
    keywords: ['公園', 'park'],
    filters: ['["leisure"="park"]', '["leisure"="garden"]', '["leisure"="playground"]'],
    sparse: true,
  },
  {
    label: '病院',
    keywords: ['病院', 'クリニック', 'hospital', 'clinic'],
    filters: [
      '["amenity"="hospital"]',
      '["amenity"="clinic"]',
      '["amenity"="doctors"]',
      '["healthcare"="hospital"]',
      '["healthcare"="clinic"]',
    ],
    sparse: true,
  },
  {
    label: 'トイレ',
    keywords: ['トイレ', 'toilet', 'toilets'],
    filters: ['["amenity"="toilets"]'],
  },
  {
    label: '薬局',
    keywords: ['薬局', 'くすり', 'pharmacy'],
    filters: ['["amenity"="pharmacy"]', '["shop"="chemist"]', '["shop"="pharmacy"]'],
  },
  {
    label: '郵便局',
    keywords: ['郵便局', 'ポスト', 'post office'],
    filters: ['["amenity"="post_office"]'],
  },
  {
    label: '銀行',
    keywords: ['銀行', 'bank'],
    filters: ['["amenity"="bank"]'],
  },
  {
    label: '駐車場',
    keywords: ['駐車場', 'パーキング', 'parking'],
    filters: ['["amenity"="parking"]'],
  },
  {
    label: '駐輪場',
    keywords: ['駐輪場', 'bicycle parking'],
    filters: ['["amenity"="bicycle_parking"]'],
  },
  {
    label: 'レストラン',
    keywords: ['レストラン', '食堂', 'お食事処', 'restaurant', '食事'],
    filters: ['["amenity"="restaurant"]', '["amenity"="fast_food"]', '["amenity"="food_court"]'],
  },
  {
    label: '駅・バス停',
    keywords: ['駅・バス停', 'バス停', 'bus stop', 'bus stop'],
    filters: [
      '["railway"="station"]',
      '["railway"="halt"]',
      '["public_transport"="station"]',
      '["highway"="bus_stop"]',
      '["amenity"="bus_station"]',
    ],
    sparse: true,
  },
  {
    label: 'ドラッグストア',
    keywords: ['ドラッグストア', 'ドラッグ', 'drugstore', 'drug store'],
    filters: ['["shop"="chemist"]', '["shop"="drugstore"]', '["amenity"="pharmacy"]'],
  },
  {
    label: 'ゲームセンター',
    keywords: [
      'ゲーセン',
      'ゲームセンター',
      'ゲームせんたー',
      'amusement arcade',
      'ナムコ',
      'ラウンドワン',
      'タイトーステーション',
      'GiGO',
    ],
    filters: ['["leisure"="amusement_arcade"]', '["shop"="video_games"]'],
    sparse: true,
  },
  {
    label: 'カラオケ',
    keywords: ['カラオケ', 'カラオケボックス', 'karaoke'],
    filters: ['["amenity"="karaoke"]', '["shop"="karaoke"]'],
  },
  {
    label: 'ホームセンター',
    keywords: ['ホームセンター', 'ホムセン', 'DIY', 'hardware store'],
    filters: ['["shop"="doityourself"]', '["shop"="hardware"]', '["shop"="trade"]'],
    sparse: true,
  },
  {
    label: '自転車屋',
    keywords: ['自転車屋', '自転車店', 'サイクルショップ', 'bicycle shop'],
    filters: ['["shop"="bicycle"]'],
  },
  {
    label: 'ラーメン',
    keywords: ['ラーメン', 'ラーメン屋', 'ラーメン店', 'ramen'],
    filters: ['["amenity"="restaurant"]["cuisine"="ramen"]', '["cuisine"="ramen"]'],
  },
  {
    label: 'ファストフード',
    keywords: ['ファストフード', '快餐', 'fast food'],
    filters: ['["amenity"="fast_food"]'],
  },
  {
    label: 'ホテル',
    keywords: ['ホテル', '旅館', 'hotel'],
    filters: ['["tourism"="hotel"]', '["tourism"="hostel"]', '["tourism"="guest_house"]'],
    sparse: true,
  },
  {
    label: '図書館',
    keywords: ['図書館', 'library'],
    filters: ['["amenity"="library"]'],
    sparse: true,
  },
  {
    label: '市役所',
    keywords: ['市役所', '役所', '役場', 'town hall'],
    filters: ['["amenity"="townhall"]', '["office"="government"]'],
    sparse: true,
  },
  {
    label: '警察署',
    keywords: ['警察', '交番', 'police'],
    filters: ['["amenity"="police"]'],
    sparse: true,
  },
  {
    label: '消防署',
    keywords: ['消防', 'fire station'],
    filters: ['["amenity"="fire_station"]'],
    sparse: true,
  },
  {
    label: '学校',
    keywords: ['学校', 'school'],
    filters: ['["amenity"="school"]'],
    sparse: true,
  },
  {
    label: '大学',
    keywords: ['大学', 'university'],
    filters: ['["amenity"="university"]', '["amenity"="college"]'],
    sparse: true,
  },
  {
    label: '保育園',
    keywords: ['保育園', '幼稚園', 'childcare'],
    filters: ['["amenity"="kindergarten"]', '["amenity"="childcare"]'],
  },
  {
    label: 'ガソリンスタンド',
    keywords: ['ガソリン', '給油所', 'fuel', 'gas station'],
    filters: ['["amenity"="fuel"]'],
  },
  {
    label: '市場',
    keywords: ['市場', 'market'],
    filters: ['["amenity"="marketplace"]'],
  },
  {
    label: '書店',
    keywords: ['書店', '本屋', 'book store'],
    filters: ['["shop"="books"]'],
  },
  {
    label: '洗濯屋',
    keywords: ['洗濯屋', 'コインランドリー', 'laundry'],
    filters: ['["shop"="laundry"]', '["shop"="dry_cleaning"]'],
  },
];

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

/**
 * 検索語がジャンル語かを判定する。
 *
 * - 検索語全体がジャンル語 (「コンビニ」) ならジャンル検索。
 * - 空白区切りのトークンがジャンル語 (「コンビニ 近い」) ならジャンル検索。
 * - 「高知駅」のように語の一部にしか含まれない場合はジャンル扱いしない。
 */
export function matchGenre(query: string): GenreRule | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const compact = trimmed.replace(/\s+/g, '');
  for (const rule of GENRE_RULES) {
    if (rule.keywords.includes(compact)) return rule;
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  for (const rule of GENRE_RULES) {
    if (tokens.some((token) => rule.keywords.includes(token))) return rule;
  }

  return null;
}

/** ジャンル検索で調べる半径 (m)。 */
function genreRadius(rule: GenreRule): number {
  return rule.sparse ? OVERPASS_SPARSE_GENRE_RADIUS_M : OVERPASS_GENRE_RADIUS_M;
}

/** タグフィルタを使った Overpass クエリを組み立てる。 */
function buildGenreQuery(rule: GenreRule, center: Coordinate, radiusM: number): string {
  const around = `(around:${radiusM},${center.latitude},${center.longitude})`;
  const clauses = rule.filters.map((filter) => `  nwr${filter}${around};`).join('\n');

  return [
    `[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_S}];`,
    '(',
    clauses,
    ');',
    `out center tags ${OVERPASS_MAX_ELEMENTS};`,
  ].join('\n');
}

/** 1 つのエンドポイントにクエリを投げる。 */
async function postOverpass(
  endpoint: string,
  query: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<any> {
  const body = `data=${encodeURIComponent(query)}`;

  const response = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        // Overpass は既定の User-Agent だと 406 を返す。
        'User-Agent': REQUEST_USER_AGENT,
      },
      body,
    },
    timeoutMs,
    signal,
  );

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const text = await response.text();
  // エラー時は HTTP 200 でも XML / プレーンテキストが返ってくる。
  if (!text.trimStart().startsWith('{')) {
    throw new Error('不正な応答');
  }

  return JSON.parse(text);
}

/**
 * すべての mirror を **並列** に叩き、最初に成功したものを採用する。
 *
 * 公開インスタンスは 1 台がハングすると全体の応答が遅くなるので、
 * 遅れた要求は abort して打ち切る。待ちの上限 (deadline) を必ず設ける。
 */
function raceOverpass(
  query: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<any> {
  const controller = new AbortController();
  const errors: string[] = [];
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onExternalAbort: () => void = () => {};
  let rejectRequest: ((reason?: unknown) => void) | null = null;

  const finish = (action: () => void) => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    action();
  };

  onExternalAbort = () => {
    controller.abort();
    finish(() => rejectRequest?.(new Error('中断されました')));
  };

  return new Promise((resolve, reject) => {
    rejectRequest = reject;
    const remaining = deadline - Date.now();
    timer = setTimeout(() => {
      controller.abort();
      finish(() => reject(new Error(errors.join(' / ') || 'タイムアウト')));
    }, Math.max(0, remaining));

    // 検索そのものが打ち切られた場合も待機を終わらせる。
    signal?.addEventListener('abort', onExternalAbort);
    if (signal?.aborted) {
      onExternalAbort();
      return;
    }

    let pending = OVERPASS_ENDPOINTS.length;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const host = endpoint.replace(/^https:\/\//, '').split('/')[0];
      const budget = deadline - Date.now();

      if (budget <= 0) {
        pending -= 1;
        errors.push(`${host}: 残り時間なし`);
        continue;
      }

      postOverpass(endpoint, query, controller.signal, budget).then(
        (json) => {
          if (settled) return;
          // 負けた要求を打ち切る。
          finish(() => {
            controller.abort();
            resolve(json);
          });
        },
        (error: unknown) => {
          if (settled) return;
          errors.push(`${host}: ${describeError(error)}`);
          pending -= 1;
          if (pending === 0) {
            finish(() => reject(new Error(errors.join(' / '))));
          }
        },
      );
    }

    if (pending === 0) {
      finish(() => reject(new Error(errors.join(' / '))));
    }
  });
}

/**
 * mirror を競わせて応答を得る。
 *
 * 全 mirror が失敗した場合でも、待ちの上限でタイムアウトした失敗は
 * 再試行しても解決しない (罐詰のインスタンスが混んでいるだけ)。
 * 短時間で返った HTTP エラーのときだけ、まとめて再試行する。
 * ただし再試行後も deadline を超えないよう、残り時間を残しておく。
 */
async function requestOverpass(
  query: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<any> {
  const startedAt = Date.now();

  try {
    return await raceOverpass(query, deadline, signal);
  } catch (firstError) {
    // 検索自体が打ち切られた場合は再試行しない。
    if (signal?.aborted) throw firstError;

    const elapsed = Date.now() - startedAt;
    const budget = deadline - Date.now() - OVERPASS_RETRY_DELAY_MS;

    if (elapsed >= OVERPASS_RETRY_WINDOW_MS || budget < OVERPASS_MIN_RETRY_BUDGET_MS) {
      throw new Error(`Overpass API に接続できません (${describeError(firstError)})`);
    }

    await delay(OVERPASS_RETRY_DELAY_MS);
    try {
      return await raceOverpass(query, deadline, signal);
    } catch {
      throw new Error(`Overpass API に接続できません (${describeError(firstError)})`);
    }
  }
}

/** Overpass への要求を絞り込む (公開インスタンスの同時実行数に配慮)。 */
let runningOverpass = 0;
const overpassWaiters: (() => void)[] = [];
let lastOverpassAt = 0;

/** 同時に走らせる Overpass 要求の上限。 */
const OVERPASS_MAX_CONCURRENT = 2;

/**
 * 同時実行スロットを確保する (上限に達していたら待つ)。
 *
 * 従来の完全直列化は、ハイブリッド検索のように店名検索と
 * カテゴリ検索を同時に投げると、2 件目が 1 件目の完了 (~6 秒) を
 * 待ってしまい deadline を使い切る原因になっていた。
 * 2 件までの同時実行に緩めて、各要求は mirror レース
 * (`raceOverpass`) で 4 サーバーに同時接続する。
 */
function acquireOverpassSlot(): Promise<void> {
  if (runningOverpass < OVERPASS_MAX_CONCURRENT) {
    runningOverpass += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    overpassWaiters.push(() => {
      runningOverpass += 1;
      resolve();
    });
  });
}

/** 同時実行スロットを返却する (待ちがいれば次へ渡す)。 */
function releaseOverpassSlot(): void {
  const next = overpassWaiters.shift();
  if (next) {
    next();
    return;
  }
  runningOverpass -= 1;
}

/**
 * 要求をスロット制限つきで実行する。
 *
 * 開始間隔だけは OVERPASS_MIN_INTERVAL_MS を空ける (礼儀)。
 * 待ち時間で deadline を使い切ってしまいそうな場合は打ち切る。
 */
function enqueueOverpass<T>(task: () => Promise<T>, deadline: number): Promise<T> {
  return acquireOverpassSlot().then(async () => {
    try {
      const wait = OVERPASS_MIN_INTERVAL_MS - (Date.now() - lastOverpassAt);
      if (wait > 0) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error('検索がタイムアウトしました');
        }
        await delay(Math.min(wait, remaining));
      }

      if (Date.now() >= deadline) {
        throw new Error('検索がタイムアウトしました');
      }

      lastOverpassAt = Date.now();
      return await task();
    } finally {
      releaseOverpassSlot();
    }
  });
}

/** 要素から座標を取り出す (way / relation には center が入る)。 */
function elementCoordinate(element: any): Coordinate | null {
  const latitude = Number(element?.lat ?? element?.center?.lat);
  const longitude = Number(element?.lon ?? element?.center?.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
}

/** ブランド名と店舗名・支店名を組み合わせて表示名を作る。 */
function buildStoreName(tags: Record<string, string>): string {
  const brand = (tags['brand:ja'] || tags.brand || tags['brand:en'] || '').trim();
  const name = (tags['name:ja'] || tags.name || tags['name:en'] || '').trim();
  const branch = (tags.branch || tags['branch:ja'] || '').trim();

  const pieces: string[] = [];
  if (name && brand && !name.includes(brand)) pieces.push(brand);
  if (name) pieces.push(name);
  else if (brand) pieces.push(brand);
  if (branch && !pieces.some((piece) => piece.includes(branch))) pieces.push(branch);

  return pieces.join(' ');
}

/** `addr:*` タグから住所文字列を作る。 */
function buildAddress(tags: Record<string, string>): string {
  return joinAddressParts([
    tags['addr:province'] ?? tags['addr:prefecture'],
    tags['addr:city'] ?? tags['addr:town'] ?? tags['addr:municipality'],
    tags['addr:ward'] ?? tags['addr:quarter'] ?? tags['addr:suburb'] ?? tags['addr:neighbourhood'],
    tags['addr:street'] ?? tags['addr:place'],
    tags['addr:housenumber'],
  ]);
}

/**
 * 名称・ブランドが無い要素の代わりの表示名を作る。
 *
 * ジャンル名だけの無個性な「コンビニ」行が並ばないよう、
 * `operator` タグや住所の末尾 (町名・番地) を添えて具体化する。
 */
function buildFallbackName(tags: Record<string, string>, fallbackName: string): string {
  const operator = (tags.operator || tags['operator:ja'] || '').trim();
  if (operator) return `${fallbackName}・${operator}`;

  const address = buildAddress(tags);
  if (address) {
    // 住所の末尾 2 要素 (町名 + 番地など) を添える。
    const tail = address.split(' ').filter(Boolean).slice(-2).join(' ');
    if (tail && !tail.includes(fallbackName)) return `${fallbackName} ${tail}`;
  }

  return fallbackName;
}

/** Overpass の要素を内部形式へ正規化する。 */
function normalizeElements(elements: any[], fallbackName: string): SearchResult[] {
  const results: SearchResult[] = [];

  for (const element of elements ?? []) {
    const coordinate = elementCoordinate(element);
    if (!coordinate) continue;

    const tags: Record<string, string> = element?.tags ?? {};
    const name = buildStoreName(tags) || buildFallbackName(tags, fallbackName);
    const kind =
      tags.shop ??
      tags.amenity ??
      tags.railway ??
      tags.leisure ??
      tags.tourism ??
      tags.healthcare ??
      // 建物・道路は名の付いた要素として拾ったときの目印。
      tags.building ??
      tags.highway;

    const category = categoryInfoForTags(tags);

    results.push({
      id: `overpass:${element?.type ?? ''}:${element?.id ?? ''}`,
      name,
      address: buildAddress(tags),
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      kind,
      // 営業時間 (営業中の判定に使う)。
      openingHours: tags.opening_hours?.trim() || undefined,
      // 電話番号 (発信ボタンに使う)。
      phone: (tags.phone ?? tags['contact:phone'])?.trim() || undefined,
      // 日本語のカテゴリ名 (詳細画面の「カテゴリ • 距離」表示用)。
      categoryLabel: category?.label,
    });
  }

  return results;
}

/** 検索結果のキャッシュ。 */
const cache = new Map<string, { at: number; results: SearchResult[] }>();

function readCache(key: string): SearchResult[] | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.results;
}

function writeCache(key: string, results: SearchResult[]): void {
  cache.set(key, { at: Date.now(), results });
  // キャッシュが無制限に膨らまないように古いものを捨てる。
  if (cache.size > 40) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
}

/**
 * ジャンル検索 (コンビニ・公園など)。
 *
 * 現在の位置から半径 2.5km 以内の該当タグを全部取得する。
 * 応答は必ず timeout 時間で打ち切るので、無限に待つことはない。
 */
export async function searchOverpassByGenre(
  rule: GenreRule,
  center: Coordinate,
  signal?: AbortSignal,
  radiusOverrideM?: number,
): Promise<SearchResult[]> {
  const radiusM = radiusOverrideM ?? genreRadius(rule);
  const key = `genre:${rule.label}:${radiusM}:${center.latitude.toFixed(4)},${center.longitude.toFixed(4)}`;

  const cached = readCache(key);
  if (cached) return cached;

  const query = buildGenreQuery(rule, center, radiusM);
  const deadline = Date.now() + OVERPASS_TIMEOUT_MS;
  const json = await enqueueOverpass(
    () => requestOverpass(query, deadline, signal),
    deadline,
  );
  const results = normalizeElements(json?.elements ?? [], rule.label);

  writeCache(key, results);
  return results;
}

/**
 * 地点の真上 (ごく近傍) にある名前の付いた要素を探すクエリを組み立てる。
 *
 * 建物名を出すのが目的なので `building` を軸にしつつ、
 * 公園・道路など建物ではない名前の付いた要素も拾う。
 */
function buildNearbyQuery(center: Coordinate, radiusM: number): string {
  const around = `(around:${radiusM},${center.latitude},${center.longitude})`;
  const keys = ['building', 'amenity', 'shop', 'leisure', 'tourism', 'highway'];
  const clauses = keys.map((key) => `  nwr["${key}"]["name"]${around};`).join('\n');

  return [
    `[out:json][timeout:${OVERPASS_QUERY_TIMEOUT_S}];`,
    '(',
    clauses,
    ');',
    `out center tags ${OVERPASS_MAX_ELEMENTS};`,
  ].join('\n');
}

/**
 * 地点の近傍 (既定 30m) にある建物名・施設名を探す。
 *
 * 地図を長押しして Foursquare に施設が無かったとき (一般住宅・公園・道路など) の
 * フォールバックに使う。距離の近い順に並べる。
 */
export async function searchOverpassNearbyNames(
  center: Coordinate,
  radiusM: number = OVERPASS_BUILDING_RADIUS_M,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const key = `nearby:${radiusM}:${center.latitude.toFixed(4)},${center.longitude.toFixed(4)}`;
  const cached = readCache(key);
  if (cached) return cached;

  const query = buildNearbyQuery(center, radiusM);
  const deadline = Date.now() + OVERPASS_NAME_TIMEOUT_MS;
  const json = await enqueueOverpass(
    () => requestOverpass(query, deadline, signal),
    deadline,
  );

  const results = normalizeElements(json?.elements ?? [], '');
  // 距離の近い順に並べる (呼び出し側で先頭を使う)。
  const sorted = sortByDistance(results, center);

  writeCache(key, sorted);
  return sorted;
}
