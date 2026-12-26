import {
  BIGDATACLOUD_REVERSE_ENDPOINT,
  GSI_ADDRESS_SEARCH_ENDPOINT,
  NOMINATIM_REVERSE_ENDPOINT,
  REVERSE_GEOCODE_CONCURRENCY,
  REVERSE_GEOCODE_LIMIT,
} from '../config';
import type { Coordinate, SearchResult } from '../types';
import { joinAddressParts } from '../utils/format';
import { fetchWithTimeout } from './http';

/** 逆ジオコーディング 1 件あたりの待ち上限 (ms)。 */
const REVERSE_TIMEOUT_MS = 8000;

/** 逆ジオコーディング結果のキャッシュ時間 (ms)。 */
const REVERSE_CACHE_TTL_MS = 5 * 60 * 1000;

/** 座標をキャッシュキー用に丸める (m 級)。 */
function cacheKey(coordinate: Coordinate): string {
  return `${coordinate.latitude.toFixed(5)},${coordinate.longitude.toFixed(5)}`;
}

/** 逆ジオコーディング結果のキャッシュ。 */
const cache = new Map<string, { at: number; address: string }>();

function readCache(key: string): string | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > REVERSE_CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.address;
}

function writeCache(key: string, address: string): void {
  cache.set(key, { at: Date.now(), address });
  if (cache.size > 200) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
}

/**
 * Nominatim の reverse で住所を取り出す。
 *
 * 粒度が細かく、OSM に POI として登録されていれば店舗名も返ってくる。
 * ただし 1 req/sec の制限があるため、並列数を抑えて使う。
 */
async function nominatimReverse(coordinate: Coordinate, signal?: AbortSignal): Promise<string> {
  const params = [
    `lat=${coordinate.latitude}`,
    `lon=${coordinate.longitude}`,
    'format=jsonv2',
    'zoom=18',
    'addressdetails=1',
    'accept-language=ja',
  ].join('&');

  const response = await fetchWithTimeout(
    `${NOMINATIM_REVERSE_ENDPOINT}?${params}`,
    {},
    REVERSE_TIMEOUT_MS,
    signal,
  );
  if (!response.ok) return '';

  const json = await response.json();
  const address = json?.address ?? {};

  return joinAddressParts([
    address.province ?? address.state,
    address.county,
    address.city ?? address.town ?? address.village ?? address.municipality,
    address.suburb ?? address.quarter,
    address.neighbourhood,
    address.road ?? address.pedestrian,
    address.house_number,
  ]);
}

/**
 * BigDataCloud の reverse で住所を取り出す (フォールバック)。
 *
 * 別ホストなので Nominatim が混んでいる / 遮断されているときも使える。
 * 粒度は Nominatim より粗いが、市区町村までは必ず返る。
 */
async function bigDataCloudReverse(
  coordinate: Coordinate,
  signal?: AbortSignal,
): Promise<string> {
  const params = [
    `latitude=${coordinate.latitude}`,
    `longitude=${coordinate.longitude}`,
    'localityLanguage=ja',
  ].join('&');

  const response = await fetchWithTimeout(
    `${BIGDATACLOUD_REVERSE_ENDPOINT}?${params}`,
    {},
    REVERSE_TIMEOUT_MS,
    signal,
  );
  if (!response.ok) return '';

  const json = await response.json();

  // administrative は細分化された順に並ぶ。都道府県 (adminLevel 4) 以降だけを使う。
  const administrative = (json?.localityInfo?.administrative ?? [])
    .filter((item: any) => Number(item?.adminLevel ?? 0) >= 4)
    .map((item: any) => (item?.name ?? '').toString().trim())
    .filter(Boolean);

  return joinAddressParts([
    ...administrative,
    json?.city,
    json?.locality,
    json?.street,
    json?.streetNumber,
  ]);
}

/**
 * 国土地理院 (GSI) の住所検索 API で住所を取り出す。
 *
 * `q=緯度,経度` を渡すと、その地点の住所を GeoJSON で返してくれる。
 * 出力は「東京都千代田区丸の内1丁目」のように日本語の町丁目まで得られる。
 *
 * 対応していない地点では空配列 (0 件) が返るので、
 * そのときは「住所が分からない」として空文字を返す。
 */
async function gsiReverse(
  coordinate: Coordinate,
  signal?: AbortSignal,
): Promise<string> {
  const params = [
    `q=${coordinate.latitude},${coordinate.longitude}`,
    'isAnyAddress=true',
  ].join('&');

  const response = await fetchWithTimeout(
    `${GSI_ADDRESS_SEARCH_ENDPOINT}?${params}`,
    {},
    REVERSE_TIMEOUT_MS,
    signal,
  );
  if (!response.ok) return '';

  const json = await response.json();
  const features = Array.isArray(json?.features) ? json.features : [];
  if (features.length === 0) return '';

  const properties = features[0]?.properties ?? {};

  // 都道府県 → 市区町村 → 町丁目 の順に並べる。
  const base = joinAddressParts([
    properties.prefectureName,
    properties.cityName,
    properties.townName,
    properties.blockName,
  ]);

  // 建物名と番地は数字だけなので `joinAddressParts` を通すと落ちるため、
  // 直接連結する。
  const building = (properties.buildingName ?? '').toString().trim();
  const buildingNumber = (properties.buildingNumber ?? '').toString().trim();
  const detail = [building, buildingNumber].filter(Boolean).join(' ');

  const structured = [base, detail].filter(Boolean).join(' ');
  return structured || (properties.address ?? '').toString().trim();
}

