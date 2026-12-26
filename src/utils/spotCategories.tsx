/**
 * スポット検索 (クイックカテゴリ / ルート沿い検索) 用の
 * カテゴリ定義とアイコンの対応表。
 *
 * チップ・検索結果行・地図ピン・ミニカードのすべてで同じ
 * アイコンを使うため、ここに 1 か所にまとめる。
 *
 * トイレだけは Ionicons に適したグリフが無いため
 * MaterialCommunityIcons の `toilet` を使う。
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type * as React from 'react';
import type { SearchResult } from '../types';

/** アイコンの種類 (どのフォントから引くか)。 */
export type SpotIcon =
  | { set: 'ion'; name: React.ComponentProps<typeof Ionicons>['name'] }
  | { set: 'mci'; name: React.ComponentProps<typeof MaterialCommunityIcons>['name'] };

/** 検索シートに置くクイックカテゴリの定義。 */
export interface QuickCategory {
  /** チップの表示ラベル。 */
  label: string;
  /** Overpass / Foursquare のジャンル判定に渡す語 (overpass.GENRE_RULES)。 */
  genreQuery: string;
  /** チップ・ピン・ミニカード共通のアイコン。 */
  icon: SpotIcon;
}

/** クイックカテゴリ (横スクロールのガラス風チップ)。 */
export const QUICK_CATEGORIES: QuickCategory[] = [
  { label: 'コンビニ', genreQuery: 'コンビニ', icon: { set: 'ion', name: 'storefront-outline' } },
  {
    label: 'スーパー・買い物',
    genreQuery: 'スーパー',
    icon: { set: 'ion', name: 'cart-outline' },
  },
  { label: 'カフェ・喫茶', genreQuery: 'カフェ', icon: { set: 'ion', name: 'cafe-outline' } },
  {
    label: 'レストラン・食事',
    genreQuery: 'レストラン',
    icon: { set: 'ion', name: 'restaurant-outline' },
  },
  { label: 'トイレ', genreQuery: 'トイレ', icon: { set: 'mci', name: 'toilet' } },
  {
    label: '駅・バス停',
    genreQuery: '駅・バス停',
    icon: { set: 'ion', name: 'bus-outline' },
  },
  { label: '公園', genreQuery: '公園', icon: { set: 'ion', name: 'leaf-outline' } },
  {
    label: 'ドラッグストア',
    genreQuery: 'ドラッグストア',
    icon: { set: 'ion', name: 'medkit-outline' },
  },
];

/** カテゴリ語 → アイコンの対応表 (検索結果行・ピンの推定に使う)。 */
const ICON_BY_KEYWORD: [string[], SpotIcon][] = [
  [['コンビニ'], { set: 'ion', name: 'storefront-outline' }],
  [['スーパー', '食料品', 'デパート', '買い物'], { set: 'ion', name: 'cart-outline' }],
  [['カフェ', '喫茶', 'パン'], { set: 'ion', name: 'cafe-outline' }],
  [
    ['レストラン', '食堂', 'ラーメン', 'すし', 'そば', 'うどん', 'ファストフード', '居酒屋', 'バー', 'パブ', 'ピザ', '食事'],
    { set: 'ion', name: 'restaurant-outline' },
  ],
  [['トイレ'], { set: 'mci', name: 'toilet' }],
  [['駅', 'バス', '停留所', '乗り換え'], { set: 'ion', name: 'bus-outline' }],
  [['公園', '庭園', '広場', '遊び場'], { set: 'ion', name: 'leaf-outline' }],
  [['ドラッグストア', '薬局', '薬'], { set: 'ion', name: 'medkit-outline' }],
  [['病院', 'クリニック', '医院'], { set: 'ion', name: 'medical-outline' }],
  [['郵便局', 'ポスト'], { set: 'ion', name: 'mail-outline' }],
  [['銀行', 'ATM'], { set: 'ion', name: 'business-outline' }],
  [['駐車場', 'パーキング'], { set: 'ion', name: 'car-outline' }],
  [['駐輪場'], { set: 'ion', name: 'bicycle-outline' }],
  [['ホテル', '旅館'], { set: 'ion', name: 'bed-outline' }],
];

/**
 * 検索結果 1 件のカテゴリ名 (`categoryLabel` / `kind`) から
 * 表示用アイコンを推定する。判別できないときは汎用のピン。
 */
export function spotIconFor(place: Pick<SearchResult, 'categoryLabel' | 'kind'>): SpotIcon {
  const label = `${place.categoryLabel ?? ''} ${place.kind ?? ''}`;
  if (label.trim().length === 0) return { set: 'ion', name: 'location-outline' };

  for (const [keywords, icon] of ICON_BY_KEYWORD) {
    if (keywords.some((keyword) => label.includes(keyword))) return icon;
  }
  return { set: 'ion', name: 'location-outline' };
}

/** クイックカテゴリのアイコンを描画する。 */
export function SpotCategoryIcon({
  icon,
  size,
  color,
}: {
  icon: SpotIcon;
  size: number;
  color: string;
}): React.JSX.Element {
  if (icon.set === 'mci') {
    return <MaterialCommunityIcons name={icon.name} size={size} color={color} />;
  }
  return <Ionicons name={icon.name} size={size} color={color} />;
}
