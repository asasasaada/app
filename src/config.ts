/**
 * すべての外部サービス設定。認証キー不要・無料で利用できるものだけを使用する。
 *
 * - 地図スタイル : MapTiler (APIキーあり) / OpenFreeMap (フォールバック) — ベクタータイル / スタイルともに無料・APIキー不要
 * - 住所検索     : Photon (komoot) を第一候補、Nominatim を「フォールバック」
 * - 経路探索     : OSRM 公開サーバー
 *
 * Foursquare Places API だけは API キーが必要だが、`EXPO_PUBLIC_FOURSQUARE_API_KEY`
 * が無ければ他のサービスへ自動的に切り替わる。
 */

export type TravelProfileKey = 'driving' | 'walking' | 'cycling';

/**
 * MapTiler の公開ベクタースタイル (APIキー必須)。
 *
 * - `streets-v2`        : 明るい標準スタイル (家枠・建物3D表示対応)
 * - `streets-v2-dark`   : ダークモード用スタイル (家枠・建物3D表示対応)
 *
 * 環境変数 `EXPO_PUBLIC_MAPTILER_API_KEY` が設定されていればこちらを優先し、
 * 未設定の場合は OpenFreeMap (APIキー不要) にフォールバックする。
 */
const MAPTILER_API_KEY = process.env.EXPO_PUBLIC_MAPTILER_API_KEY ?? '';

/** MapTiler ライトスタイル URL (APIキー付き)。キー未設定時は空文字になる。 */
export const MAPTILER_STYLE_LIGHT_URL = MAPTILER_API_KEY
  ? `https://api.maptiler.com/maps/streets-v2/style.json?key=${MAPTILER_API_KEY}`
  : '';

/** MapTiler ダークスタイル URL (APIキー付き)。キー未設定時は空文字になる。 */
export const MAPTILER_STYLE_DARK_URL = MAPTILER_API_KEY
  ? `https://api.maptiler.com/maps/streets-v2-dark/style.json?key=${MAPTILER_API_KEY}`
  : '';

/** 地図スタイル URL (フォールバック: OpenFreeMap)。 `liberty` / `bright` / `positron` が提供されている。 */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/**
 * ルート選択・ナビ中画面用のダークスタイル (フォールバック: OpenFreeMap)。
 *
 * ダーク UI (紺 #0F172A) の上に地図が乗っても見栄えが合うよう、
 * ライト用とは別のスタイルを読み込んで切り替える。
 */
export const MAP_STYLE_DARK_URL = 'https://tiles.openfreemap.org/styles/dark';

/** 位置情報取得前のフォールバック表示位置 (東京駅)。 */
export const DEFAULT_CENTER = { latitude: 35.681236, longitude: 139.767125 };
export const DEFAULT_ZOOM = 15.5;

/** Photon (komoot) — 検索エンジンの主力。高速・レート制限緩やか。 */
export const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';

/** 公共 Nominatim / OSRM への識別子。メールアドレス等を載せない汎用文字列。 */
export const REQUEST_USER_AGENT = 'PersonalNav/1.0 (Android; personal navigation app)';

/**
 * Foursquare Places API のエンドポイント。
 *
 * 旧 URL (`https://api.foursquare.com/v3/places/search`) は 410 Gone で廃止済み。
 * 現行の Places API は別ホスト + Bearer 認証 + バージョン指定ヘッダーが必須。
 */
export const FOURSQUARE_PLACES_ENDPOINT = 'https://places-api.foursquare.com/places/search';

/**
 * Foursquare Places API のバージョン指定ヘッダーの値。
 *
 * API は互換性のため旧バージョンを收稿日期続けるが、応答の形式が変わるため
 * 必ず明示する。
 */
export const FOURSQUARE_API_VERSION = '2025-06-17';

/** Foursquare への待ち上限 (ms)。他のAPIより短めにし、待ち時間を感じさせない。 */
export const FOURSQUARE_TIMEOUT_MS = 5000;

/** Foursquare から取り込む検索候補の件数。 */
export const FOURSQUARE_SEARCH_LIMIT = 20;

/**
 * 地図を長押ししたときの周辺施設を探す半径 (m)。
 *
 * 35m → **12m に厳格化**。これにより「本当に建物・店舗の真上をピンポイントで長押しした時」
 * のみ施設名を採用し、住宅地や道路で無関係な店舗が拾われるのを防ぐ。
 * Foursquare の `radius` パラメータの最大値は 100000。
 */
