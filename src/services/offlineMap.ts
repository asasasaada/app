import {
  OfflineManager,
  type OfflinePack,
  type OfflinePackDownloadState,
} from '@maplibre/maplibre-react-native';
import {
  MAP_STYLE_DARK_URL,
  MAP_STYLE_URL,
  OFFLINE_MAP_HALF_EXTENT_M,
  OFFLINE_MAP_MAX_ZOOM,
  OFFLINE_MAP_MIN_ZOOM,
} from '../config';
import type { Coordinate } from '../types';

/** 1 緯度あたりの距離 (m)。 */
const METERS_PER_DEGREE = 111320;

/** オフラインパックの要約 (画面表示用)。 */
export interface OfflinePackSummary {
  id: string;
  /** 表示用の名前。 */
  label: string;
  /** ダウンロード状態。 */
  state: OfflinePackDownloadState;
  /** 完了の割合 (0〜100)。 */
  percentage: number;
  /** 取得済みタイル数。 */
  tileCount: number;
  /** 取得済みサイズ (bytes)。 */
  sizeBytes: number;
  /** 保存した範囲 (west, south, east, north)。 */
  bounds: [number, number, number, number];
  /** 保存した日時 (epoch ms)。 */
  createdAt: number | null;
  /** どの配色のスタイルで保存したか。 */
  theme: 'light' | 'dark';
}

/**
 * 指定した地点を中心とする正方形の範囲を求める (west, south, east, north)。
 *
 * 縦横ともに OFFLINE_MAP_HALF_EXTENT_M × 2 の大きさ
 * (既定では 5km 四方) になる。
 */
function squareBounds(center: Coordinate): [number, number, number, number] {
  const latSpan = OFFLINE_MAP_HALF_EXTENT_M / METERS_PER_DEGREE;
  // 経度 1 度あたりの距離は緯度によって短くなるため cos で割る。
  const cosLat = Math.max(0.01, Math.cos((center.latitude * Math.PI) / 180));
  const lonSpan = latSpan / cosLat;

  return [
    center.longitude - lonSpan,
    center.latitude - latSpan,
    center.longitude + lonSpan,
    center.latitude + latSpan,
  ];
}

/** オフラインパック 1 件を表示用の要約へ変換する。 */
async function toSummary(pack: OfflinePack): Promise<OfflinePackSummary> {
  const metadata = (pack.metadata ?? {}) as Record<string, unknown>;

  let state: OfflinePackDownloadState = 'inactive';
  let percentage = 0;
  let tileCount = 0;
  let sizeBytes = 0;

  try {
    const status = await pack.status();
    state = status.state;
    percentage = status.percentage;
    tileCount = status.completedTileCount;
    sizeBytes = status.completedTileSize;
  } catch {
    // 既に消されたパックの場合は「停止中」のまま扱う。
  }

  return {
    id: pack.id,
    label: typeof metadata.label === 'string' ? metadata.label : 'オフラインマップ',
    state,
    percentage,
    tileCount,
    sizeBytes,
    bounds: pack.bounds,
    createdAt: typeof metadata.createdAt === 'number' ? metadata.createdAt : null,
    theme: metadata.theme === 'dark' ? 'dark' : 'light',
  };
}

/** 保存済みのオフラインパックをすべて読み込む。 */
export async function loadOfflinePacks(): Promise<OfflinePackSummary[]> {
  try {
    const packs = await OfflineManager.getPacks();
    return await Promise.all(packs.map(toSummary));
  } catch (error) {
    throw new Error(
      `オフラインマップを読み込めませんでした: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/**
 * 現在地周辺 (約5km四方) のオフラインパックをダウンロードする。
 *
 * 地図のスタイルは URL で指定する必要がある。
 * 画面では日本語ラベルの調整したスタイル JSON を使っているが、
 * タイルの URL は同じなので、保存したタイルはそのまま地図で利用できる。
 */
export async function downloadOfflineArea(
  center: Coordinate,
  theme: 'light' | 'dark',
  onProgress: (percentage: number) => void,
  onError: (message: string) => void,
): Promise<OfflinePack> {
  const mapStyle = theme === 'dark' ? MAP_STYLE_DARK_URL : MAP_STYLE_URL;

  try {
    return await OfflineManager.createPack(
      {
        mapStyle,
        bounds: squareBounds(center),
        minZoom: OFFLINE_MAP_MIN_ZOOM,
        maxZoom: OFFLINE_MAP_MAX_ZOOM,
        metadata: {
          label: '現在地周辺',
          centerLat: center.latitude,
          centerLon: center.longitude,
          theme,
          createdAt: Date.now(),
        },
      },
      (_pack, status) => onProgress(status.percentage),
      (_pack, error) => onError(error.message),
    );
  } catch (error) {
    throw new Error(
      `オフラインマップをダウンロードできませんでした: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

/** オフラインパックを削除する。 */
export async function deleteOfflinePack(id: string): Promise<void> {
  await OfflineManager.deletePack(id);
}

/** 同じ範囲のパックがすでに保存されているか。 */
export function hasPackFor(packs: OfflinePackSummary[], center: Coordinate): boolean {
  const target = squareBounds(center);
  return packs.some((pack) => {
    const [west, south, east, north] = pack.bounds;
    return (
      Math.abs(west - target[0]) < 1e-6 &&
      Math.abs(south - target[1]) < 1e-6 &&
      Math.abs(east - target[2]) < 1e-6 &&
      Math.abs(north - target[3]) < 1e-6
    );
  });
}

/** ダウンロード状態の表示用ラベル。 */
export function offlineStateLabel(state: OfflinePackDownloadState): string {
  if (state === 'complete') return '完了';
  if (state === 'active') return 'ダウンロード中';
  return '停止中';
}
