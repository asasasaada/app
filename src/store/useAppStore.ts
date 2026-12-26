import { create } from 'zustand';
import type {
  AppMode,
  ArrivalSummary,
  Coordinate,
  NavProgress,
  RouteOption,
  RoutePlan,
  RoutePolicy,
  SearchResult,
  SubScreenMode,
  TravelMode,
} from '../types';
import type { GpxCourse } from '../utils/gpxParser';
import { routeOptionsOf } from '../utils/routes';
import {
  cyclingCruiseSpeedKmh,
  displayDurationFor,
} from '../utils/cyclingDuration';
import { clearDemoPosition, useLocationStore } from './useLocationStore';
import { useSettingsStore } from './useSettingsStore';

interface AppStore {
  /* --- 画面モード --- */
  mode: AppMode;
  /** 検索シートを開いた前のモード。戻るボタンで復元する。 */
  previousMode: AppMode;
  /** サブ画面 (お気に入りなど) を閉じたときの戻り先。 */
  subScreenReturnMode: AppMode;

  /* --- ルート探索 --- */
  travelMode: TravelMode;
  /**
   * ルート方針 (「安心 (歩道優先)」 / 「標準 (最短バランス)」)。
   *
   * 経路確認シートのセグメントタブで切り替える。
   * 変更すると `useRoutePlanner` がルートを取り直す。
   * 既定は「安心 (歩道優先)」(自転車の使い勝手を優先するため)。
   */
  routePolicy: RoutePolicy;
  query: string;
  searchLoading: boolean;
  searchError: string | null;
  /**
   * 検索の世代番号。
   *
   * 検索を開始するたびに `nextSearchGeneration()` で進め、完了側は
   * 自分の世代が最新のときだけ結果を適用する。テキスト入力と
   * クイックカテゴリタップがほぼ同時に起きても、
   * **適用される検索結果は最後に始まった 1 つだけ**になる。
   */
  searchGeneration: number;
  /**
   * 検索結果 (**単一チャネル**)。
   *
   * テキスト検索・クイックカテゴリ・ルート沿いのどの検索も
   * ここに結果を置く。地図の番号ピン + 横スクロールミニカードの
   * 1 種類の UI だけがこれを消費する。
   */
  spotResults: SearchResult[];
  /** ミニカード / 地図ピンで選択中のスポットのインデックス。 */
  selectedSpotIndex: number | null;
  /** 検索結果 (ピン + ミニカード) を表示中かどうか。 */
  searchSpotMode: boolean;

  /* --- 選択中のルート --- */
  /** 出発地。null のときは「現在地」を指す。 */
  origin: SearchResult | null;
  /** 目的地。 */
  destination: SearchResult | null;
  /** 目的地詳細シートに表示している場所。 */
  placeDetail: SearchResult | null;
  /**
   * 目的地詳細シートを閉じたときの戻り先。
   *
   * 検索画面から開いたときは「検索画面」、
   * 地図を長押しして開いたときは「ホーム画面」へ戻る。
   */
  placeDetailReturnMode: AppMode;
  /** 経由地。ルートはこの地点を順番に経由する。 */
  waypoints: SearchResult[];
  /**
   * 経由地ピックモード。
   *
   * 経路確認シートの「経由地を追加」から検索したとき true になり、
   * 場所詳細シートの「目的地に設定」が「経由地に追加」に変わる。
   */
  waypointPickMode: boolean;
  /**
   * 経由地ピックを始めた画面 (ピック完了後の戻り先)。
   *
   * ルート確認シートから始めたときは 'route_select'、**ナビ走行中** に
   * 「立ち寄り」から始めたときは 'navigating' (経由地追加後に
   * 再ルートしてナビに戻る)。
   */
  waypointPickReturnMode: 'route_select' | 'navigating';
  /**
   * 経由地ピック検索を開いたときに自動実行するカテゴリ語
   * (「ルート沿いのコンビニ」などのワンタップ検索)。消費後に null へ。
   */
  pendingRouteGenre: string | null;
  /**
   * 「🔄 このエリアで再検索」で使う地図中心の座標。
   * 次の検索で 1 度だけ使って null に戻す。
   */
  reSearchCenter: Coordinate | null;
  /** 直近のスポット検索の基準点 (現在地 / 地図中心)。 */
  areaSearchBase: Coordinate | null;
  /** 地図が検索基準点から 500m 以上離れたか (再検索チップの表示条件)。 */
  areaSearchMoved: boolean;
  /**
   * 「別ルートで帰る」フラグ。
   *
   * 出発地と目的地の入れ替え後に 1 度だけ立てられ、ルート取得後に
   * メイン (index 0) 以外の候補を自動選択してから解除される。
   */
  preferDifferentRoute: boolean;
  /**
   * 前回のルート出発地 (現在地出発のときの位置の記録)。
   *
   * 「別ルートで帰る」で行き先を帰り先に使うためのもの。
   * 目的地が変わった時点で現在地を記録する (独自の出発地が
   * 設定されているときは出発地の入れ替えで処理するため記録しない)。
   */
  lastRouteOrigin: SearchResult | null;
  /** 移動手段ごとのルート案。タブに所要時間を出すため 3 つとも保持する。 */
  routePlans: Partial<Record<TravelMode, RoutePlan>>;
  /** 移動手段ごとに選択中のルート index (0 = メイン)。 */
  selectedRouteIndexes: Record<TravelMode, number>;
  /** ルート候補ごとの到着予定時刻 (epoch ms)。移動手段ごと。 */
  routeEtas: Partial<Record<TravelMode, number[]>>;
  /** 選択中のルートの到着予定時刻 (epoch ms)。 */
  routeEta: number | null;
  routeLoading: boolean;
  routeError: string | null;
  /**
   * 読み込んだ GPX コース (GPXコース読み込み機能)。
   *
   * 設定中はサーバールートを使わず、GPX の軌跡そのもので
   * ルート確認・ナビゲーションを行う (useRoutePlanner は停止)。
   * 手動リルート・出発地変更・目的地リセットで解除する。
   */
  gpxCourse: GpxCourse | null;

