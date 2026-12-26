import type { HistoryEntry, SavedPlace, SearchResult } from '../types';

/**
 * 保存した地点を検索結果の形へ変換する。
 *
 * 保存データ (`SavedPlace`) と画面側 (`SearchResult`) は形が違うため、
 * ルート探索に渡すときはここ.convert する。
 */
export function savedPlaceToSearchResult(place: SavedPlace): SearchResult {
  return {
    id: place.id,
    name: place.name,
    address: place.address,
    latitude: place.lat,
    longitude: place.lon,
  };
}

/** 履歴の 1 件を検索結果の形へ変換する。 */
export function historyToSearchResult(entry: HistoryEntry): SearchResult {
  return {
    id: entry.id,
    name: entry.name,
    address: entry.address,
    latitude: entry.lat,
    longitude: entry.lon,
  };
}

