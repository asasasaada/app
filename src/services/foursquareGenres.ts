/**
 * ジャンル検索の Foursquare 対応表。
 *
 * Foursquare Places API の `query` は **英語** のカテゴリ名・店舗名，才会
 * 検索に効く。日本語のジャンル語 (「コンビニ」「公園」…) をそのまま渡すと
 * 検索語が無視され、「現在地近くの無関係な施設」しか返らない
 * (実測: `query=コンビニ` は駅やオフィスばかり、`query=カフェ` も
 * 鉄道駅や惣菜店ばかりになる)。
 *
 * そのためジャンルごとに次を固定している。
 *
 * - `query`: Foursquare に渡す英語の検索語
 * - `categoryIds`: 結果として残す Foursquare カテゴリ ID
 *   (`fsq_category_id`)。カテゴリ ID は表示言語に依存しないので安定している。
 *
 * カテゴリ ID による絞り込みは、たとえば `query=train station` の結果に
 * 「鉄道駅」以外の大量のもの (観光案内所・コンビニ…) が混ざるのを防ぐ。
 */

/** ジャンル 1 件の Foursquare 対応情報。 */
interface FoursquareGenre {
  /** Foursquare に渡す英語クエリ。 */
  query: string;
  /** 結果として残すカテゴリ ID (`fsq_category_id`)。 */
  categoryIds: string[];
}

/** カテゴリ ID の意味 (保守用)。 */
const CATEGORY = {
  コンビニ: '4d954b0ea243a5684a65b473',
  スーパーマーケット: '52f2ab2ebcbc57f1066b8b46',
  ディスカウントストア: '52dea92d3cf9994f4e043dbb',
  カフェ: '4bf58dd8d48988d16d941735',
  コーヒーショップ: '4bf58dd8d48988d1e0931735',
  鉄道駅: '4bf58dd8d48988d129951735',
  公園: '4bf58dd8d48988d163941735',
  庭園: '4bf58dd8d48988d15a941735',
  遊び場: '4bf58dd8d48988d1e7941735',
  病院: '4bf58dd8d48988d196941735',
  医院: '4bf58dd8d48988d177941735',
  診療所: '63be6904847c3692a84b9bbe',
  整形外科医: '63be6904847c3692a84b9bd5',
  公衆トイレ: '5744ccdfe4b0c0459246b4c4',
  薬局: '4bf58dd8d48988d10f951735',
  ドラッグストア: '5745c2e4498e11e7bccabdbd',
  郵便局: '4bf58dd8d48988d172941735',
  銀行: '4bf58dd8d48988d10a951735',
  ATM: '52f2ab2ebcbc57f1066b8b56',
  駐車場: '4c38df4de52ce0d596b336e1',
  レストラン: '4d4b7105d754a06374d81259',
  和食店: '4bf58dd8d48988d111941735',
  洋食レストラン: '55a59bace4b013909087cb36',
  中華料理店: '4bf58dd8d48988d145941735',
  インド料理店: '4bf58dd8d48988d10f941735',
  フランス料理店: '4bf58dd8d48988d10c941735',
  タイ料理店: '4bf58dd8d48988d149941735',
  寿司屋: '4bf58dd8d48988d1d2949735',
  ピッツェリア: '4bf58dd8d48988d1ca941735',
  カレーライス店: '55a59bace4b013909087cb30',
  シーフードレストラン: '4bf58dd8d48988d1ce941735',
  ファーストフード店: '4bf58dd8d48988d16e941735',
  ハンバーガーレストラン: '4bf58dd8d48988d16c941735',
  ホテル: '4bf58dd8d48988d1fa931735',
  B_AND_Bホテル: '4bf58dd8d48988d1f8931735',
  図書館: '4bf58dd8d48988d12f941735',
  大学の図書館: '4bf58dd8d48988d1a7941735',
  市役所: '4bf58dd8d48988d129951735',
  警察署: '4bf58dd8d48988d12e941735',
  消防署: '4bf58dd8d48988d12c941735',
  小学校: '4f4533804b9074f6e4fb0105',
  中学校: '4f4533814b9074f6e4fb0106',
  高校: '4bf58dd8d48988d13d941735',
  専門学校: '4bf58dd8d48988d1ad941735',
  音楽学校: '4f04b10d2fb6e1c99f3db0be',
  語学学校: '52e81612bcbc57f1066b7a48',
  保育園: '4f4533814b9074f6e4fb0107',
  デイケア: '4f4532974b9074f6e4fb0104',
  専門学校短大大学: '4d4b7105d754a06374d81259',
  大学: '4bf58dd8d48988d1ae941735',
  コミュニティカレッジ: '4bf58dd8d48988d1a2949735',
  ガソリンスタンド: '4bf58dd8d48988d113951735',
  市場: '50be8ee891d4fa8dcc7199a7',
  魚市場: '4bf58dd8d48988d10e951735',
  農産物直売所: '4bf58dd8d48988d1fa941735',
  フリーマーケット: '4bf58dd8d48988d1f7941735',
  書店: '4bf58dd8d48988d114951735',
  古本屋: '52f2ab2ebcbc57f1066b8b30',
  クリーニング店: '4bf58dd8d48988d1fc941735',
  コインランドリー: '52f2ab2ebcbc57f1066b8b33',
} as const;

