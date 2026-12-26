/**
 * 地図を長押しした地点の場所を特定する。
 *
 * 0. 地図タイルに描画中の POI 名 (`queryRenderedFeatures` の結果)
 *    があれば**最優先**で採用する (オフラインでも即座に決まる)
 * 1. Foursquare Places API (半径 **12m**) で最寄りの施設・店舗を探す
 *    - 本当に建物・店舗の真上をピンポイントで長押しした時のみ施設名を採用
 * 2. 無ければ Overpass (半径 **30m**) で建物名・施設名を探す
 * 3. さらに無ければ国土地理院 / Nominatim の逆ジオコーディングで住所を調べる
 *
 * どの段階でも止まることはなく、必ず 1 つの結果 (場所) を返す。
 */

import { FOURSQUARE_NEARBY_RADIUS_M, OVERPASS_BUILDING_RADIUS_M } from '../config';
import type { Coordinate, SearchResult } from '../types';
import { reverseGeocode } from './addresses';
import { findFoursquarePlaceNear } from './foursquare';
import { searchOverpassNearbyNames } from './overpass';

/**
 * 指定した地点の場所を特定する。
 *
 * @param coordinate 長押しした座標。
 * @param signal 処理を中断するためのシグナル。
 * @param tileName 地図タイルから引き抜いた施設名・建物名 (あれば最優先)。
 */
export async function lookupPlaceAt(
  coordinate: Coordinate,
  signal?: AbortSignal,
  tileName?: string,
): Promise<SearchResult> {
  // --- 0. 地図タイルの POI 名 (最優先) ---
  if (tileName && tileName.trim().length > 0) {
    const name = tileName.trim();
    // 住所は 2 行目のサブテキスト用に取得する (失敗しても止まらない)。
    const address = await reverseGeocode(coordinate, signal).catch(() => '');
    return {
      id: `tile:${coordinate.latitude.toFixed(6)},${coordinate.longitude.toFixed(6)}`,
      name,
      address,
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      categoryLabel: '地図上の施設',
    };
  }

  // --- 1. Foursquare (第一候補) ---
  const foursquare = await findFoursquarePlaceNear(
    coordinate,
    FOURSQUARE_NEARBY_RADIUS_M,
    signal,
  ).catch(() => null);

  if (foursquare) {
    // 住所が空のときだけ逆ジオコーディングで補完する。
    if (!foursquare.address) {
      const address = await reverseGeocode(coordinate, signal).catch(() => '');
      if (address) foursquare.address = address;
    }
    return foursquare;
  }

  // --- 2. Overpass で建物名・施設名を探す ---
  const nearby = await searchOverpassNearbyNames(
    coordinate,
    OVERPASS_BUILDING_RADIUS_M,
    signal,
  ).catch(() => [] as SearchResult[]);

  const named = nearby[0];
  if (named) {
    // --- 3. 住所 (国土地理院 → Nominatim → BigDataCloud) ---
    // Overpass で住所が取れているときは逆ジオコーディングを呼ばない。
    const address = named.address
      ? ''
      : await reverseGeocode(coordinate, signal).catch(() => '');

    return {
      ...named,
      address: named.address || address,
      categoryLabel: named.categoryLabel ?? '建物',
    };
  }

  // 建物名も取れなかったときは、住所だけで地点を特定する。
  const address = await reverseGeocode(coordinate, signal).catch(() => '');

  // 建物名も住所も取れなかったときは、地点そのものを表示する。
  return {
    id: `pin:${coordinate.latitude.toFixed(6)},${coordinate.longitude.toFixed(6)}`,
    name: address || '地図上の地点',
    address,
    latitude: coordinate.latitude,
    longitude: coordinate.longitude,
    categoryLabel: '指定した地点',
  };
}