  /* --- ナビ --- */
  navProgress: NavProgress | null;
  /** 目的地に到着したか。 */
  hasArrived: boolean;
  /** 到着画面の表示内容 (走行距離・所要時間・移動手段)。 */
  arrivalSummary: ArrivalSummary | null;
  /** ルート逸脱後の再経路探索 (リルート) 中かどうか。 */
  isRerouting: boolean;
  /**
   * デモ走行モードかどうか。
   *
   * 有効な間は実測の GPS 位置を無視し、
   * ルート上を疑似的に移動する。
   */
  isDemoMode: boolean;
  /** デモ走行を一時停止しているか。 */
  isDemoPaused: boolean;
  /**
   * カメラが現在地に追従しているかどうか。
   *
   * ユーザーが地図を手動でスクロールすると `false` になり、
   * 勝手に現在地へ戻らなくなる。右の現在地ボタンで `true` に戻る。
   */
  isCameraFollowing: boolean;
  /**
   * ナビ中カメラの向きを「進行方向アップ」にするか (v2.1.4)。
   *
   * `true` なら平滑化した GPS 進行方位に追従し、`false` (北固定) なら
   * カメラは真北を向いたまま位置だけ追従する。
   * コンパスボタンのタップでいつでも切り替えられる。
   */
  navHeadingUp: boolean;
  /**
   * 走破マップ (過去のライドログ軌跡のオーバーレイ) を表示するか。
   *
   * ホーム画面右側の「走破マップ」トグルボタンで切り替える。
   * ナビ中・到着画面では地図が案内の邪魔にならないよう自動で隠れる
   * (設定自体は保持され、ホームに戻るとまた出る)。
   */
  showRideTracks: boolean;
  /**
   * 地図を長押しして場所を探している最中かどうか。
   *
   * Foursquare → Overpass → 逆ジオコーディングの順で調べる間だけ true になる。
   */
  placeLookupLoading: boolean;

  /* --- actions --- */
  setMode: (mode: AppMode) => void;
  openSearch: () => void;
  closeSearch: () => void;
  openMenu: () => void;
  closeMenu: () => void;
  /** メニューなどの各画面からサブ画面を開く。 */
  openSubScreen: (mode: SubScreenMode) => void;
  /** サブ画面を閉じて戻り先へ戻る。 */
  closeSubScreen: () => void;

  setTravelMode: (travelMode: TravelMode) => void;
  /** ルート方針 (安心 / 標準) を切り替える。ルートを取り直す。 */
  setRoutePolicy: (policy: RoutePolicy) => void;
  setQuery: (query: string) => void;
  setSearchLoading: (loading: boolean) => void;
  setSearchError: (error: string | null) => void;
  /** 検索の世代を 1 進め、新しい世代番号を返す (検索開始時に呼ぶ)。 */
  nextSearchGeneration: () => number;
  /** 検索結果を設定する (1 件目を選択)。テキスト検索・カテゴリ検索の共通出口。 */
  setSpotResults: (spots: SearchResult[]) => void;
  /** 現在地の移動に合わせて結果を距離順に並べ替える (選択中は維持)。 */
  resortSpotResults: (results: SearchResult[]) => void;
  /** 選択中スポットを切り替える (ミニカード ↔ 地図ピンの連動)。 */
  selectSpot: (index: number) => void;
  /** 検索結果を消す。 */
  clearSpotResults: () => void;

