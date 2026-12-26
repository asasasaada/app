import type { DemoSpeed, TravelProfileKey } from './config';

/** 画面モード。1画面の中で切り替わるオーバーレイの状態。 */
export type AppMode =
  | 'home'
  | 'searching'
  /** 検索結果を選んだ後の目的地詳細シート。 */
  | 'place_detail'
  | 'route_select'
  | 'navigating'
  /** 目的地に到着したときの到着シート。 */
  | 'arrived'
  | 'menu'
  /** コースプランナー (カスタムコース作成・おまかせ周回)。 */
  | 'course_planner'
  | 'favorites'
  | 'history'
  | 'offline'
  | 'rides'
  | 'settings';

/** メニューから開くサブ画面。 */
export type SubScreenMode =
  | 'course_planner'
  | 'favorites'
  | 'history'
  | 'offline'
  | 'rides'
  | 'settings';

/** 移動手段。UI 上の「車 / 徒歩」。 */
export type TravelMode = TravelProfileKey;

/**
 * 自転車の巡航ペース設定。
 *
 * ルート所要時間の計算 (リアル自転車所要時間モデル) に使う。
 * `slow` = ゆっくり (12 km/h) / `normal` = ふつう (15 km/h) /
 * `fast` = 速め (19 km/h)。
 */
export type CyclingPace = 'slow' | 'normal' | 'fast';

/**
 * ルート方針 (経路確認シートのセグメントタブ)。
 *
 * - `safe`: 「安心 (歩道優先)」。歩道・自転車道・河川敷・緑道・静かな道を
 *   優先し、歩道が途切れる幹線道路を避ける (ORS の green / quiet 重み付け)。
 * - `standard`: 「標準 (最短バランス)」。距離と時間のバランスで探す
 *   (従来どおりの検索)。
 */
/**
 * ルート方針 (自転車ルートの性格)。
 *
 * - `roads`: 大通り・標準 (快走)。見通しの良い広い大通り・幹線道路を素直に走る。
 * - `safe`: 安心 (歩道・川沿い)。サイクリングロード・河川敷・歩道整備路を優先。
 * - `flat`: 平坦 (坂道回避)。急坂を徹底的に避ける。
 */
export type RoutePolicy = 'roads' | 'safe' | 'flat';

export interface Coordinate {
  latitude: number;
  longitude: number;
}

/** 検索結果 1 件。 */
export interface SearchResult {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  /** OSM の施設種別 (駅 / コンビニ など)。表示用。 */
  kind?: string;
  /** 現在地からの直線距離 (m)。検索時に算出して近い順に並べる。 */
  distance?: number;
  /** OSM の `opening_hours` タグ (そのままの表記)。営業中の判定に使う。 */
  openingHours?: string;
  /** 電話番号 (OSM の `phone` / `contact:phone`、Foursquare の `tel`)。 */
  phone?: string;
  /** 日本語のカテゴリ名 (例: コンビニエンスストア)。 */
  categoryLabel?: string;
  /**
   * Foursquare の営業状態 (`hours.open_now`)。
   *
   * OSM の `opening_hours` タグより信頼できるため、「営業中」のバッジと
   * 「営業中」フィルターではこちらを優先する。
   * undefined のときは OSM のタグから判定する。
   */
  openNow?: boolean;
  /**
   * Foursquare の営業時間表記 (`hours.display`)。
   *
   * 例: 「月-日 0:00-24:00」。既に日本語に寄せてある。
   * `hours.display` が無いときは `hours.regular` から組み立てた文字列になる。
   */
  hoursDisplay?: string;
  /** 店舗が閉店済み (`date_closed`)。 */
  closed?: boolean;
  /**
   * Foursquare のカテゴリ ID (`fsq_category_id`)。
   *
   * ジャンル検索の絞り込みに使う。表示言語に依存しないので安定している。
   */
  categoryId?: string;
  /**
   * Foursquare のチェーン名 (例: `FamilyMart`)。
   *
   * 英語名のチェーンを日本語の店名でも検索できるようにするために使う。
   */
  chainNames?: string[];
}

/**
 * 地点として登録できる情報。
 *
 * `SearchResult` はこの形のまま渡せるので、
 * お気に入り登録 函数の引数型として使える。
 */
