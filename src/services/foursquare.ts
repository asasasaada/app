/**
 * Foursquare Places API のクライアント。
 *
 * 店舗検索と「地図を長押しした場所」の特定是第一候補としてこの API を使う。
 * API キーが無い・上限に達した・認証に失敗した・通信に失敗したときは、
 * 呼び出し側が Overpass / Photon へフォールバックできるよう
 * **例外を投げずに** null を返す。
 *
 * 現行の Places API (`https://places-api.foursquare.com/places/search`) は
 * 旧 v3 (`https://api.foursquare.com/v3/places/search`、410 Gone で廃止済み) と
 * 次の点で異なる。
 *
 * - 認証ヘッダが `Authorization: Bearer <APIキー>` になる
 * - `X-Places-Api-Version` ヘッダで API バージョンを明示する
 * - フィールド名が `fsq_place_id` / `latitude`+`longitude` / `date_closed` になる
 * - `hours` は Premium プラン専用のフィールドになる
 */

import {
  FOURSQUARE_API_VERSION,
  FOURSQUARE_NEARBY_RADIUS_M,
  FOURSQUARE_PLACES_ENDPOINT,
  FOURSQUARE_SEARCH_LIMIT,
  FOURSQUARE_TIMEOUT_MS,
} from '../config';
import type { Coordinate, SearchResult } from '../types';
import { joinAddressParts } from '../utils/format';
import { normalizeFoursquareHours } from '../utils/openingHours';
import { fetchWithTimeout } from './http';

/**
 * 常に取得するフィールド。
 *
 * `fsq_id` / `geocodes` / `closed_bucket` は旧 v3 時代の名前で、
 * 現行の Places API では `fsq_place_id` / `latitude`+`longitude` / `date_closed`
 * に置き換わっている。
 */
const BASE_FIELDS = [
  'fsq_place_id',
  'name',
  'latitude',
  'longitude',
  'location',
  'categories',
  'distance',
  'tel',
  'date_closed',
  'chains',
];

/**
 * 営業時間は Premium プラン専用のフィールド。
 *
 * 無料枠 (Pro) では要求すると 429 が返るため、
 * 429 / 400 が返ったときはこのフィールドを落として再試行する。
 */
const PREMIUM_FIELDS = ['hours'];

/**
 * `hours` を要求しても通らなかったとき、次回の要求まで除外する期間 (ms)。
 *
 * 10 分後に自動で Premium フィールドを要求し直すので、
 * プランをアップグレードした直後でも反映される。
 */
const PREMIUM_RETRY_INTERVAL_MS = 10 * 60 * 1000;

/** `hours` が使えなかったと分かった時刻 (epoch ms)。未確認なら 0。 */
let premiumUnavailableUntil = 0;

/**
 * Foursquare の API キーを読み出す。
 *
 * `EXPO_PUBLIC_` で始まる変数は Metro のバケリング時にインラインされる。
 * 動的な参照 (`process.env[name]`) にすると置換されないため、
 * 必ずリテラルで書く。
 */