export const FOURSQUARE_NEARBY_RADIUS_M = 12;

/**
 * 国土地理院 (GSI) の住所検索 API。
 *
 * `q=緯度,経度` を渡すと、その地点の住所を GeoJSON で返してくれる
 * (逆ジオコーディングとして使える)。
 */
export const GSI_ADDRESS_SEARCH_ENDPOINT =
  'https://msearch.gsi.go.jp/address-search/AddressSearch';

/**
 * 地図を長押ししたときの建物名を探す半径 (m)。
 *
 * Foursquare (12m) に施設が無い場合 (一般住宅・公園・道路など) のフォールバックに使う。
 * タイル POI でも Foursquare でも取れなかったときに、**半径 30m 以内**
 * の施設・建物名を Overpass (`around:30`) で逆引きする。
 */
export const OVERPASS_BUILDING_RADIUS_M = 30;

/**
 * OSRM のベース URL。
 *
 * - 車: 公開デモサーバーは車プロフィール graphs を持つ。`foot` を指定しても車の距離が返るため、
 *   徒歩は歩行専用グラフを持つ専用インスタンスを使う。
 * - 徒歩: `routing.openstreetmap.de/routed-foot`
 * - 自転車: `routing.openstreetmap.de/routed-bike` (URL 上の profile 名は `driving` のまま。
 *   グラフが自転車用なので自動車専用道路は自動的に避けられる)
 */
export const OSRM_BASE_URL: Record<TravelProfileKey, string> = {
  driving: 'https://router.project-osrm.org/route/v1/driving',
  walking: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
  // 自転車モードの OSRM フォールバックも歩道ルートに合わせる —
  // foot プロファイル (routed-foot) で車道ではなく歩道線をトレースさせる。
  cycling: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot',
};

/**
 * OpenRouteService (ORS) の経路検索エンドポイント。
 *
 * 旧ホスト `api.openrouteservice.org` は 2026-04-28 に非推奨となり、
 * 2026-11-24 以降は **410 Gone** で完全に廃止された。
 * 現在は HeiGIT の統一ホスト `api.heigit.org` に統合されており、
 * ORS のパスはその配下 (`openrouteservice/v2/...`) に移っている。
 */
export const ORS_DIRECTIONS_BASE_URL =
  'https://api.heigit.org/openrouteservice/v2/directions';

/**
 * 移動手段ごとの ORS プロファイル。
 *
 * - 自転車: 通常の道路を通れる自転車用プロファイル
 * - 徒歩  : 歩道のみを通る歩行用プロファイル
 * - 車    : 自動車用プロファイル
 */
export const ORS_PROFILE_BY_MODE: Record<TravelProfileKey, string> = {
  cycling: 'cycling-regular',
  walking: 'foot-walking',
  driving: 'driving-car',
};

/** ORS への待ち上限 (ms)。 */
export const ORS_TIMEOUT_MS = 15000;

/**
 * ORS に要求する代替ルートの件数。
 *
 * ORS の仕様上 3 まで指定できる。1 本目はメインなので、
 * 2 を指定するとメイン + 代替 1 本が返る。
 */
export const ORS_ALTERNATIVE_TARGET_COUNT = 2;


/** 自転車の平均速度 (km/h)。自転車ルートの所要時間はこの速さで算出する。 */
export const CYCLING_SPEED_KMH = 16;

/**
 * Overpass API のエンドポイント。
 *
 * 公開インスタンスは混雑すると 502 / 504 を返したり outright に接続が
 * タイムアウトしたりする。そのため **並列** で問い合わせて、最初に成功した
 * ものを採用し、遅れたインスタンスは abort する。
 *
 * - overpass-api.de    : 本家。最も信頼するが混雑時は応答が遅い
 * - overpass.kumi.systems: ミラー。高速だが backend の調子が悪いことが多い
 * - private.coffee     : 最速 (約 1 秒) だが backend が不安定なときがある
 * - maps.mail.ru       : planet 全体 (日本を含む) を保持。安定、路厚重め
 */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/**
 * Overpass へ問い合わせる全体の待ち上限 (ms)。
 *
 * 公開インスタンスは応答 indefinitely 待つことがあるため、必ずこの時間で打ち切る。
 * 6 秒で「検索中…」から抜けられるようにする。
 */
export const OVERPASS_TIMEOUT_MS = 6000;

