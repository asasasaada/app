/**
 * OSM の施設種別から日本語のカテゴリ名を作るための対応表。
 *
 * Overpass / Photon / Nominatim が返す `shop` `amenity` `railway` などの
 * タグ値は英語なので、画面にはそのままでは出せない。
 * ここでは「表示用の正式名」と「検索フィルターのチップ用の短い名前」を
 * 用意して、翻訳済みの日本語名へ差し替える。
 */

/** カテゴリの表示名。 */
interface CategoryInfo {
  /** 正式な表示名 (例: コンビニエンスストア)。 */
  label: string;
  /** チップ用の短い名前 (例: コンビニ)。 */
  short: string;
}

/**
 * タグ値 → カテゴリ名 の対応表。
 *
 * 同じ値が複数のタグで使われるものは 1 つにまとめている
 * (例: `shop=pharmacy` と `amenity=pharmacy` はどちらも「薬局」)。
 */
const CATEGORY_BY_VALUE: Record<string, CategoryInfo> = {
  /* --- shop --- */
  convenience: { label: 'コンビニエンスストア', short: 'コンビニ' },
  supermarket: { label: 'スーパー', short: 'スーパー' },
  grocery: { label: '食料品店', short: '食料品店' },
  cafe: { label: 'カフェ', short: 'カフェ' },
  bakery: { label: 'パン屋', short: 'パン屋' },
  restaurant: { label: 'レストラン', short: 'レストラン' },
  fast_food: { label: 'ファストフード', short: 'ファストフード' },
  bar: { label: 'バー', short: 'バー' },
  pub: { label: 'パブ', short: 'パブ' },
  izakaya: { label: '居酒屋', short: '居酒屋' },
  ramen: { label: 'ラーメン店', short: 'ラーメン' },
  sushi: { label: 'すし店', short: 'すし' },
  pizza: { label: 'ピザ店', short: 'ピザ' },
  soba: { label: 'そば屋', short: 'そば' },
  udon: { label: 'うどん屋', short: 'うどん' },
  curry: { label: 'カレー屋', short: 'カレー' },
  pharmacy: { label: '薬局', short: '薬局' },
  chemist: { label: '薬局', short: '薬局' },
  books: { label: '書店', short: '書店' },
  laundry: { label: '洗濯屋', short: '洗濯屋' },
  dry_cleaning: { label: 'クリーニング', short: 'クリーニング' },
  butcher: { label: '精肉店', short: '精肉店' },
  greengrocer: { label: '青果店', short: '青果店' },
  hairdresser: { label: '美容院', short: '美容院' },
  beauty: { label: '美容室', short: '美容室' },
  clothing: { label: '衣料品店', short: '衣料品店' },
  shoes: { label: '靴店', short: '靴店' },
  electronics: { label: '家電量販店', short: '家電' },
  mobile_phone: { label: '携帯電店', short: '携帯' },
  furniture: { label: '家具店', short: '家具' },
  hardware: { label: '五金店', short: '五金' },
  department_store: { label: '百貨店', short: '百貨店' },
  florist: { label: '花屋', short: '花屋' },
  optician: { label: 'メガネ店', short: 'メガネ' },
  sports: { label: 'スポーツ用品店', short: 'スポーツ' },
  stationery: { label: '文房具店', short: '文房具' },
  toy: { label: 'おもちゃ屋', short: 'おもちゃ' },
  computer: { label: 'パソコン店', short: 'パソコン' },
  bicycle: { label: '自転車店', short: '自転車' },
  car: { label: '自動車整備工場', short: '自動車' },
  car_repair: { label: '自動車整備工場', short: '自動車' },
  alcohol: { label: '酒屋', short: '酒屋' },
  variety_store: { label: '百均', short: '百均' },

  /* --- amenity --- */
  hospital: { label: '病院', short: '病院' },
  clinic: { label: 'クリニック', short: 'クリニック' },
  doctors: { label: 'クリニック', short: 'クリニック' },
  dentist: { label: '歯科', short: '歯科' },
  veterinary: { label: '動物病院', short: '動物病院' },
  bank: { label: '銀行', short: '銀行' },
  atm: { label: 'ATM', short: 'ATM' },
  school: { label: '学校', short: '学校' },
  kindergarten: { label: '保育園', short: '保育園' },
  childcare: { label: '保育園', short: '保育園' },
  university: { label: '大学', short: '大学' },
  college: { label: '大学', short: '大学' },
  library: { label: '図書館', short: '図書館' },
  townhall: { label: '市役所', short: '市役所' },
  city_office: { label: '市役所', short: '市役所' },
  police: { label: '警察署', short: '警察署' },
  fire_station: { label: '消防署', short: '消防署' },
  post_office: { label: '郵便局', short: '郵便局' },
  post_box: { label: 'ポスト', short: 'ポスト' },
  parking: { label: '駐車場', short: '駐車場' },
  bicycle_parking: { label: '駐輪場', short: '駐輪場' },
  fuel: { label: 'ガソリンスタンド', short: 'ガソリン' },
  charging_station: { label: '充電スタンド', short: '充電' },
  toilets: { label: 'トイレ', short: 'トイレ' },
  place_of_worship: { label: '寺社', short: '寺社' },
  marketplace: { label: '市場', short: '市場' },
  bus_station: { label: 'バス停', short: 'バス停' },
  taxi: { label: 'タクシー', short: 'タクシー' },
  bicycle_rental: { label: 'レンタサイクル', short: 'レンタサイクル' },
  vending_machine: { label: '自動販売機', short: '自販機' },
  drinking_water: { label: '給水所', short: '給水所' },
  bench: { label: 'ベンチ', short: 'ベンチ' },

  /* --- railway --- */
  station: { label: '駅', short: '駅' },
  halt: { label: '駅', short: '駅' },
  subway: { label: '地下鉄', short: '地下鉄' },
  tram: { label: '路面電車', short: '電車' },
  light_rail: { label: '電車', short: '電車' },

  /* --- leisure --- */
  park: { label: '公園', short: '公園' },
  garden: { label: '公園', short: '公園' },
  playground: { label: '遊園地', short: '公園' },
  pitch: { label: 'グラウンド', short: 'グラウンド' },
  fitness_centre: { label: 'ジム', short: 'ジム' },
  swimming_pool: { label: 'プール', short: 'プール' },
  sports_centre: { label: 'スポーツ施設', short: 'スポーツ' },

  /* --- tourism --- */
  hotel: { label: 'ホテル', short: 'ホテル' },
  hostel: { label: 'ホステル', short: 'ホステル' },
  guest_house: { label: 'ゲストハウス', short: 'ゲストハウス' },
  attraction: { label: '観光名所', short: '観光' },
  museum: { label: '博物館', short: '博物館' },
  artwork: { label: 'アート作品', short: 'アート' },
  information: { label: '案内所', short: '案内所' },
  viewpoint: { label: '展望台', short: '展望台' },

  /* --- healthcare --- */
  laboratory: { label: '検査所', short: '検査所' },
  physiotherapist: { label: '接骨院', short: '接骨院' },

  /* --- building / highway --- */
  building: { label: '建物', short: '建物' },
  highway: { label: '道路', short: '道路' },
};

/**
 * タグを調べる優先順。
 *
 * 1 つの施設に複数のタグが付いていることがあるため、
 * 具体的なもの (店) から順に採用する。
 */
const TAG_PRIORITY = [
  'shop',
  'amenity',
  'railway',
  'leisure',
  'tourism',
  'healthcare',
  'office',
] as const;

/** タグ値からカテゴリ名を取り出す。該当しないときは null。 */
export function categoryInfoForValue(value?: string | null): CategoryInfo | null {
  if (!value) return null;
  const found = CATEGORY_BY_VALUE[value.trim().toLowerCase()];
  return found ?? null;
}

/**
 * タグ一式からカテゴリ名を求める。
 *
 * タグの優先順 (`shop` → `amenity` → …) に沿って最初に引けたものを使う。
 */
export function categoryInfoForTags(tags: Record<string, string>): CategoryInfo | null {
  for (const key of TAG_PRIORITY) {
    const info = categoryInfoForValue(tags[key]);
    if (info) return info;
  }
  return null;
}