  setDestination: (destination: SearchResult) => void;
  /**
   * 目的地詳細シートを開く。
   *
   * 目的地として登録するので、移動手段ごとの所要時間が計算される。
   */
  openPlaceDetail: (place: SearchResult) => void;
  /** 目的地詳細シートを閉じて検索画面へ戻す。 */
  closePlaceDetail: () => void;
  /** 経由地を追加する (同じ場所は追加しない)。 */
  addWaypoint: (place: SearchResult) => void;
  /** 経由地ピックの戻り先を設定する。 */
  setWaypointPickReturnMode: (returnMode: 'route_select' | 'navigating') => void;
  /** 経由地を一つ前後へ入れ替える (delta: -1 = 前 / 1 = 後)。 */
  moveWaypoint: (id: string, delta: -1 | 1) => void;
  /** 経由地を取り除く。 */
  removeWaypoint: (id: string) => void;
  /** 経由地をすべて取り除く。 */
  clearWaypoints: () => void;
  /**
   * 経由地到着シートの表示内容 (経由地名)。null = 非表示 (v2.1.2)。
   *
   * 経由地に到着したと判定した瞬間 (`useWaypointArrival`) に
   * セットされ、「▶ 次の目的地へ出発する」で取り除かれる。
   */
  waypointArrival: { name: string } | null;
  /**
   * 経由地で休憩中 (到着シートをコンパクトバナーへ縮小中) か (v2.1.2)。
   *
   * true のあいだは「経由地で休憩中 — タップで次の目的地へ出発」の
   * バナーだけを出し、タップで出発 (リルート + 案内再開) できる。
   */
  waypointResting: boolean;
  /** 経由地到着シートを開く (同じ経由地で二重に開かない)。 */
  openWaypointArrival: (name: string) => void;
  /** 到着シートをコンパクトバナー (休憩中) へ縮小する。 */
  restAtWaypoint: () => void;
  /**
   * 経由地を出発する: 完了した経由地 (waypoints[0]) を取り除き、
   * 到着シート・休憩バナーを閉じる。
   *
   * リルート (現在地から最終目的地へ再検索) は呼び出し側
   * (`WaypointArrivalSheet`) が生の GPS 位置 + 進行方位で行う。
   */
  departFromWaypoint: () => void;
  /** 経由地ピックモードを切り替える。 */
  setWaypointPickMode: (enabled: boolean) => void;
  /**
   * 経由地ピック検索を開く (戻り先と自動カテゴリを指定できる)。
   *
   * `genre` を渡すと検索シートを開いた直後にそのカテゴリで
   * ルート沿い検索を自動実行する (「ルート沿いのコンビニ」ワンタップ)。
   */
  startWaypointPick: (returnMode: 'route_select' | 'navigating', genre?: string) => void;
  /** 経由地ピックの自動カテゴリを消費 (null 化) する。 */
  clearPendingRouteGenre: () => void;
  /** 「このエリアで再検索」の地図中心座標を設定する。 */
  setReSearchCenter: (center: Coordinate | null) => void;
  /** 直近のスポット検索の基準点を記録する (null でチップ非表示)。 */
  setAreaSearchBase: (center: Coordinate | null) => void;
  /** 地図が検索基準点から離れたかどうかを更新する。 */
  setAreaSearchMoved: (moved: boolean) => void;
  /** 「別ルートで帰る」フラグを切り替える。 */
  setPreferDifferentRoute: (enabled: boolean) => void;
  /**
   * 出発地を設定する。null で「現在地 (GPS) 出発」へ戻す。
   *
   * 経路確認シートの出発地ピル → 出発地選択ピッカーから呼ぶ。
   * ルート候補は useRoutePlanner が origin の変化を見て取り直す。
   */
  setOrigin: (place: SearchResult | null) => void;
  /** 出発地選択ピッカー (シート) の表示。 */
  originPickerVisible: boolean;
  /** 出発地選択ピッカーの開閉。 */
  setOriginPickerVisible: (visible: boolean) => void;
  /**
   * 「地図上で場所を選ぶ」モード。
   *
   * 地図中央の照準ピンで地点を合わせ、「この場所を出発地にする」
   * で確定する。確定は MapCanvas 側から setOrigin で行う。
   */
  originMapPickMode: boolean;
  /** 「地図上で場所を選ぶ」モードを切り替える。 */
  setOriginMapPickMode: (enabled: boolean) => void;
  /**
   * 別ルート帰宅: 出発地と目的地を入れ替え、行きと違う候補を優先する。
   *
   * ワンタップで呼ばれる。ルートの再取得は useRoutePlanner が
   * origin / destination の変化を見て行い、取得後に
   * preferDifferentRoute フラグを見てメイン以外の候補を選ぶ。
   */
  requestReturnRoute: () => void;
  clearRoute: () => void;
  /**
   * 目的地・ルート候補・ナビ進捗をすべて破棄してホームへ戻す。
   *
   * ルート選択を閉じるとき・ナビを終了するときに使う。
   * 地図に目的地のピンやルート線が残らないようにするため、
   * 状態はすべてまとめてリセットする。
   */
  resetDestination: () => void;
  swapOriginDestination: () => void;
  setRouteLoading: (loading: boolean) => void;
  setRouteError: (error: string | null) => void;
  setRoutePlans: (plans: Partial<Record<TravelMode, RoutePlan>>) => void;
  /** 移動手段のルート案を 1 つだけ差し替える (リルート時に使う)。 */
  setRoutePlan: (travelMode: TravelMode, plan: RoutePlan) => void;
  /**
   * GPX コースを読み込み、ルート確認画面を開く。
   *
   * - 出発地 = コース始点、目的地 = コース終点に設定する。
   * - サーバールートの代わりに GPX の軌跡そのものをルート案として登録し、
   *   useRoutePlanner を停止させる (gpxCourse がセットされている間)。
   * - 地図にはスタート / ゴールピンと軌跡ポリラインが描かれる。
   */
  loadGpxCourse: (course: GpxCourse) => void;
  /**
   * 「通った道で帰る (軌跡逆再生)」: 逆再生コースで即ナビを開始する。
   *
   * `loadGpxCourse` と同じくコースそのものをルート案として登録するが、
   * 出発地を **null (現在地)** にする点が違う — 今いる場所から
   * そのまま出発する実走行ナビとして始める (デモ走行にならない)。
   * 曲がり角案内・残り距離・到着予想は GPX ナビと同じ仕組みで動く。
   */
  startReverseCourseNavigation: (course: GpxCourse) => void;
  /**
   * GPX コースのデータだけを先に投入する (画面モードは変えない)。
   *
   * 「もう一度このコースを走る」で使う: 走行記録のサブ画面が
   * 閉じアニメーションで消えているあいだにルート案を用意しておき、
   * 閉じきった瞬間に `commitGpxCourseMode()` でルート候補画面へ
   * 切り替える。空の地図が一瞬映るのを防ぐため。
   */
  prepareGpxCourse: (course: GpxCourse) => void;
  /** prepareGpxCourse で投入したコースのルート候補画面へ切り替える。 */
  commitGpxCourseMode: () => void;
  /** GPX コースの状態を解除する (リルート・出発地変更時)。 */
  setGpxCourse: (course: GpxCourse | null) => void;
  /** 選択中のルートを切り替える (地図のバッジ・一覧カードから呼ぶ)。 */
  selectRoute: (index: number) => void;