/**
 * 名前検索のときの待ち上限 (ms)。
 *
 * タグ検索 (`shop=convenience`) はインデックスで絞り込めるので短くて済むが、
 * 名前の正規表現検索は範囲内の全要素を走査するため時間がかかる。
 * 名前検索も Photon の結果を先に表示できるため、待ちは 6 秒に揃える。
 */
export const OVERPASS_NAME_TIMEOUT_MS = 6000;

/**
 * 全インスタンスが失敗したときに再試行する条件。
 *
 * 待ちの上限でタイムアウトした失敗は再試行しても解決しない (罐詰のインスタンスが
 * 混んでいるだけ) ので、再試行しない。短時間内で返った HTTP エラーのときだけ
 * 再試行する (混雑は一時的なことが多い)。
 */
export const OVERPASS_RETRY_WINDOW_MS = 3000;

/** 全インスタンスが失敗したときに 1 度だけ再試行するまでの待ち (ms)。 */
export const OVERPASS_RETRY_DELAY_MS = 600;

/**
 * 再試行を許すために残しておく必要がある最短の残り時間 (ms)。
 *
 * これ未満しか残っていなければ、再試行しても時間内に返らないので打ち切る。
 */
export const OVERPASS_MIN_RETRY_BUDGET_MS = 2500;

/**
 * 検索全体の待ち上限 (ms)。
 *
 * Overpass・Photon・Nominatim のどの経路でも応答が返らない場合に、
 * 「検索中…」のまま固まらないよう検索全体をこの時間で打ち切る。
 * ハイブリッド検索の Overpass デッドライン (7.0 秒) の結果が
 * 破棄されないよう、全体は 8.0 秒に伸ばしている。
 */
export const SEARCH_TIMEOUT_MS = 8000;

/**
 * 逆ジオコーディングのエンドポイント。
 *
 * - Nominatim   : 住所の粒度が細かい (通り名まで出る)。ただし 1 req/sec 制限
 * - BigDataCloud: 高速・制限緩やか。ただし粒度は市区町村まで
 */
export const NOMINATIM_REVERSE_ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
export const BIGDATACLOUD_REVERSE_ENDPOINT =
  'https://api.bigdatacloud.net/data/reverse-geocode-client';

/** 逆ジオコーディングで補完する住所の最大件数。 */
export const REVERSE_GEOCODE_LIMIT = 10;

/** 逆ジオコーディングの同時実行数。 */
export const REVERSE_GEOCODE_CONCURRENCY = 3;

/**
 * ジャンル検索 (コンビニ・公園など) の検索半径 (m)。
 *
 * 半径を広げるとクエリが重くなり、公開サーバーが応答しなくなる。
 * 2500m (2.5km) なら「コンビニ」「公園」も近傍で十分拾える。
 */
export const OVERPASS_GENRE_RADIUS_M = 2500;

/** 疎なジャンル (駅・病院など) の検索半径 (m)。 */
export const OVERPASS_SPARSE_GENRE_RADIUS_M = 2500;

/** Overpass で返す要素数の上限。 */
export const OVERPASS_MAX_ELEMENTS = 60;

/**
 * 入力のデバウンス時間 (ms)。
 *
 * 連続入力を 1 回の検索にまとめる。古い検索は requestId で破棄されるため、
 * 発火は 1 入力につき必ず 1 回。
 */
export const SEARCH_DEBOUNCE_MS = 350;

/** 検索クエリの最小文字数。これ未満は Photon が広域の結果を返してしまう。 */
export const MIN_QUERY_LENGTH = 2;

/**
 * クイックカテゴリ (コンビニ・トイレなど) の検索で返す件数の上限。
 * 地図ピン + ミニカードに出すので、多すぎると邪魔になる。
 */
export const SPOT_RESULT_LIMIT = 20;

/**
 * 「ルート沿いから探す」でルート線から何メートル以内のスポットを
 * 拾うか (m)。500m〜1km の表情を持たせ、既定は 1km。
 */
export const ALONG_ROUTE_RADIUS_M = 1000;

/**
 * ルート沿い検索のときに Overpass へ投げる中心半径 (m)。
 * ルートの重心からこの半径で一度広めに取り、あとで
 * ルート線からの距離で絞り込む。
 */
export const ALONG_ROUTE_FETCH_RADIUS_M = 8000;

