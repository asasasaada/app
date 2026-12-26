import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { Coordinate, SearchResult } from '../types';
import { haversine } from '../utils/geo';

/** Yahoo! Client ID を保存する AsyncStorage キー。 */
const CLIENT_ID_KEY = 'personalnav.yahooClientId.v1';

/** Client ID を AsyncStorage から読み出す (未設定なら空文字)。 */
export async function loadYahooClientId(): Promise<string> {
  try {
    return (await AsyncStorage.getItem(CLIENT_ID_KEY)) ?? '';
  } catch {
    return '';
  }
}

/** Client ID を AsyncStorage へ保存する (空文字で実質クリア)。 */
export async function saveYahooClientId(clientId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(CLIENT_ID_KEY, clientId.trim());
  } catch {
    // 保存に失敗してもアプリは動き続ける。
  }
}

/**
 * Yahoo! ローカルサーチ API (YOLP) クライアント。
 *
 * 設定画面で保存した **Yahoo! Client ID** があるときだけ動く。
 * 現在地中心 (`lat` / `lon`) + 距離順 (`sort=dist`) で検索するため、
 * 近い店舗が必ず上位に来る。Web 版は CORS 制限があるため
 * 動的な `<script>` タグによる **JSONP フォールバック** で呼ぶ
 * (AsyncStorage に保存して再利用する)。
 *
 * - `https://map.yahooapis.jp/search/local/V1/localSearch`
 * - 1 度のリクエストで最大 20 件 (`results=20`)
 */

/** 1 リクエストで取得する最大件数。 */
const YAHOO_RESULTS = 20;

/** タイムアウト (ms)。 */
const YAHOO_TIMEOUT_MS = 8000;

/** JSONP コールバック名に使う連番 (複数同時実行での衝突回避)。 */
let jsonpSequence = 0;

/** YOLP localSearch の応答 (使う部分だけの緩い型)。 */
interface YahooLocalResponse {
  Feature?: {
    Id?: string;
    Name?: string;
    Geometry?: {
      Coordinates?: string;
      Distance?: string;
    };
    Property?: {
      Address?: string;
      Catchcopy?: string;
      Cassias?: { Cd?: string }[];
    };
  }[];
  Error?: { Code?: string; Message?: string }[];
}

/** YOLP の座標文字列「経度,緯度」(lon first) を Coordinate にする。 */
function parseCoordinates(raw: string | undefined): Coordinate | null {
  if (!raw) return null;
  const parts = raw.split(',');
  if (parts.length < 2) return null;
  const longitude = Number(parts[0]);
  const latitude = Number(parts[1]);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  return { latitude, longitude };
}

/** YOLP の検索 URL を組み立てる (native の fetch 用)。 */
function buildLocalSearchUrl(
  appId: string,
  query: string,
  center: Coordinate,
): string {
  const params = new URLSearchParams({
    appid: appId,
    query,
    lat: center.latitude.toFixed(6),
    lon: center.longitude.toFixed(6),
    sort: 'dist',
    results: String(YAHOO_RESULTS),
    output: 'json',
  });
  return `https://map.yahooapis.jp/search/local/V1/localSearch?${params.toString()}`;
}

/** YOLP 応答を SearchResult[] にする。 */
function normalizeYahooResponse(
  json: YahooLocalResponse,
  center: Coordinate,
): SearchResult[] {
  if (!json || !Array.isArray(json.Feature)) return [];
  const results: SearchResult[] = [];

  for (const feature of json.Feature) {
    const coordinate = parseCoordinates(feature?.Geometry?.Coordinates);
    if (coordinate == null) continue;
    const name = (feature?.Name ?? '').trim();
    if (name.length === 0) continue;
    const distanceM = Number(feature?.Geometry?.Distance);
    results.push({
      id: `yahoo:${feature?.Id ?? `${coordinate.latitude.toFixed(6)},${coordinate.longitude.toFixed(6)}`}`,
      name,
      address: (feature?.Property?.Address ?? '').trim(),
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      // YOLP が返す距離 (m) があれば使う。無い場合は呼び出し側で再計算。
      distance: Number.isFinite(distanceM) && distanceM > 0
        ? distanceM
        : haversine(center, coordinate),
      categoryLabel: 'Yahoo! 検索',
    });
  }
  return results;
}

/**
 * Web 用の JSONP 呼び出し (CORS 回避)。
 *
 * 動的な `<script>` タグを作り、`callback=__yolpLocalJsonp<時刻><連番>` で
 * グローバル関数を受け取る。成功・失敗 (タイムアウト) どちらでも
 * 後片付けする。
 */
function fetchViaJsonp(url: string): Promise<YahooLocalResponse> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new Error('document unavailable'));
      return;
    }
    jsonpSequence += 1;
    const callbackName = `__yolpLocalJsonp${Date.now().toString(36)}${jsonpSequence}`;
    const separator = url.includes('?') ? '&' : '?';
    const script = document.createElement('script');
    let settled = false;

    const cleanup = (): void => {
      settled = true;
      const globalScope = globalThis as unknown as Record<string, unknown>;
      delete globalScope[callbackName];
      script.remove();
      window.clearTimeout(timer);
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      cleanup();
      reject(new Error('yahoo local jsonp timeout'));
    }, YAHOO_TIMEOUT_MS);

    (globalThis as unknown as Record<string, unknown>)[callbackName] = (
      json: YahooLocalResponse,
    ) => {
      if (settled) return;
      cleanup();
      resolve(json);
    };

    script.src = `${url}${separator}callback=${callbackName}`;
    script.onerror = () => {
      if (settled) return;
      cleanup();
      reject(new Error('yahoo local jsonp failed'));
    };
    document.body.appendChild(script);
  });
}

/**
 * Yahoo! ローカルサーチで周辺スポットを検索する (現在地中心・距離順)。
 *
 * Client ID が無い・空のときは [] を返す (OSM 側だけで検索を続ける)。
 * 通信エラーのときも [] を返す (ハイブリッド統合の 1 源として失敗許容)。
 */
export async function searchYahooLocalSpots(
  query: string,
  center: Coordinate,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const appId = await loadYahooClientId();
  if (appId == null || appId.trim().length === 0) return [];

  const url = buildLocalSearchUrl(appId.trim(), trimmed, center);

  try {
    const json =
      Platform.OS === 'web'
        ? await fetchViaJsonp(url)
        : await (async () => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), YAHOO_TIMEOUT_MS);
            const onAbort = (): void => controller.abort();
            signal?.addEventListener('abort', onAbort);
            try {
              const response = await fetch(url, { signal: controller.signal });
              if (!response.ok) return null;
              return (await response.json()) as YahooLocalResponse;
            } finally {
              clearTimeout(timer);
              signal?.removeEventListener('abort', onAbort);
            }
          })();

    if (json == null) return [];
    return normalizeYahooResponse(json, center);
  } catch {
    // キャンセルはそのまま伝播 (上位の世代管理で破棄される)。
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return [];
  }
}