  setNavProgress: (progress: NavProgress | null) => void;
  /**
   * ナビだけを終了してルート選択画面へ戻る (ルート候補は残す)。
   *
   * デモ走行・到着フラグも解除する。
   */
  exitNavigation: () => void;
  setArrived: (arrived: boolean) => void;
  /** 到着画面の表示内容を設定する。 */
  setArrivalSummary: (summary: ArrivalSummary | null) => void;
  setRerouting: (rerouting: boolean) => void;
  setDemoMode: (enabled: boolean) => void;
  toggleDemoPause: () => void;
  /** カメラが現在地に追従するかどうかを設定する。 */
  setCameraFollowing: (following: boolean) => void;
  /** ナビ中カメラの向き (進行方向アップ / 北固定) を切り替える (v2.1.4)。 */
  setNavHeadingUp: (up: boolean) => void;
  /** 走破マップ (過去のライドログ軌跡) の表示を切り替える。 */
  toggleShowRideTracks: () => void;
  /** 場所を長押しして探している最中かどうかを設定する。 */
  setPlaceLookupLoading: (loading: boolean) => void;
}

/**
 * 移動手段における選択中のルート index。
 *
 * 候補数を超えた index は 0 に戻す (候補が減ったときにずれないように)。
 */
export function selectedIndexFor(
  plans: Partial<Record<TravelMode, RoutePlan>>,
  selectedRouteIndexes: Record<TravelMode, number>,
  mode: TravelMode,
): number {
  const options = routeOptionsOf(plans[mode]);
  if (options.length === 0) return 0;
  const index = selectedRouteIndexes[mode] ?? 0;
  return Math.max(0, Math.min(index, options.length - 1));
}

/** 選択中のルートの到着予定時刻を計算する。 */
function etaFor(
  plans: Partial<Record<TravelMode, RoutePlan>>,
  etas: Partial<Record<TravelMode, number[]>>,
  selectedRouteIndexes: Record<TravelMode, number>,
  mode: TravelMode,
): number | null {
  const list = etas[mode];
  if (!list) return null;
  return list[selectedIndexFor(plans, selectedRouteIndexes, mode)] ?? null;
}

/**
 * GPX コース読み込み後のストア状態を組み立てる。
 *
 * 軌跡そのものを 1 本のルート案にし、出発地 = 始点 / 目的地 = 終点に
 * 設定する。`mode` は含めない (呼び出し側で loadGpxCourse は
 * `route_select` へ、prepareGpxCourse は現状維持を重ねる)。
 */
function gpxCourseState(course: GpxCourse, state: AppStore): Partial<AppStore> {
  const points = course.points;
  const first = points[0];
  const last = points[points.length - 1];

  /** GPX 軌跡そのものを 1 本のルート案に組み立てる。 */
  // geometry は [lng, lat] タプル列 (サーバールートと同じ形式)。
  const option: RouteOption = {
    distance: course.totalDistanceMeters,
    duration: course.estimatedDurationS,
    geometry: {
      type: 'LineString',
      coordinates: points.map((p) => [p.longitude, p.latitude] as [number, number]),
    },
    elevations: course.elevations,
    summary: course.name,
    steps: [
      {
        instruction: 'コースに沿って進みます',
        maneuverType: 'depart',
        distance: course.totalDistanceMeters,
        duration: course.estimatedDurationS,
        location: first,
        startDistance: 0,
        endDistance: course.totalDistanceMeters,
      },
    ],
  };
  const plan: RoutePlan = { primary: option, alternatives: [] };

  return {
    gpxCourse: course,
    origin: {
      id: 'gpx-start',
      name: `${course.name} (始点)`,
      address: '',
      latitude: first.latitude,
      longitude: first.longitude,
    },
    destination: {
      id: 'gpx-goal',
      name: `${course.name} (終点)`,
      address: '',
      latitude: last.latitude,
      longitude: last.longitude,
    },
    waypoints: [],
    routePlans: { [state.travelMode]: plan },
    selectedRouteIndexes: {
      ...state.selectedRouteIndexes,
      [state.travelMode]: 0,
    },
    routeError: null,
    routeLoading: false,
    navProgress: null,
    originPickerVisible: false,
    originMapPickMode: false,
    // ルート確認に戻るのでデモ等も一旦解除する。
    isDemoMode: false,
    isDemoPaused: false,
    hasArrived: false,
  };
}