/**
 * ルート描画の色 (テーマ別)。
 *
 * ライトでは Apple Blue `#007AFF`、ダークではスカイブルー `#60A5FA` を使う。
 * ピンの色は UI のアクセント 2 色 (Apple Blue / エメラルド) と
 * 警告色 (#DC2626) に揃える。
 */
export const ROUTE_COLORS = {
  light: {
    /** 選択中のルート。 */
    main: '#007AFF',
    /** 代替ルート (グレー)。 */
    alternative: '#94A3B8',
    /** 出発地マーカー。 */
    origin: '#007AFF',
    /** 目的地マーカー。 */
    destination: '#DC2626',
    /** 検索候補のピン。 */
    candidate: '#007AFF',
  },
  dark: {
    /** 選択中のルート (スカイブルー)。 */
    main: '#60A5FA',
    /** 代替ルート (グレー)。 */
    alternative: '#64748B',
    /** 出発地マーカー。 */
    origin: '#93C5FD',
    /** 目的地マーカー。 */
    destination: '#F87171',
    /** 検索候補のピン。 */
    candidate: '#93C5FD',
  },
} as const;

/**
 * 所要時間バッジをポリライン上のどの位置に置くか (0〜1 の割合)。
 *
 * ルートインデックスごとに大きく異なる割合にすることで、並走区間で
 * 吹き出し同士が重なるのを防ぐ。1 本目 50% / 2 本目 30% / 3 本目 70% /
 * 4 本目 42% / 5 本目 58% / 6 本目 25%。
 * 選択中ルート・代替ルート (ミニバッジ) の両方がこの表を使うため、
 * 並走していてもバッジの位置はルート間でずれる。それでも近づいた
 * 場合は MapCanvas 側で自動オフセット (±0.1 刻みの位置探し) を行う。
 */
export const ROUTE_BADGE_RATIOS = [0.5, 0.3, 0.7, 0.42, 0.58, 0.25] as const;

/**
 * 吹き出しバッジ同士がこれより近いとき、割合をずらして重なりを防ぐ距離 (m)。
 */
export const BADGE_DEOVERAP_MIN_M = 150;

/** カメラ設定。 */
export const CAMERA = {
  homeZoom: 16,
  /** 上はルート選択のフローティングバー、下はダークの下部シートの実寸に合わせる。 */
  routeFitPadding: { top: 120, right: 56, bottom: 340, left: 56 },
  /**
   * 「ルート全表示」(ナビ中の俯瞰 / ルート候補の全体フィット) の余白。
   *
   * 上パネル (180px) と下ステータスカード (160px 分の下余白) を空け、
   * 左右 48px ずつ。ルート全体が画面中央に美しく収まる値。
   */
  routeOverviewPadding: { top: 180, right: 48, bottom: 160, left: 48 },
  navigationZoom: 17.5,
  /** PiP (小窓) 中の追従ズーム。小さい画面では少し引きで見せる。 */
  navigationZoomPip: 16.5,
  navigationPitch: 50,
  /**
   * 追従カメラが 1 回の位置更新で動かす時間 (ms)。
   *
   * GPS の更新間隔 (1 秒) とほぼ同じ長さにして、
   * 位置が変わってもカメラが途切れなく動かし続けるようにする。
   */
  navigationFollowDuration: 950,
  /**
   * 追従カメラの補間の缓急。
   *
   * `linear` は等速で動くので、前の移動を待たずに次の目標へ向かう。
   */
  followEasing: 'linear' as const,
  /**
   * ナビ中の現在地マーカーを画面下へ寄せる割合 (画面高に対する `top` padding の比)。
   *
   * MapLibre の `padding` はカメラの注視点をずらすもので、
   * ネイティブ実装 (`TransformState::getCenterOffset`) では
   * オフセット = 0.5 × (top − bottom) となり、
   * 注視点は画面中央からオフセット分だけ下の [height / 2 + offset.y] に来る。
   * つまり下へ寄せたいときは `top` の余白を入れる
   * (`bottom` を入れると注視点が上へ寄る)。
   *
   * 0.42 なら注視点は画面高さ 71% の位置 = 下から約 29% になる。
   */
  navigationFollowTopPaddingRatio: 0.42,
  /** 目的地詳細シートを開いたときのズーム。 */
  placeDetailZoom: 16,
  /** 目的地のピンを下部シートに隠さないための余白。 */
  placeDetailPadding: { top: 96, right: 56, bottom: 400, left: 56 },
  /** 到着画面のときは目的地のピンとルート線を下部シートの上に残す。 */
  arrivedPadding: { top: 96, right: 56, bottom: 360, left: 56 },
} as const;