/**
 * 1 点の住所を取得する。
 *
 * Nominatim を先に試し、失敗したときだけ BigDataCloud と国土地理院を
 * 並列で試す。いずれも空なら住所不明として空文字を返す。
 */
export async function reverseGeocode(
  coordinate: Coordinate,
  signal?: AbortSignal,
): Promise<string> {
  const key = cacheKey(coordinate);
  const cached = readCache(key);
  if (cached !== null) return cached;

  let address = '';
  try {
    address = await nominatimReverse(coordinate, signal);
  } catch {
    address = '';
  }

  if (!address && !signal?.aborted) {
    // 別ホストなので同時に叩ける。待ち時間は=max になるだけ。
    const [bigDataCloud, gsi] = await Promise.all([
      bigDataCloudReverse(coordinate, signal).catch(() => ''),
      gsiReverse(coordinate, signal).catch(() => ''),
    ]);
    address = gsi || bigDataCloud;
  }

  if (signal?.aborted) return address;

  writeCache(key, address);
  return address;
}

/** 配列を上限付き並列で処理する。 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      out[index] = await worker(items[index]);
    }
  });

  await Promise.all(runners);
  return out;
}

/**
 * 住所が無い結果に逆ジオコーディングで住所を足す。
 *
 * OSM の `addr:*` タグが無い店舗が多いため、上限を設けて補完する。
 * 補完できたぶんから順に `onAddress` で通知し、届いた順に画面へ反映できる。
 */
export async function enrichAddresses(
  results: SearchResult[],
  onAddress?: (result: SearchResult) => void,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const missing = results.filter((result) => !result.address).slice(0, REVERSE_GEOCODE_LIMIT);
  if (missing.length === 0) return results;

  const byId = new Map<string, string>();

  await mapWithConcurrency(
    missing,
    REVERSE_GEOCODE_CONCURRENCY,
    async (result) => {
      try {
        const address = await reverseGeocode(
          {
            latitude: result.latitude,
            longitude: result.longitude,
          },
          signal,
        );
        if (!address) return;

        byId.set(result.id, address);
        // 1 件ずつ通知して、結果の到着順に画面を更新できるようにする。
        onAddress?.({ ...result, address });
      } catch {
        // 補完に失敗しても結果自体は残す。
      }
    },
  );

  return results.map((result) => {
    const address = byId.get(result.id);
    return address ? { ...result, address } : result;
  });
}

/**
 * 国土地理院の住所検索 API で**前方検索** (文字列 → 座標) を行う。
 *
 * `q=` に「lat,lon」を渡すと逆ジオコーディングになるが、
 * 自由文字列 (「丸の内1丁目」など) を渡すと住所の前方検索になる。
 * GeoJSON (FeatureCollection) で返るので、それを SearchResult に正規化する。
 *
 * - `properties.title` : 「東京都千代田区丸の内1-9-1」のような正式住所
 * - `geometry.coordinates` : [経度, 緯度] の順
 *
 * ハイブリッド並列検索 (geocoding.searchPlacesHybrid) の 1 ソースとして使い、
 * 失敗しても他のソースで検索を続けるため、ここでは例外を握りつぶさない
 * (呼び出し側で allSettled する)。
 */
export async function gsiForwardSearch(
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const response = await fetchWithTimeout(
    `${GSI_ADDRESS_SEARCH_ENDPOINT}?q=${encodeURIComponent(trimmed)}`,
    {},
    REVERSE_TIMEOUT_MS,
    signal,
  );
  if (!response.ok) return [];

  const json = await response.json();
  // この API は生の Feature 配列を返す (GeoJSON FeatureCollection ではない)。
  const features: any[] = Array.isArray(json)
    ? json
    : Array.isArray(json?.features)
      ? json.features
      : [];

  const results: SearchResult[] = [];
  for (const feature of features) {
    const coords = feature?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const longitude = Number(coords[0]);
    const latitude = Number(coords[1]);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue;

    const title = (feature?.properties?.title ?? '').toString().trim();
    if (!title) continue;

    results.push({
      id: `gsi:${longitude.toFixed(6)},${latitude.toFixed(6)}:${title.slice(0, 24)}`,
      name: title,
      address: title,
      latitude,
      longitude,
      kind: '住所',
    });
  }
  return results;
}