export const useAppStore = create<AppStore>((set, get) => ({
  mode: 'home',
  previousMode: 'home',
  subScreenReturnMode: 'home',

  travelMode: 'cycling',
  routePolicy: 'roads',
  query: '',
  searchLoading: false,
  searchError: null,
  searchGeneration: 0,
  spotResults: [],
  selectedSpotIndex: null,
  searchSpotMode: false,

  origin: null,
  destination: null,
  placeDetail: null,
  placeDetailReturnMode: 'searching',
  waypoints: [],
  waypointPickMode: false,
  waypointPickReturnMode: 'route_select',
  pendingRouteGenre: null,
  waypointArrival: null,
  waypointResting: false,
  reSearchCenter: null,
  areaSearchBase: null,
  areaSearchMoved: false,
  originPickerVisible: false,
  originMapPickMode: false,
  preferDifferentRoute: false,
  lastRouteOrigin: null,
  routePlans: {},
  selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
  routeEtas: {},
  routeEta: null,
  routeLoading: false,
  routeError: null,
  gpxCourse: null,

  navProgress: null,
  hasArrived: false,
  arrivalSummary: null,
  isRerouting: false,
  isDemoMode: false,
  isDemoPaused: false,
  isCameraFollowing: true,
  navHeadingUp: true,
  showRideTracks: false,
  placeLookupLoading: false,

  setMode: (mode) => set({ mode }),

  openSearch: () =>
    set((state) => ({
      previousMode: state.mode === 'searching' ? state.previousMode : state.mode,
      mode: 'searching',
      searchError: null,
      searchLoading: false,
    })),

  closeSearch: () =>
    set((state) => ({
      mode: state.previousMode === 'searching' ? 'home' : state.previousMode,
      searchLoading: false,
      // 検索を閉じたら経由地ピックも打ち切る。
      waypointPickMode: false,
      pendingRouteGenre: null,
      // 検索結果 (番号ピン + ミニカード) と入力欄を**すべて消す** (v2.1.4)。
      // 以前はピンを残して「開き直せば一覧に戻れる」仕様だったが、
      // 検索から戻ったあとも古い検索結果のピンが地図に残り続ける
      // 不具合として報告されたため、閉じた時点で完全リセットする。
      query: '',
      spotResults: [],
      selectedSpotIndex: null,
      searchSpotMode: false,
    })),

  openMenu: () =>
    set((state) => ({
      previousMode: state.mode === 'menu' ? state.previousMode : state.mode,
      mode: 'menu',
    })),

  closeMenu: () =>
    set((state) => ({
      mode: state.previousMode === 'menu' ? 'home' : state.previousMode,
    })),

  /**
   * サブ画面 (お気に入り・履歴・オフラインマップ・設定) を開く。
   *
   * メニューから開いたときはメニューへ、検索画面から開いたときは
   * 検索画面へ戻れるように、戻り先を覚えておく。
   */
  openSubScreen: (mode) =>
    set((state) => ({
      subScreenReturnMode: state.mode === 'menu' ? 'menu' : state.mode,
      mode,
    })),

  /** サブ画面を閉じて、覚えておいた戻り先へ戻る。 */
  closeSubScreen: () =>
    set((state) => ({
      mode: state.subScreenReturnMode,
    })),

  setTravelMode: (travelMode) =>
    set((state) => ({
      travelMode,
      routeError: null,
      routeEta: etaFor(
        state.routePlans,
        state.routeEtas,
        state.selectedRouteIndexes,
        travelMode,
      ),
    })),

  // ルートの取り直しは useRoutePlanner が routePolicy の変化を見て行う。
  // ここではタブの即時反映のためにエラーだけ消しておく。
  setRoutePolicy: (routePolicy) => set({ routePolicy, routeError: null }),

  setQuery: (query) =>
    set({
      query,
      // 入力を始めたら前の検索結果 (ピン + ミニカード) を一度消す。
      // 新しい結果はデバウンス後の検索で置き換わる。
      // (v2.1.3) 検索文を **クリアしたときも** 消す — 以前は空文字のとき
      // 古い結果を残していたため、✕ ボタンを押してもピンが残っていた。
      spotResults: [],
      selectedSpotIndex: null,
      searchSpotMode: false,
    }),
  setSearchLoading: (searchLoading) => set({ searchLoading }),
  setSearchError: (searchError) => set({ searchError }),

  nextSearchGeneration: () => {
    set((state) => ({ searchGeneration: state.searchGeneration + 1 }));
    return get().searchGeneration;
  },

  /**
   * 検索結果を設定する (テキスト検索・クイックカテゴリ・ルート沿いの共通出口)。
   *
   * 1 件目を選択した状態で始める (地図ピン ↔ ミニカードの連動の基準点)。
   */
  setSpotResults: (spotResults) =>
    set({
      spotResults,
      selectedSpotIndex: spotResults.length > 0 ? 0 : null,
      searchSpotMode: spotResults.length > 0,
    }),

  /**
   * 現在地の移動に合わせて結果を距離順に並べ替える。
   *
   * 選択中のスポットは**同じ場所を指し続ける** (id で追跡)。
   */
  resortSpotResults: (results) =>
    set((state) => {
      if (state.spotResults.length === 0) return state;
      const selected =
        state.selectedSpotIndex != null ? state.spotResults[state.selectedSpotIndex] : null;
      const nextIndex = selected
        ? Math.max(0, results.findIndex((result) => result.id === selected.id))
        : state.selectedSpotIndex;
      return { spotResults: results, selectedSpotIndex: nextIndex };
    }),

  /** 選択中スポットを切り替える (ミニカード ↔ 地図ピンの双方向連動)。 */
  selectSpot: (index) =>
    set((state) => {
      if (state.spotResults.length === 0) return state;
      const clamped = Math.max(0, Math.min(index, state.spotResults.length - 1));
      if (state.selectedSpotIndex === clamped) return state;
      return { selectedSpotIndex: clamped };
    }),

  /** 検索結果を消す。 */
  clearSpotResults: () =>
    set({ spotResults: [], selectedSpotIndex: null, searchSpotMode: false }),

  setDestination: (destination) => {
    const state = get();
    // 新しい目的地 = 新しい行き先 = 「出発地」を記録する潮時。
    // (同じ目的地の再設定では出発地を更新しない)
    // 現在地出発のときだけ記録する (独自出発地があるときは
    // 「別ルートで帰る」の出発地入れ替えで処理するため不要)。
    let lastRouteOrigin = state.lastRouteOrigin;
    const isNewTrip = state.destination?.id !== destination.id;
    if (isNewTrip && !state.origin) {
      const position = useLocationStore.getState().position;
      if (position) {
        lastRouteOrigin = {
          id: 'last-route-origin',
          name: '出発地',
          address: '',
          latitude: position.latitude,
          longitude: position.longitude,
        };
      }
    }
    set({ destination, routeError: null, lastRouteOrigin });
  },

  /**
   * 目的地詳細シートを開く。
   *
   * 詳細画面では移動手段ごとの所要時間を出したいので、
   * 開いたと同時に目的地として登録してルート計算を始める。
   */
  openPlaceDetail: (place) => {
    // 経由地ピック中は「目的地」として開かない。
    // 詳細シートの「経由地に追加」から経由地として登録するので、
    // 既存の目的地・移動手段・ルート状態は差し替えない。
    if (get().waypointPickMode) {
      set({
        placeDetail: place,
        mode: 'place_detail',
        // 追加をやめたときはルート選択画面へ戻す。
        placeDetailReturnMode: 'route_select',
        isCameraFollowing: false,
      });
      return;
    }

    // 既定の移動手段は設定に従う。
    const { defaultTravelMode } = useSettingsStore.getState().settings;
    const { mode, placeDetailReturnMode } = get();

    set({
      placeDetail: place,
      destination: place,
      routeError: null,
      travelMode: defaultTravelMode,
      mode: 'place_detail',
      // どこから開いたかを覚えておき、閉じるときの戻り先にする。
      // (検索画面から開いたときは検索画面へ、
      //  地図を長押しして開いたときはホーム画面へ戻る)
      placeDetailReturnMode:
        mode === 'place_detail' ? placeDetailReturnMode : mode,
      // 地図を目的地へ寄せるため、現在地への追従は解除する。
      isCameraFollowing: false,
    });
  },

  /**
   * 目的地詳細シートを閉じる。
   *
   * 戻り先は開いたときの画面 (検索画面 / ホーム画面)。
   * 目的地とルート候補は破棄する
   * (検索画面に残ると、地図にルート線が出てしまうため)。
   */
  closePlaceDetail: () => {
    // 経由地ピック中のキャンセルは、目的地とルートを温存したまま
    // ルート選択画面へ戻るだけ (フラグはここで打ち切る)。
    if (get().waypointPickMode) {
      set({
        placeDetail: null,
        waypointPickMode: false,
        mode: 'route_select',
        isCameraFollowing: true,
      });
      return;
    }
    get().clearRoute();
    set((state) => {
      const backTo = state.placeDetailReturnMode;
      return {
        placeDetail: null,
        destination: null,
        mode: backTo,
        // 通常画面へ戻ったら現在地への追従を再開する。
        // (詳細画面を開いたときに解除した追従をそのままにしない)
        isCameraFollowing: backTo === 'home' || backTo === 'searching' ? true : state.isCameraFollowing,
      };
    });
  },

  /** 経由地を追加する。同じ場所は 1 つしか登録しない。 */
  addWaypoint: (place) =>
    set((state) => {
      if (state.waypoints.some((item) => item.id === place.id)) return state;
      return { waypoints: [...state.waypoints, place] };
    }),

  /** 経由地を前後に入れ替える (リストの端では何もしない)。 */
  moveWaypoint: (id, delta) =>
    set((state) => {
      const index = state.waypoints.findIndex((item) => item.id === id);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= state.waypoints.length) return state;
      const waypoints = [...state.waypoints];
      const [moved] = waypoints.splice(index, 1);
      waypoints.splice(target, 0, moved);
      return { waypoints };
    }),

  /** 経由地を取り除く。 */
  removeWaypoint: (id) =>
    set((state) => ({ waypoints: state.waypoints.filter((item) => item.id !== id) })),

  /** 経由地をすべて取り除く。 */
  clearWaypoints: () => set({ waypoints: [] }),

  /** 経由地到着シートを開く (すでに開いている / 休憩中なら何もしない)。 */
  openWaypointArrival: (name) =>
    set((state) =>
      state.waypointArrival != null ? state : { waypointArrival: { name }, waypointResting: false },
    ),

  /** 到着シートをコンパクトバナー (休憩中) へ縮小する。 */
  restAtWaypoint: () => set({ waypointResting: true }),

  /** 経由地を出発する: 完了した経由地を取り除き、シートとバナーを閉じる。 */
  departFromWaypoint: () =>
    set((state) => ({
      waypoints: state.waypoints.slice(1),
      waypointArrival: null,
      waypointResting: false,
    })),

  /** 経由地ピックモードを切り替える。 */
  setWaypointPickMode: (waypointPickMode) => set({ waypointPickMode }),

  /** 経由地ピックの戻り先を設定する。 */
  setWaypointPickReturnMode: (waypointPickReturnMode) => set({ waypointPickReturnMode }),

  /**
   * 経由地ピック検索を開く (ナビ中の「立ち寄り」・ルート確認の
   * 「ルート沿い」ワンタップ共通)。
   *
   * `genre` を指定すると検索シートを開いた直後にそのカテゴリで
   * ルート沿い検索を自動実行する。
   */
  startWaypointPick: (returnMode, genre) => {
    set((state) => ({
      waypointPickMode: true,
      waypointPickReturnMode: returnMode,
      pendingRouteGenre: genre ?? null,
      // 閉じたときに元の画面 (ルート確認 / ナビ中) へ正確に戻れるよう
      // previousMode を更新する (openSearch と同じ規約)。
      previousMode: state.mode === 'searching' ? state.previousMode : state.mode,
      mode: 'searching',
      searchError: null,
      searchLoading: false,
    }));
  },

  /** 経由地ピックの自動カテゴリを消費する。 */
  clearPendingRouteGenre: () => set({ pendingRouteGenre: null }),

  /** 「このエリアで再検索」の地図中心座標を設定する。 */
  setReSearchCenter: (reSearchCenter) => set({ reSearchCenter }),

  /** 直近のスポット検索の基準点を記録する。 */
  setAreaSearchBase: (areaSearchBase) => set({ areaSearchBase, areaSearchMoved: false }),

  /** 地図が検索基準点から離れたかどうかを更新する。 */
  setAreaSearchMoved: (areaSearchMoved) => set({ areaSearchMoved }),

  /** 「別ルートで帰る」フラグを切り替える。 */
  setPreferDifferentRoute: (preferDifferentRoute) => set({ preferDifferentRoute }),

  /**
   * 別ルート帰宅 (行きと違う道で帰る)。
   *
   * 出発地と目的地を入れ替えてルートを取り直させ、取得後は
   * メイン (index 0) 以外の候補を自動選択する (useRoutePlanner で消費)。
   */
  requestReturnRoute: () => {
    const { origin, destination, lastRouteOrigin } = get();
    if (!destination) return;

    // 独自の出発地を設定しているときは単純に入れ替える。
    if (origin) {
      set({
        origin: destination,
        destination: origin,
        waypointPickMode: false,
        preferDifferentRoute: true,
        routePlans: {},
        routeEtas: {},
        routeEta: null,
        routeError: null,
        selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
      });
      return;
    }

    // 現在地出発のときは、行きの出発地点を帰り先にして
    // 現在地 (進行中の位置) から出発し直す (origin は null のまま)。
    if (!lastRouteOrigin) return;
    set({
      destination: lastRouteOrigin,
      waypointPickMode: false,
      preferDifferentRoute: true,
      routePlans: {},
      routeEtas: {},
      routeEta: null,
      routeError: null,
      selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
    });
  },

  clearRoute: () =>
    set({
      preferDifferentRoute: false,
      routePlans: {},
      routeEtas: {},
      routeEta: null,
      routeError: null,
      navProgress: null,
      selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
    }),

  resetDestination: () => {
    // デモの疑似位置はここで破棄する。
    // (地図の現在地マーカーとカメラを実測の現在地へ戻すため)
    clearDemoPosition();
    set({
      mode: 'home',
      destination: null,
      placeDetail: null,
      waypoints: [],
      waypointPickMode: false,
      pendingRouteGenre: null,
      waypointArrival: null,
      waypointResting: false,
      origin: null,
      originPickerVisible: false,
      originMapPickMode: false,
      spotResults: [],
      selectedSpotIndex: null,
      searchSpotMode: false,
      preferDifferentRoute: false,
      lastRouteOrigin: null,
      routePlans: {},
      routeEtas: {},
      routeEta: null,
      routeError: null,
      gpxCourse: null,
      navProgress: null,
      hasArrived: false,
      arrivalSummary: null,
      isRerouting: false,
      isDemoMode: false,
      isDemoPaused: false,
      selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
      // 目的地のピンを消すときはカメラも通常状態へ戻す。
      isCameraFollowing: true,
    });
  },

  /**
   * 出発地を設定する (null で現在地出発へ戻す)。
   *
   * ルート候補は空にして、useRoutePlanner が origin の変化を
   * 見て取り直す。
   */
  setOrigin: (place) =>
    set({
      origin: place,
      originPickerVisible: false,
      originMapPickMode: false,
      routePlans: {},
      routeEtas: {},
      routeEta: null,
      routeError: null,
      // GPX コース読み込み中に出発地を変えたらコースモードは解除
      // (サーバールートの計算に戻す)。
      gpxCourse: null,
      selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
    }),

  setOriginPickerVisible: (visible) => set({ originPickerVisible: visible }),

  setOriginMapPickMode: (enabled) =>
    set({
      originMapPickMode: enabled,
      // 地図ピックに入るときはピッカーを閉じる。
      originPickerVisible: false,
    }),

  /**
   * 出発地と目的地を入れ替えてルートを取り直す。
   *
   * - 独自の出発地があるとき: 出発地 ↔ 目的地をそのまま反転。
   * - 現在地出発のとき: **現在地を目的地にし、元の目的地を出発地にする**
   *   (現在地が分からないときは入れ替えない)。
   */
  swapOriginDestination: () => {
    const { origin, destination } = get();
    if (!destination) return;

    // 現在地出発: 元の目的地を出発地に、現在地を目的地にする。
    if (!origin) {
      const position = useLocationStore.getState().position;
      if (!position) return;
      set({
        origin: destination,
        destination: {
          id: 'current-position',
          name: '現在地',
          address: '',
          latitude: position.latitude,
          longitude: position.longitude,
        },
        routePlans: {},
        routeEtas: {},
        routeEta: null,
        routeError: null,
        selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
      });
      return;
    }

    set({
      origin: destination,
      destination: origin,
      routePlans: {},
      routeEtas: {},
      routeEta: null,
      routeError: null,
      selectedRouteIndexes: { driving: 0, walking: 0, cycling: 0 },
    });
  },

  setRouteLoading: (routeLoading) => set({ routeLoading }),
  setRouteError: (routeError) => set({ routeError }),

  setRoutePlans: (plans) =>
    set((state) => {
      // ルート候補ごとの到着予定時刻をまとめて計算する。
      // (描画のたびに Date.now() を呼ぶと不純な副作用になるため)
      // 自転車モードはリアル計算モデル (坂・曲がり角・信号待ち) の
      // 所要時間を ETA の基準にする。
      const pace = useSettingsStore.getState().settings.cyclingPace;
      const cruiseSpeedKmh = cyclingCruiseSpeedKmh(pace);
      const base = Date.now();
      const etas: Partial<Record<TravelMode, number[]>> = {};
      for (const [mode, plan] of Object.entries(plans) as [TravelMode, RoutePlan][]) {
        etas[mode] = routeOptionsOf(plan).map(
          (option) => base + displayDurationFor(option, mode, cruiseSpeedKmh) * 1000,
        );
      }

      return {
        routePlans: plans,
        routeEtas: etas,
        routeEta: etaFor(plans, etas, state.selectedRouteIndexes, state.travelMode),
      };
    }),

  /**
   * GPX コースを読み込む (GPXコース読み込み機能)。
   *
   * 出発地をコース始点・目的地をコース終点に設定し、GPX の軌跡そのものを
   * ルート案として登録する。サーバールートは取らない (useRoutePlanner 停止)。
   * ルート選択画面が開き、通常どおり「ナビ開始」「デモ走行」が使える。
   */
  loadGpxCourse: (course) =>
    set((state) => ({
      ...gpxCourseState(course, state),
      mode: 'route_select',
    })),

  /**
   * 「通った道で帰る (軌跡逆再生)」: 逆再生コースで即ナビを開始する。
   *
   * - コースそのものをルート案として登録 (GPX ナビと同じ仕組み)。
   * - 出発地は **null (現在地)** にする: 今いる場所からそのまま
   *   出発する実走行ナビとして開始する (デモ走行にしない)。
   * - 目的地はコース終点 = 通ってきた出発地点。
   * - 現在地追従カメラで開始する (ナビ開始ボタンと同じ挙動)。
   */
  startReverseCourseNavigation: (course) =>
    set((state) => ({
      ...gpxCourseState(course, state),
      origin: null,
      mode: 'navigating',
      isCameraFollowing: true,
    })),

  prepareGpxCourse: (course) =>
    set((state) => ({
      // 画面モード (mode) は現在のまま。閉じアニメーションのあいだに
      // ルート案・出発地・目的地を先に用意しておくだけ。
      ...gpxCourseState(course, state),
    })),

  commitGpxCourseMode: () =>
    set({
      mode: 'route_select',
    }),

  /** GPX コースの状態を解除する。サーバールートの計算は useRoutePlanner に戻る。 */
  setGpxCourse: (course) => set({ gpxCourse: course }),

  /**
   * 移動手段のルート案を 1 つだけ差し替える。
   *
   * リルートするときだけ使う。ほかの移動手段のルート案は残したままにする。
   */
  setRoutePlan: (travelMode, plan) =>
    set((state) => {
      const routePlans = { ...state.routePlans, [travelMode]: plan };
      // 自転車モードはリアル計算モデルの所要時間を ETA の基準にする。
      const pace = useSettingsStore.getState().settings.cyclingPace;
      const cruiseSpeedKmh = cyclingCruiseSpeedKmh(pace);
      const base = Date.now();
      const routeEtas = {
        ...state.routeEtas,
        [travelMode]: routeOptionsOf(plan).map(
          (option) => base + displayDurationFor(option, travelMode, cruiseSpeedKmh) * 1000,
        ),
      };

      return {
        routePlans,
        routeEtas,
        routeEta: etaFor(routePlans, routeEtas, state.selectedRouteIndexes, travelMode),
      };
    }),

  selectRoute: (index) =>
    set((state) => {
      const options = routeOptionsOf(state.routePlans[state.travelMode]);
      if (options.length === 0) return state;

      const clamped = Math.max(0, Math.min(index, options.length - 1));
      const list = state.routeEtas[state.travelMode] ?? [];

      return {
        selectedRouteIndexes: {
          ...state.selectedRouteIndexes,
          [state.travelMode]: clamped,
        },
        routeEta: list[clamped] ?? null,
      };
    }),

  setNavProgress: (navProgress) => set({ navProgress }),

  exitNavigation: () => {
    // デモの疑似位置はここで破棄する。
    clearDemoPosition();
    set({
      mode: 'route_select',
      navProgress: null,
      hasArrived: false,
      arrivalSummary: null,
      isRerouting: false,
      isDemoMode: false,
      isDemoPaused: false,
    });
  },

  setArrived: (hasArrived) => set({ hasArrived }),

  setArrivalSummary: (arrivalSummary) => set({ arrivalSummary }),

  setRerouting: (isRerouting) => set({ isRerouting }),

  setDemoMode: (isDemoMode) => {
    // デモを解除するときは疑似位置を破棄して実測の現在地へ戻す。
    if (!isDemoMode) clearDemoPosition();
    set({ isDemoMode, isDemoPaused: false });
  },

  toggleDemoPause: () => set((state) => ({ isDemoPaused: !state.isDemoPaused })),

  setCameraFollowing: (isCameraFollowing) => set({ isCameraFollowing }),
  setNavHeadingUp: (navHeadingUp) => set({ navHeadingUp }),

  toggleShowRideTracks: () =>
    set((state) => ({ showRideTracks: !state.showRideTracks })),

  setPlaceLookupLoading: (placeLookupLoading) => set({ placeLookupLoading }),
}));