/**
 * ルートから逸脱と判定する距離 (m)。
 *
 * 現在地からルートポリラインまでの最短距離がこれを超え、
 * その状態が `OFF_ROUTE_SUSTAIN_MS` (3秒) 継続したときだけ
 * ルートから外れたと判断して自動でリルートする。
 *
 * (v2.1.3) かつては表示側の車道吸着距離と共通の値だったが、
 * **車道中心への強制吸着は廃止**したため、この値は
 * オフルート検出 (リルート判定) 専用になった。
 */
export const OFF_ROUTE_THRESHOLD_M = 35;

/**
 * 現在位置を滑らかに補間する時間 (ms)。
 *
 * 生の位置更新 (1 秒ごと) からこの時間かけて等速で補間するので、
 * 自車マーカーとカメラがカクつかずに動く。
 */
export const SMOOTH_POSITION_DURATION_MS = 950;

/**
 * 現在地マーカーの見た目。
 *
 * 2 パターンを使い分ける。
 *
 * - 通常時 (ルート案内していないとき): `user-beam.png` の扇形ビーム + `user-dot.png` の中心ドット
 * - ルート案内中 (実走行・デモ走行): `nav-arrow.png` の白丸 + 矢じり型シェブロン
 *
 * アイコン画像は `scripts/generate_location_icons.py` (Python + Pillow) で生成する。
 * 4 倍サイズで描画してから `Image.LANCZOS` で縮小しているため、
 * エッジが滑らか (アンチエイリアス) になっている。
 *
 * ※ 画像ファイル自体は `src/components/CurrentLocationMarker.tsx` で
 * `require()` する。ここではパス文字列だけを定義する
 * (config.ts は Node スクリプトからも読み込まれるため、
 *  画像の require を置くとチェックスクリプトのコンパイルが壊れる)。
 */
export const CURRENT_LOCATION_MARKER = {
  /** 通常時の中心ドット画像のパス。 */
  userDotPath: '../../assets/images/user-dot.png',
  /** 通常時の扇形方向ビーム画像のパス。 */
  userBeamPath: '../../assets/images/user-beam.png',
  /** ルート案内中の矢じりアイコン画像のパス。 */
  navArrowPath: '../../assets/images/nav-arrow.png',
  /**
   * Ionicons の `navigate` アイコンが既定で向いている方位 (度)。
   *
   * このアイコンは初期状態で **右上 (北から時計回りに 45 度)** を向いている。
   * そのため `heading = 0` (北向き) のときにも矢印の先端が真上を向くよう、
   * ベース回転角からこの角度ぶん (`-45deg`) 補正する。
   *
   * Ionicons の `navigate` グリフ (フォント単位 512/em) の実測でも
   * 重心 → 先端のベクトルは北から時計回りに約 52 度で、
   * 図案上の「右上 = 45 度」という解釈と整合する。
   */
  navigateIconOffsetDegrees: 45,
  /**
   * 現在地マーカーの重なり順。
   *
   * ルート線や他のピンより必ず前面に出す。
   * iOS は `layer.zPosition`、Android は `translationZ` になる。
   */
  zIndex: 100,
} as const;

/**
 * 曲がり角の方位を測る基準点の距離 (m)。
 *
 * 各頂点について「手前 20m 地点 → 頂点」の進入方位と
 * 「頂点 → 通過後 20m 地点」の退出方位を測り、その差分で曲がり角を
 * 分類する。隣接頂点どうしの差分ではないため、頂点が細かく刻まれた
 * ルートでも安定した角度が得られる。
 */
export const TURN_LOOKAROUND_M = 20;

/**
 * 曲がり角判定: この角度差未満は直進として扱い案内しない (度)。
 *
 * 緩やかなカーブで誤案内しないためのしきい値。
 */
export const TURN_STRAIGHT_MAX_DEG = 25;

/**
 * 曲がり角判定: この角度差までは「斜め」の曲がり (度)。
 */
export const TURN_SLIGHT_MAX_DEG = 55;

/**
 * 曲がり角判定: この角度差を超えると U ターン (度)。
 */
export const TURN_UTURN_MIN_DEG = 160;

/**
 * 近接する連続カーブを 1 つのターンに合算する間隔 (m)。
 *
 * 曲がり角どうしがこの距離以内で連続するときは
 * 「進入方位 → 最終退出方位」を 1 つのターンとして扱う。
 */