export interface PlaceInput {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

/** 保存した地点の分類。自宅・職場・一般のお気に入り。 */
export type SavedPlaceCategory = 'home' | 'work' | 'favorite';

/**
 * 端末に永続保存する地点。
 *
 * 保存データなので検索候補 (`SearchResult`) とは形を変えて、
 * カテゴリも一緒に持てるようにしている。
 */
export interface SavedPlace {
  id: string;
  name: string;
  address: string;
  /** 緯度。 */
  lat: number;
  /** 経度。 */
  lon: number;
  category: SavedPlaceCategory;
}

/** 目的地の履歴 1 件。 */
export interface HistoryEntry {
  id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  /** 目的地として選んだ時刻 (epoch ms)。 */
  visitedAt: number;
}

/** 配色の設定。`system` のときは OS の配色設定に追従する。 */
export type ThemePreference = 'system' | 'light' | 'dark';

/** アプリの設定。すべて端末へ保存する。 */
export interface AppSettings {
  /** 配色。 */
  theme: ThemePreference;
  /** 目的地を選んだとき既定で選ぶ移動手段。 */
  defaultTravelMode: TravelMode;
  /** 自転車ルートの所要時間計算に使う巡航ペース。 */
  cyclingPace: CyclingPace;
  /**
   * 歩道・自転車道・河川敷遊歩道の強調表示を使うか。
   *
   * ホーム画面右側の「歩道表示」トグルボタンで切り替える。
   * ON のときはズーム 14.5 以上で該当する道を緑で強調する。
   */
  showSidewalks: boolean;
  /**
   * 3D 建物表示 (立体マップ) を使うか。
   *
   * 設定画面の「3D建物表示」スイッチで切り替える。既定は OFF (軽量 2D)。
   * ON のときは建物を fill-extrusion で立体化し、
   * 2 本指チルト (ピッチ操作) も有効になる。
   */
  showBuildings3D: boolean;
  /**
   * 3D 地形起伏・太陽影 (テレイン + ヒルシェード) を使うか。
   *
   * 設定画面の「3D地形起伏・太陽影」スイッチで切り替える。既定は ON。
   * ON で標高 DEM タイルから山や谷の陰影を描き、現在時刻の太陽方位で
 * 光の当たり方が変わる (夜間は月明かり風のクールトーン)。
   * 動作が重い端末では OFF にして軽量化できる。
   */
  showTerrain3D: boolean;
  /** デモ走行の速度倍率。 */
  demoSpeed: DemoSpeed;
  /** 音声ガイドをミュートにするか。 */
  voiceMuted: boolean;
  /**
   * 画面を消灯させないか。
   *
   * 現在は設定値として保持しているだけで、実際に画面を保持するには
   * ネイティブモジュールの組み込みが必要。
   */
  preventScreenSleep: boolean;
  /**
   * メディア操作バー (再生 / 一時停止 / 前へ / 次へ) を表示するか。
   *
   * YouTube Music や Spotify など、走行中に再生中のアプリを操作したいときに使う。
   */
  showMediaControls: boolean;
  /**
   * ナビ中の PiP (小窓) ボタンを表示するか。
   *
   * 小窓へ移行すると、画面には地図と次の案内だけが残る。
   */
  showPipButton: boolean;
  /**
   * 自動走行レコーディングを使うか。
   *
   * ON にするとバックグラウンドで位置情報を監視し、
   * 5km/h 以上を 10 秒続けて移動したら自動で走行記録を始める。
   */
  autoRideRecording: boolean;
  /**
   * ナビ中の画面輝度を自動で調整するか。
   *
   * ON にすると、ナビ開始時に画面の明るさを視認しやすいレベルへ上げ、
   * ナビが終わると元の明るさへ戻す。
   */
  autoBrightness: boolean;
  /**
   * サイコン (SpeedMeter) のドラッグ移動をロックするか。
   *
   * ON のときはドラッグできず、誤操作で位置がずれるのを防ぐ。
   */
  speedMeterLocked: boolean;
  /**
   * ナビ中の残り時間・ETA を実走平均速度ベースで出すか。
   *
   * ON のときはオートポーズ除外の実走平均速度 (起動直後 200m は
   * 設定の巡航速度と重み付け平均) を基準に、残り距離と残り獲得標高
   * から残り時間を再計算する。OFF は設定の巡航速度＋坂・曲がり角・
   * 信号のモデルを使う。ナビ中のクイックメニューで切り替える。
   */
  realRideEta: boolean;
  /**
   * 試験的機能: Liquid Glass デザインを使うか。
   *
   * ON のとき、ルート・検索・ナビ・メニュー・設定などの操作面を
   * 半透明のガラス質感へ切り替える。既定は OFF。
   */
  liquidGlassDesign: boolean;
  /**
   * サイコンをドラッグで移動したときの位置 (画面左上からの px)。
   *
   * `null` なら既定位置 (左端・上から 30%) を使う。
   * ドラッグして離すとここへ保存され、次回も同じ位置に表示される。
   */
  speedMeterOffset: { x: number; y: number } | null;
}

/** 走行記録のトラック上の 1 点。 */
export interface RideTrackPoint {
  latitude: number;
  longitude: number;
  /** 記録時刻 (epoch ms)。 */
  timestamp: number;
  /** 速度 (m/s)。取得できなかったときは null。 */
  speed: number | null;
  /** 標高 (m)。取得できなかったときは null。 */
  elevation: number | null;
  /** 測位精度の半径 (m)。速度の推定でノイズを判断するために使う。 */
  accuracy: number | null;
  /**
   * 路面の荒れスコア (0.0 = 滑らか 〜 1.0 = ガタガタ悪路)。
   *
   * センサー融合エンジンが算出した加速度 Z 軸振動の RMS。
   * センサー無しで記録された古いログ / Web 環境では null。
   * 履歴マップの「路面コンディション」表示で色分けに使う。
   */
  roughness?: number | null;
}

/** 保存された 1 件の走行記録 (ライドログ)。 */
export interface RideLog {
  id: string;
  /** 走行開始時刻 (epoch ms)。 */
  startedAt: number;
  /** 走行終了時刻 (epoch ms)。 */
  endedAt: number;
  /** 総距離 (m)。 */
  distanceMeters: number;
  /** 走行時間 (ms・総経過時間。停止み通しの時間も含む)。 */
  durationMs: number;
  /** 正味走行時間 (ms・オートポーズ相当の低速を除いた移動だけの時間)。 */
  movingMs: number;
  /** 平均速度 (km/h・正味走行時間ベース)。 */
  averageSpeedKmh: number;
  /** 最高速度 (km/h)。 */
  maxSpeedKmh: number;
  /** 獲得標高 (m)。 */
  elevationGainMeters: number;
  /** 走行したルートの名前 (ナビ中に記録したとき。無いときは null)。 */
  routeName: string | null;
  /**
   * 移動手段 (自転車 / 車 / 徒歩)。
   *
   * 保存時にアプリの移動手段を写す。旧形式の記録 (フィールド無し) は
   * 表示時に GPS 速度分布から自動判別する。
   */
  travelMode?: TravelMode;
  /** 座標トラック。 */
  track: RideTrackPoint[];
}

/** 走行記録のメタ情報 (トラックを除いたもの)。一覧表示で使う。 */
export type RideSummary = Omit<RideLog, 'track'>;

/** 記録中の走行の進捗 (バッジ表示用)。 */
export interface RideProgress {
  /** 記録中か。 */
  recording: boolean;
  /** 走行開始時刻 (epoch ms)。 */
  startedAt: number | null;
  /** 現在の距離 (m)。 */
  distanceMeters: number;
  /** 最高速度 (km/h)。 */
  maxSpeedKmh: number;
  /** 獲得標高 (m)。 */
  elevationGainMeters: number;
  /**
   * 低速 (6km/h 未満) になり始めた時刻 (epoch ms)。
   *
   * この値が設定されたまま 90 秒経過すると記録は自動終了する。
   * バックグラウンドタスクや画面再レンダリングで
   * タイマーがリセットされないよう、ストアへも保持する。
   */
  lowSpeedStartTime: number | null;
}

/** GeoJSON の LineString。経度・緯度の順。 */
interface RouteGeometry {
  type: 'LineString';
  coordinates: [number, number][];
}

/** ターンバイターン案内の 1 ステップ。 */
export interface RouteStep {
  /** 日本語に整形した指示 (例: 「左に曲がる」)。 */
  instruction: string;
  /** OSRM の maneuver.type (turn / new name / depart / arrive など)。 */
  maneuverType: string;
  /** OSRM の maneuver.modifier (left / right / slight left など)。 */
  maneuverModifier?: string;
  /**
   * 環状交差点の出口番号。
   *
   * OSRM はラウンドアバウト / ロータリーの出口を `maneuver.exit` に返す。
   * 音声案内で「○番出口」を区別するために使う。
   */
  maneuverExit?: number;
  /** 道路名 / 地名。 */
  roadName?: string;
  /** このステップの長さ (m)。 */
  distance: number;
  /** このステップの所要時間 (秒)。 */
  duration: number;
  /** maneuver の位置。 */
  location: Coordinate;
  /** このステップ開始地点の、ルート始点からの累積距離 (m)。 */
  startDistance: number;
  /** このステップ終端地点の、ルート始点からの累積距離 (m)。 */
  endDistance: number;
}

/** 1 本のルート。 */
export interface RouteOption {
  distance: number;
  duration: number;
  geometry: RouteGeometry;
  steps: RouteStep[];
  /**
   * ルート頂点ごとの標高 (m)。ジオメトリの座標と同じ長さ。
   *
   * - ORS は `elevation: true` を付けると 3 要素目 (`[lng, lat, ele]`)
   *   で標高を返すので、そのまま並べたもの。
   * - OSRM は標高を返さないため、標高 API (Open-Meteo) で
   *   補間した値を後から埋める。
   * - 取得できなかったときは undefined (高低差グラフは非表示)。
   */
  elevations?: number[] | null;
  /**
   * OSRM が返す通り名の要約 (`legs[0].summary`)。
   *
   * 名前のない道 (川沿いの道や細道) しかないルートでは空文字になる。
   * 空のときは `steps` から通り名を探す。
   */
  summary?: string;
}

/** メインルート + 代替ルート。 */
export interface RoutePlan {
  primary: RouteOption;
  alternatives: RouteOption[];
}

/**
 * ルートのジオメトリから幾何学的に判定した曲がり方向。
 *
 * 角度差 (進入方位 − 退出方位、右回りがプラス) の分類表:
 *
 * - |Δ| < 25°        : 直進 (案内しない)
 * - -55° ≤ Δ ≤ -25°  : 斜め左
 * - +25° ≤ Δ ≤ +55°  : 斜め右
 * - -125° ≤ Δ < -55° : 左折
 * - +55° < Δ ≤ +125° : 右折
 * - -160° ≤ Δ < -125°: 大きく左 (鋭角)
 * - +125° < Δ ≤ +160°: 大きく右 (鋭角)
 * - |Δ| > 160°       : U ターン
 */
export type TurnDirection =
  | 'slight-left'
  | 'slight-right'
  | 'left'
  | 'right'
  | 'sharp-left'
  | 'sharp-right'
  | 'uturn';

/**
 * ルートのジオメトリから抽出した曲がり角。
 *
 * OSRM の `steps` の指示テキストや `maneuver.type` は使わず、
 * ルート座標列そのものから「手前約 20m の進入方位」と
 * 「通過後約 20m の退出方位」の差分で求める。
 */
export interface TurnPoint {
  /** 曲がり角の頂点 (ルート座標配列の index)。合算ターンでは先頭の頂点。 */
  vertexIndex: number;
  /** ルート始点から曲がり角までの距離 (m)。合算ターンでは先頭の頂点。 */
  distanceAlong: number;
  /** 進入方位角 (degrees, 0 = 北)。手前約 20m 地点から見た方向。 */
  incomingBearing: number;
  /** 退出方位角 (degrees, 0 = 北)。曲がり角から通過後約 20m 地点へ向かう方向。 */
  outgoingBearing: number;
  /** 方向の変化量 (-180°〜+180°、右回りがプラス)。 */
  turnAngle: number;
  /** 分類された曲がり方向。 */
  direction: TurnDirection;
}

/** ナビ進行状態。 */
export interface NavProgress {
  /**
   * 現在地を含む区間のステップ index。
   *
   * 区間の確定は OSRM の `steps` ではなくルートのジオメトリ (ポリライン
   * 投影) で行う。`steps` は残り時間の按分と道路名の表示に使うだけ。
   */
  currentStepIndex: number;
  /**
   * 次の曲がり角の場所から始まる区間のステップ index
   * (曲がったあとに進む道)。曲がり角が残っていないときは最終 (到着) ステップ。
   */
  nextStepIndex: number;
  /** 「その先」の曲がり角から始まる区間のステップ index。 */
  afterStepIndex: number;
  /**
   * 次の曲がり角までの **ルートに沿った** 距離 (m)。
   *
   * 曲がり角がもう無いときは目的地までの沿面距離になる。
   * 直線距離ではなくポリライン上の累積距離の差で求める。
   */
  distanceToManeuver: number;
  /** ルート始点から現在地までの距離 (m)。 */
  distanceAlong: number;
  /** 残り距離 (m)。 */
  remainingDistance: number;
  /** 残り時間 (秒)。 */
  remainingDuration: number;
  /** 到着予定時刻 (epoch ms)。 */
  eta: number;
  /** ルートから大きく外れているか。 */
  offRoute: boolean;
  /** 目的地に到着したか。 */
  arrived: boolean;
  /** 次に向かう曲がり角 (ジオメトリから抽出)。もう無いときは null (目的地へ直進)。 */
  nextTurn: TurnPoint | null;
  /** 「その先」の曲がり角。次の曲がり角が無い / その先も無いときは null。 */
  afterTurn: TurnPoint | null;
}

/**
 * 目的地に到着したときの走行サマリー。
 *
 * 到着画面 (「完了」「お気に入りに追加」) に表示する。
 */
export interface ArrivalSummary {
  /** 走行距離 (m)。 */
  distanceMeters: number;
  /** 所要時間 (秒)。 */
  durationSeconds: number;
  /** 移動手段。 */
  travelMode: TravelMode;
}