function foursquareApiKey(): string {
  try {
    const key = process.env.EXPO_PUBLIC_FOURSQUARE_API_KEY;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

/** Foursquare が使える状態か (API キーが設定されているか)。 */
function isFoursquareConfigured(): boolean {
  return foursquareApiKey().length > 0;
}

/** 検索パラメータを URL エンコード済みクエリ文字列にする。 */
function buildQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

/** 取得するフィールドを組み立てる。 */
function buildFields(withPremium: boolean): string {
  const fields = [...BASE_FIELDS];
  if (withPremium) fields.push(...PREMIUM_FIELDS);
  return fields.join(',');
}

/** Foursquare の Places 検索 API を 1 回叩く。 */
async function requestPlaces(
  params: Record<string, string>,
  fields: string,
  signal?: AbortSignal,
): Promise<Response> {
  const search = { ...params, fields };

  return fetchWithTimeout(
    `${FOURSQUARE_PLACES_ENDPOINT}?${buildQueryString(search)}`,
    {
      headers: {
        // 現行の Places API は Bearer 認証を要求する。
        Authorization: `Bearer ${foursquareApiKey()}`,
        // API バージョンを明示しないと古い形式が返る。
        'X-Places-Api-Version': FOURSQUARE_API_VERSION,
        Accept: 'application/json',
        // カテゴリ名と営業時間を日本語で受け取る。
        'Accept-Language': 'ja',
      },
    },
    FOURSQUARE_TIMEOUT_MS,
    signal,
  );
}

/** Foursquare の結果を内部形式へ正規化する。 */
function normalizeFoursquareResults(results: any[]): SearchResult[] {
  const out: SearchResult[] = [];

  for (const item of results) {
    const name = (item?.name ?? '').toString().trim();
    if (!name) continue;

    const latitude = Number(item?.latitude);
    const longitude = Number(item?.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;

    const location = item?.location ?? {};

    // 日本語の住所 (〒 → 都道府県 → 区・市 → 町名番地) を作る。
    const postcode = (location.postcode ?? '').toString().trim();
    const address =
      joinAddressParts([
        postcode ? `〒${postcode}` : null,
        location.region,
        location.locality,
        location.address,
      ]) || (location.formatted_address ?? '').toString().trim();

    const categories = Array.isArray(item?.categories) ? item.categories : [];
    const primaryCategory = categories[0];
    // Foursquare のカテゴリ名は日本語で返ってくるので、そのまま使う。
    const categoryLabel = (primaryCategory?.name ?? '').toString().trim() || undefined;
    // カテゴリ ID は表示言語に依存しないので、絞り込みにはこちらを使う。
    const categoryId = (primaryCategory?.fsq_category_id ?? '').toString().trim() || undefined;

    // チェーン名 (例: `FamilyMart`)。
    // 英語名のチェーンを日本語の店名でも検索できるようにするために使う。
    const chainNames = (Array.isArray(item?.chains) ? item.chains : [])
      .map((chain: any) => (chain?.name ?? '').toString().trim())
      .filter((chainName: string) => chainName.length > 0);

    const hours = normalizeFoursquareHours(item?.hours);
    const dateClosed = (item?.date_closed ?? '').toString().trim();

    const distance = Number(item?.distance);

    out.push({
      id: `foursquare:${item?.fsq_place_id ?? `${latitude},${longitude}`}`,
      name,
      address,
      latitude,
      longitude,
      categoryLabel,
      categoryId,
      chainNames: chainNames.length > 0 ? chainNames : undefined,
      distance: Number.isFinite(distance) ? distance : undefined,
      // 電話番号 (詳細画面の発信ボタンに使う)。
      phone: (item?.tel ?? '').toString().trim() || undefined,
      // 営業状態と営業時間。
      // Foursquare のほうが OSM の `opening_hours` タグより信頼できる。
      openNow: hours.openNow,
      hoursDisplay: hours.display,
      // 閉店済み。
      closed: dateClosed.length > 0 ? true : undefined,
    });
  }

  return out;
}

/** Foursquare での検索方法。 */
interface FoursquareSearchOptions {
  /** 検索語 (店名・施設名・ジャンル名)。 */
  query?: string;
  /** 検索の中心。 */
  center?: Coordinate | null;
  /** 検索半径 (m)。 */
  radiusM?: number;
  /** 取得件数 (1〜50)。 */
  limit?: number;
  /** 並び順。`ll` が無いときは指定しない。 */
  sort?: 'RELEVANCE' | 'RATING' | 'DISTANCE' | 'POPULARITY';
  /** 検索を打ち切るためのシグナル。 */
  signal?: AbortSignal;
}

/**
 * Foursquare で場所を検索する。
 *
 * 失敗したとき (API キー無し・429・401・ネットワークエラー・不正な応答) は
 * null を返す。呼び出し側はこの null を見て Overpass / Photon へ切り替える。
 *
 * 営業時間が Premium 専用のフィールドで弾かれた場合は、
 * そのフィールドだけ外してもう一度試すので、Pro プランでも
 * 店名・電話番号・住所は取れる。
 */
async function searchFoursquarePlaces(
  options: FoursquareSearchOptions,
): Promise<SearchResult[] | null> {
  if (!isFoursquareConfigured()) return null;

  const params: Record<string, string> = {};

  if (options.query) params.query = options.query;
  if (options.center) {
    params.ll = `${options.center.latitude},${options.center.longitude}`;
  }
  if (options.radiusM != null) params.radius = String(Math.round(options.radiusM));
  params.limit = String(Math.min(Math.max(options.limit ?? FOURSQUARE_SEARCH_LIMIT, 1), 50));

  // `sort=DISTANCE` は `ll` / `near` が無いと指定できない。
  if (options.sort && options.center) params.sort = options.sort;

  // 直近で Premium フィールドが使えなかったと分かっている間は要求しない。
  const wantsPremium = Date.now() >= premiumUnavailableUntil;

  let response: Response;
  try {
    response = await requestPlaces(params, buildFields(wantsPremium), options.signal);
  } catch {
    // ネットワークエラー。フォールバックへ回すため null を返す。
    return null;
  }

  if (!response.ok) {
    // 営業時間 (Premium) が要求できず弾かれたときは、
    // Premium フィールドを外してもう一度だけ試す。
    if ((response.status === 429 || response.status === 400) && wantsPremium) {
      premiumUnavailableUntil = Date.now() + PREMIUM_RETRY_INTERVAL_MS;

      try {
        response = await requestPlaces(params, buildFields(false), options.signal);
      } catch {
        return null;
      }
    } else {
      // 429 (月次上限) ・ 401 (認証エラー) などはすべてここで黙って中断し、
      // フォールバックへ回す。
      return null;
    }
  }

  if (!response.ok) return null;

  let json: any;
  try {
    json = await response.json();
  } catch {
    return null;
  }

  const results = json?.results;
  if (!Array.isArray(results)) return null;

  return normalizeFoursquareResults(results);
}

/**
 * 指定した地点の最も近い施設を 1 件だけ探す。
 *
 * 地図を長押ししたときの最初の一手として使う。
 * 半径内に施設が無ければ null を返すので、
 * 呼び出し側は Overpass / 国土地理院へフォールバックできる。
 */
export async function findFoursquarePlaceNear(
  coordinate: Coordinate,
  radiusM: number = FOURSQUARE_NEARBY_RADIUS_M,
  signal?: AbortSignal,
): Promise<SearchResult | null> {
  const results = await searchFoursquarePlaces({
    center: coordinate,
    radiusM,
    limit: 1,
    sort: 'DISTANCE',
    signal,
  });

  if (!results || results.length === 0) return null;

  const place = results[0];

  // 半径外で求まった場合は「見つからなかった」とみなす。
  if (place.distance != null && place.distance > radiusM * 1.5) return null;

  return place;
}