export const TURN_MERGE_GAP_M = 15;

/**
 * ターンポイントの「通過」とみなす猶予 (m)。
 *
 * 現在地が曲がり角のこの距離手前まで来たら通過済みとして
 * 次の案内へ送る (GPS の揺れで距離がわずかに戻っても
 * 通過判定が取り消されないようにする)。
 */
export const TURN_PASS_TOLERANCE_M = 3;

/**
 * 目的地に「到着」とみなす直線距離 (m)。
 *
 * 実走検証で「隣の道を通っているだけで到着扱いになる」誤判定が
 * あったため 25m から **12m に厳格化**した (v2.1.1)。
 * 直線距離に加え、ルート終点までの残り距離
 * (`ARRIVAL_REMAINING_MAX_M`) も条件にする。
 */
export const ARRIVAL_RADIUS_M = 12;

/**
 * 到着判定に必要な「ルート終点までの残り距離」の上限 (m)。
 *
 * 直線距離が `ARRIVAL_RADIUS_M` 以内でも、ルート上でまだ終点に
 * 届いていなければ到着とみなさない (隣の道での誤到着防止)。
 */
export const ARRIVAL_REMAINING_MAX_M = 20;

/**
 * 経由地に「到着」とみなす直線距離 (m)。
 *
 * 経由地 (お店・施設) はルート終点と違って敷地の奥にあることが多く、
 * ルート線は玄関前の道路で終わる。ピンまでの直線距離がこの値を
 * 切ったら「中に入った」とみなして到着扱いにする (v2.1.2)。
 * 目的地到着 (`ARRIVAL_RADIUS_M` = 12m) より緩い値。
 */
export const WAYPOINT_ARRIVAL_RADIUS_M = 25;

/**
 * 経由地到着の第 2 条件の速度しきい値 (km/h)。
 *
 * ルート上で経由地に最も近い点 (最寄り到達点) に達していて、
 * 速度がこの値未満 (ほぼ停止 = 駐輪・入店) なら到着とみなす。
 * 敷地が広くてピンから 25m 以上離れた駐輪場に止めたときでも
 * 到着判定を成立させるための条件 (v2.1.2)。
 */
export const WAYPOINT_ARRIVAL_SPEED_KMH = 2.0;

/**
 * 経由地到着の第 2 条件で使う「最寄り到達点」の判定半径 (m)。
 *
 * 現在地が経由地をルートへ投影した点 (ルート上で経由地に最も近い点)
 * からこの距離以内なら「最寄り到達点付近にいる」とみなす。
 */
export const WAYPOINT_APPROACH_RADIUS_M = 20;

/**
 * リルート後に次のリルートを許可するまでの待ち時間 (ms)。
 *
 * リルート直後は現在地と新しいルートがまだずれているため、
 * そのまま判定するとリルートを連打してしまう。
 */
export const REROUTE_COOLDOWN_MS = 10_000;

/**
 * ルートからの逸脱を「確定」とみなす継続時間 (ms)。
 *
 * 現在地のルートからの距離が `OFF_ROUTE_THRESHOLD_M` (35m) を超えている
 * 状態がこの時間継続したときだけ「ルートを外れました」として
 * 自動リルートする。一瞬の GPS 跳ねでリルートしないためのしきい値。
 */
export const OFF_ROUTE_SUSTAIN_MS = 3000;

/**
 * 音声ガイドの「およそ100メートル先」予告を鳴らす距離の上限 (m)。
 *
 * 次の曲がり角までの沿面距離が 120m を切ったら 1 回だけ鳴らす。
 */
export const VOICE_FAR_MAX_M = 120;

/**
 * 音声ガイドの「およそ100メートル先」予告を鳴らす距離の下限 (m)。
 */
export const VOICE_FAR_MIN_M = 100;

/**
 * 音声ガイドの「まもなく」実行指示を鳴らす距離の上限 (m)。
 */
export const VOICE_NEAR_MAX_M = 30;

/**
 * 音声ガイドの「まもなく」実行指示を鳴らす距離の下限 (m)。
 *
 * 20m〜30m のあいだで 1 回だけ鳴らす。
 */
export const VOICE_NEAR_MIN_M = 20;

/**
 * 連続カーブ時の「その先、…」を添える距離 (m)。
 *
 * 「その次の曲がり角」までの沿面距離がこれ以下なら、
 * 「まもなく」案内の直後に `and_then_*` の音声を続けて鳴らす。
 */