/**
 * ジャンルラベル → Foursquare の対応表。
 *
 * キーは `overpass.ts` の `GENRE_RULES` の `label` と一致させる。
 * ここに無いジャンル (駐輪場など) は Foursquare を使わず、
 * Overpass / Photon の結果だけで答える。
 */
export const FOURSQUARE_GENRES: Record<string, FoursquareGenre> = {
  コンビニ: {
    query: 'convenience store',
    categoryIds: [CATEGORY.コンビニ],
  },
  スーパー: {
    query: 'supermarket',
    categoryIds: [CATEGORY.スーパーマーケット, CATEGORY.ディスカウントストア],
  },
  カフェ: {
    query: 'cafe',
    categoryIds: [CATEGORY.カフェ, CATEGORY.コーヒーショップ],
  },
  駅: {
    query: 'train station',
    categoryIds: [CATEGORY.鉄道駅],
  },
  公園: {
    query: 'park',
    categoryIds: [CATEGORY.公園, CATEGORY.庭園, CATEGORY.遊び場],
  },
  病院: {
    query: 'hospital',
    categoryIds: [CATEGORY.病院, CATEGORY.医院, CATEGORY.診療所, CATEGORY.整形外科医],
  },
  トイレ: {
    query: 'public restroom',
    categoryIds: [CATEGORY.公衆トイレ],
  },
  薬局: {
    query: 'pharmacy',
    categoryIds: [CATEGORY.薬局, CATEGORY.ドラッグストア],
  },
  郵便局: {
    query: 'post office',
    categoryIds: [CATEGORY.郵便局],
  },
  銀行: {
    query: 'bank',
    categoryIds: [CATEGORY.銀行, CATEGORY.ATM],
  },
  駐車場: {
    query: 'parking lot',
    categoryIds: [CATEGORY.駐車場],
  },
  レストラン: {
    query: 'japanese restaurant',
    categoryIds: [
      CATEGORY.レストラン,
      CATEGORY.和食店,
      CATEGORY.洋食レストラン,
      CATEGORY.中華料理店,
      CATEGORY.インド料理店,
      CATEGORY.フランス料理店,
      CATEGORY.タイ料理店,
      CATEGORY.寿司屋,
      CATEGORY.ピッツェリア,
      CATEGORY.カレーライス店,
      CATEGORY.シーフードレストラン,
    ],
  },
  ファストフード: {
    query: 'fast food restaurant',
    categoryIds: [CATEGORY.ファーストフード店, CATEGORY.ハンバーガーレストラン],
  },
  ホテル: {
    query: 'hotel',
    categoryIds: [CATEGORY.ホテル, CATEGORY.B_AND_Bホテル],
  },
  図書館: {
    query: 'library',
    categoryIds: [CATEGORY.図書館, CATEGORY.大学の図書館],
  },
  市役所: {
    query: 'city hall',
    categoryIds: [CATEGORY.市役所],
  },
  警察署: {
    query: 'police station',
    categoryIds: [CATEGORY.警察署],
  },
  消防署: {
    query: 'fire station',
    categoryIds: [CATEGORY.消防署],
  },
  学校: {
    query: 'school',
    categoryIds: [
      CATEGORY.小学校,
      CATEGORY.中学校,
      CATEGORY.高校,
      CATEGORY.専門学校,
      CATEGORY.音楽学校,
      CATEGORY.語学学校,
      CATEGORY.保育園,
    ],
  },
  大学: {
    query: 'university',
    categoryIds: [
      CATEGORY.大学,
      CATEGORY.専門学校短大大学,
      CATEGORY.コミュニティカレッジ,
    ],
  },
  保育園: {
    query: 'daycare',
    categoryIds: [CATEGORY.デイケア],
  },
  ガソリンスタンド: {
    query: 'gas station',
    categoryIds: [CATEGORY.ガソリンスタンド],
  },
  市場: {
    query: 'market',
    categoryIds: [
      CATEGORY.市場,
      CATEGORY.魚市場,
      CATEGORY.農産物直売所,
      CATEGORY.フリーマーケット,
    ],
  },
  書店: {
    query: 'bookstore',
    categoryIds: [CATEGORY.書店, CATEGORY.古本屋],
  },
  洗濯屋: {
    query: 'laundry',
    categoryIds: [CATEGORY.クリーニング店, CATEGORY.コインランドリー],
  },
};