export const VOICE_AND_THEN_M = 80;

/**
 * デモ走行の 1 倍速 (1x) での基準速度 (km/h)。
 *
 * 以前は「0.5 秒で 40m 進む」= 80m/s ≒ 288km/h という非現実な速さで
 * 疑似位置が動いていました (スピードメーターには 200km/h 超と表示)。
 * 移動手段ごとの現実的な速さへ置き換え、設定画面の倍率 (1x / 2x / 5x)
 * をそのまま掛け合わせます。
 */
export const DEMO_BASE_SPEED_KMH: Record<TravelProfileKey, number> = {
  /** 自転車 (日常の移動速度)。 */
  cycling: 18,
  /** 徒歩。 */
  walking: 5,
  /** 車 (市街地)。 */
  driving: 40,
};

/**
 * デモ走行の疑似速度 (km/h)。
 *
 * @param travelMode 移動手段。
 * @param multiplier 設定画面の倍率 (1 / 2 / 5)。
 */
export function demoSpeedKmh(travelMode: TravelProfileKey, multiplier: number): number {
  return DEMO_BASE_SPEED_KMH[travelMode] * multiplier;
}

/**
 * デモ走行の疑似速度 (m/s)。
 *
 * 疑似位置の移動距離 (`速度 × 経過時間`) と、スピードメーターの表示に使う。
 */
export function demoSpeedMps(travelMode: TravelProfileKey, multiplier: number): number {
  return demoSpeedKmh(travelMode, multiplier) / 3.6;
}

/**
 * デモ走行の描画更新間隔 (ms)。
 *
 * 約 30fps。`requestAnimationFrame` のループの中でこの間隔を空けて
 * 疑似位置とカメラを更新する。
 */
export const DEMO_FRAME_MS = 33;

/**
 * PiP (小窓) とみなす画面の高さのしきい値 (dp)。
 *
 * Android の PiP は画面の隅に小さく表示されるため、
 * 高さがこの値を下回ったら PiP 中と判定する
 * (全画面表示のときは縦持ちなら 700dp 前后、横持ちでも 350dp を上回る)。
 */
export const PIP_MAX_HEIGHT = 350;

/** デモ走行の速度倍率。 */
export const DEMO_SPEEDS = [1, 2, 5] as const;

/** デモ走行の速度倍率の型。設定画面から選べる値を表す。 */
export type DemoSpeed = (typeof DEMO_SPEEDS)[number];

/**
 * オフラインマップを保存する範囲の半分の幅 (m)。
 *
 * 現在地を中心にした 5km 四方 (縦 5km × 横 5km) を保存する。
 */
export const OFFLINE_MAP_HALF_EXTENT_M = 2500;

/**
 * オフラインマップのズーム範囲。
 *
 * 12〜16 を保存すると 5km 四方の道路・建物・街路表示が必要十分に残る。
 * 18 まで広げるとタイル数が跳ね上がるため、16 までで止める。
 */
export const OFFLINE_MAP_MIN_ZOOM = 12;
export const OFFLINE_MAP_MAX_ZOOM = 16;

/**
 * 継続的な位置監視 (`watchPositionAsync`) の間隔 (ms) と最小移動距離 (m)。
 *
 * 速度表示とカメラ追従が遅れないように、1 秒ごと・1m ごとで更新する。
 * 監視は `Accuracy.BestForNavigation` (測位精度優先) で行う。
 */
export const WATCH_POSITION_INTERVAL_MS = 1000;
export const WATCH_POSITION_DISTANCE_M = 1;

/**
 * キャッシュされた位置 (`getLastKnownPositionAsync`) を「現在地」として
 * 採用してよい最大経過時間 (ms)。これより古いものは破棄する。
 */
export const LAST_KNOWN_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * 1 回限りの現在地取得 (`getCurrentPositionAsync`) の待ち上限 (ms)。
 *
 * 室内では位置の確定に時間がかかることがあるため、タイムアウトしたら
 * 監視 (`watchPositionAsync`) に移行する。
 */
export const CURRENT_POSITION_TIMEOUT_MS = 5000;

/**
 * キャッシュ位置から実測位置へ切り替わったとき、カメラを現在地へ
 * 追従し直すかどうかの判定用しきい値 (m)。
 */
export const STALE_POSITION_THRESHOLD_M = 50;
