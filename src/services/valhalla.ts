import { coordinateAtRatio } from '../utils/geo';
import type { Coordinate, RouteOption, RoutePlan, RoutePolicy, RouteStep, TravelMode } from '../types';

/**
 * Valhalla ルーティングエンジン (自転車ルートのメインエンジン)。
 *
 * 公開インスタンス `https://valhalla1.openstreetmap.de/route` (POST JSON、
 * API キー不要) を使う。自転車モードでは **`costing: "pedestrian"`** を使う —
 * 日本の OSM データでは車道中心に描かれた自転車 costing より
 * **歩道線 (footway) を正しくトレース**でき、街乗りの実態に合うため。
 * 歩道優先の度合いは方針別パラメータで調整する。
 *
 * - 応答の `trip.legs[].shape` は 6 桁精度の encoded polyline
 *   (緯度・経度の順) なのでデコードして既存の RouteOption 形式へ統合する。
 * - マニューバは日本語 (`language: "ja"`) で返る。曲がり方向は
 *   `bearing_before` / `bearing_after` の差から幾何学的に算出する
 *   (インスタンスごとの maneuver type 番号の揺れに依存しないため)。
 * - 代替ルートは `alternates: 2` を要求する。公開インスタンスは
 *   現状 1 本しか返さないため、足りない候補は routing.ts 側で
 *   ORS の代替ルートで補完する。
 */

const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route';

/** 候補ルートの上限 (メイン + 代替 2 本)。 */
export const MAX_ROUTE_CANDIDATES = 3;

/** 方針別の歩行者 costing パラメータ (候補ごとのバリアント)。 */
type PedestrianCosting = {
  /**
   * 階段・歩道橋の回避度。**0.0 = できる限り回避**。
   * (自転車を押して昇降する階段や歩道橋は実走行で避けたい)
   * `use_stairs` は本仕様の指定キー。同名の意味を持つ
   * 別名 `use_steps` も併せて 0 にして、Valhalla のバージョン差に備える
   * (未知のキーは無視されるため害はない)。
   */
  use_stairs: number;
  use_steps: number;
  /**
   * 歩道・遊歩道・自転車歩行者道への優先度。
   * 1.0 未満で歩道の通行コストが下がる (**値が小さいほど強く優先**)。
   */
  walkway_factor: number;
  /**
   * 車道に接続された歩道 (sideway) への優先度 (v2.1.3 追加)。
   * **0.3 = 歩道を強く優先** し、車道中心の経路を避ける。
   */
  sidewalk_factor: number;
  /**
   * 路地 (alley) への許容度 (v2.1.3 追加)。
   * **0.5 = ほぼ使わない** (抜け道に誘導されない)。
   */
  alley_factor: number;
  /** フェリー (渡船) を使わない。 */
  use_ferry: number;
};

/**
 * 歩行者 costing の**基準セット (全方針共通)**。
 *
 * 日本の街乗り実態に合わせ、**地図上の歩道ライン (footway) を通ります — 車道ではなく**。
 * v2.1.3 で歩道優先をさらに強めた (車道 ↔ 歩道の往復が頻発するのを防ぐ):
 *
 * - `use_stairs: 0.0` — 階段・歩道橋を極力回避
 * - `walkway_factor: 0.3` — 歩道・遊歩道・自転車歩行者道を強く優先 (仕様指定値)
 * - `sidewalk_factor: 0.3` — 車道脇の歩道を強く優先 (仕様指定値)
 * - `alley_factor: 0.5` — 路地をほぼ使わない (仕様指定値)
 * - `use_ferry: 0.0` — 渡船を使わない
 */
const PEDESTRIAN_SIDEWALKS: PedestrianCosting = {
  use_stairs: 0.0,
  use_steps: 0.0,
  walkway_factor: 0.3,
  sidewalk_factor: 0.3,
  alley_factor: 0.5,
  use_ferry: 0.0,
};

/**
 * 方針ごとの costing バリアント (先頭 = 主候補)。
 *
 * どの方針でも**主候補は {@link PEDESTRIAN_SIDEWALKS} (歩道強優先)** に
 * 統一する。階段・歩道橋の回避 (0)、路地の不使用 (0.5)、渡船の不使用 (0)、
 * 車道脇歩道の優先 (0.3) は **全バリアント共通**で守る。
 * タブの性格は 2・3 番目のバリアントの walkway_factor の強弱だけで
 * 差別化する (強め / 緩め):
 *
 * - 大通り・標準 (快走): 歩道優先を少し緩め、まっすぐ進める道も候補化
 * - 安心 (歩道・川沿い): 歩道・遊歩道を最優先する候補も用意
 * - 平坦 (坂道回避): 同じく歩道優先で候補を揃える
 *
 * 公開 Valhalla インスタンスは `alternates` を返さないため、
 * このバリアントを並列要求して最大 3 本の候補を自前で揃える。
 */
const PEDESTRIAN_VARIANTS_BY_POLICY: Record<RoutePolicy, PedestrianCosting[]> = {
  roads: [
    { ...PEDESTRIAN_SIDEWALKS },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.35, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.5, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
  ],
  safe: [
    { ...PEDESTRIAN_SIDEWALKS },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.25, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.45, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
  ],
  flat: [
    { ...PEDESTRIAN_SIDEWALKS },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.35, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
    { use_stairs: 0, use_steps: 0, walkway_factor: 0.45, sidewalk_factor: 0.3, alley_factor: 0.5, use_ferry: 0 },
  ],
};

/** 二点間の距離 (m) (Haversine)。 */
function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6371008.8;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * 6 桁精度の encoded polyline をデコードする。
 *
 * Valhalla の shape は緯度・経度の順で delta 符号化されている。
 * 戻り値は GeoJSON と同じ [経度, 緯度] の順に並べ替えて返す。
 */
function decodeValhallaShape(shape: string): [number, number][] {
  const PRECISION = 1e6;
  const coordinates: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < shape.length) {
    let result = 1;
    let shift = 0;
    let b: number;
    do {
      b = shape.charCodeAt(index) - 63 - 1;
      index += 1;
      result += b << shift;
      shift += 5;
    } while (b >= 0x1f);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    result = 1;
    shift = 0;
    do {
      b = shape.charCodeAt(index) - 63 - 1;
      index += 1;
      result += b << shift;
      shift += 5;
    } while (b >= 0x1f);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coordinates.push([lng / PRECISION, lat / PRECISION]);
  }

  return coordinates;
}

/** 座標列の始点からの累積距離 (m) を返す。 */
function cumulativeDistances(coordinates: [number, number][]): number[] {
  const cumulative = new Array<number>(coordinates.length);
  cumulative[0] = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    cumulative[i] =
      cumulative[i - 1] + haversineMeters(coordinates[i - 1], coordinates[i]);
  }
  return cumulative;
}

/**
 * 進行方向の変化 (bearing の差) から曲がり方向を判定する。
 *
 * OSRM の maneuver.modifier と同じ語彙
 * (straight / slight left / left / sharp left / uturn / slight right / right / sharp right)。
 */
function modifierFromBearings(
  before: number | undefined,
  after: number | undefined,
): string | null {
  if (typeof before !== 'number' || typeof after !== 'number') return null;
  const delta = ((((after - before) % 360) + 540) % 360) - 180;
  const abs = Math.abs(delta);
  if (abs <= 20) return 'straight';
  if (abs >= 160) return 'uturn';
  const side = delta > 0 ? 'right' : 'left';
  if (abs <= 45) return `slight ${side}`;
  if (abs <= 120) return side;
  return `sharp ${side}`;
}

/** 日本語案内文からの曲がり方向の推定 (bearing が取れないときの保険)。 */
function modifierFromInstruction(instruction: string | undefined): string | null {
  if (!instruction) return null;
  if (/180度方向転換|反対方向|Uターン|Make a U-turn/i.test(instruction)) return 'uturn';
  if (/急な左|sharp left/i.test(instruction)) return 'sharp left';
  if (/急な右|sharp right/i.test(instruction)) return 'sharp right';
  if (/斜め左|slight left|左前方/i.test(instruction)) return 'slight left';
  if (/斜め右|slight right|右前方/i.test(instruction)) return 'slight right';
  if (/左方向|Turn left|左へ/i.test(instruction)) return 'left';
  if (/右方向|Turn right|右へ/i.test(instruction)) return 'right';
  if (/直進|Continue|まっすぐ/i.test(instruction)) return 'straight';
  return null;
}

/** ラウンドアバウント (環状交差点) の案内かどうか。 */
function isRoundaboutInstruction(instruction: string | undefined): boolean {
  if (!instruction) return false;
  return /ラウンドアバウト|環状交差点|roundabout/i.test(instruction);
}

/** Valhalla のマニューバ 1 件を RouteStep へ変換する。 */
function normalizeManeuver(
  maneuver: any,
  coordinates: [number, number][],
  cumulative: number[],
  isFirst: boolean,
  isLast: boolean,
): RouteStep {
  const beginIndex = Math.max(0, Math.min(Number(maneuver?.begin_shape_index ?? 0), coordinates.length - 1));
  const endIndex = Math.max(beginIndex, Math.min(Number(maneuver?.end_shape_index ?? beginIndex), coordinates.length - 1));

  const rawInstruction = typeof maneuver?.instruction === 'string' ? maneuver.instruction : '';
  const modifier =
    modifierFromBearings(maneuver?.bearing_before, maneuver?.bearing_after) ??
    modifierFromInstruction(rawInstruction) ??
    'straight';

  // マニューバ種別。先頭 / 末尾は出発・到着固定。
  // それ以外は案内文と方向から OSRM 互換の語彙へ正規化する
  // (既存のナビ UI・音声案内がそのまま流用できる)。
  let maneuverType = 'turn';
  if (isFirst) maneuverType = 'depart';
  else if (isLast) maneuverType = 'arrive';
  else if (isRoundaboutInstruction(rawInstruction)) maneuverType = 'roundabout';
  else if (/合流|merge/i.test(rawInstruction)) maneuverType = 'merge';
  else if (/ランプ|ramp/i.test(rawInstruction)) maneuverType = 'on ramp';
  else if (/分岐|fork/i.test(rawInstruction)) maneuverType = 'fork';
  else if (modifier === 'straight') maneuverType = 'continue';

  const point = coordinates[beginIndex] ?? [0, 0];
  const exitNumber = Number(maneuver?.exit);

  return {
    instruction: rawInstruction,
    maneuverType,
    maneuverModifier: modifier,
    // ラウンドアバウントの出口番号は案内文に含まれるため、
    // exit が取れるときだけ音声案内用に渡す。
    maneuverExit: Number.isFinite(exitNumber) && exitNumber > 0 ? exitNumber : undefined,
    roadName: Array.isArray(maneuver?.street_names) ? maneuver.street_names[0] : undefined,
    distance: Number(maneuver?.length ?? 0) * 1000,
    duration: Number(maneuver?.time ?? 0),
    location: { latitude: point[1], longitude: point[0] },
    startDistance: cumulative[beginIndex] ?? 0,
    endDistance: cumulative[endIndex] ?? 0,
  };
}

/** Valhalla の trip 1 件を RouteOption へ変換する。 */
function normalizeValhallaTrip(trip: any): RouteOption | null {
  const legs: any[] = Array.isArray(trip?.legs) ? trip.legs : [];
  if (legs.length === 0) return null;

  // 複数レッグ (経由地あり) は shape を連結する (継ぎ目の重複点は除く)。
  const coordinates: [number, number][] = [];
  legs.forEach((leg, legIndex) => {
    const decoded = decodeValhallaShape(String(leg?.shape ?? ''));
    decoded.forEach((point, pointIndex) => {
      if (legIndex > 0 && pointIndex === 0) return;
      coordinates.push(point);
    });
  });
  if (coordinates.length < 2) return null;

  const cumulative = cumulativeDistances(coordinates);

  // レッグごとのマニューバを連結する。
  // begin_shape_index はレッグ内の index なので、レッグ先頭の
  // グローバル座標 index へのオフセットを足して補正する。
  const steps: RouteStep[] = [];
  let shapeOffset = 0;
  legs.forEach((leg, legIndex) => {
    const legPoints = decodeValhallaShape(String(leg?.shape ?? ''));
    const legCumulative = cumulativeDistances(legPoints);
    const maneuvers: any[] = Array.isArray(leg?.maneuvers) ? leg.maneuvers : [];
    maneuvers.forEach((maneuver, maneuverIndex) => {
      const isFirstOfTrip = legIndex === 0 && maneuverIndex === 0;
      const isLastOfTrip = legIndex === legs.length - 1 && maneuverIndex === maneuvers.length - 1;
      // 中間レッグの最終マニューバは「経由地への到着」になるため、
      // 目的地到着と混ざらないよう読み飛ばす (ORS と同じ扱い)。
      if (!isLastOfTrip && maneuverIndex === maneuvers.length - 1 && maneuverIndex > 0) {
        return;
      }
      const step = normalizeManeuver(maneuver, legPoints, legCumulative, isFirstOfTrip, isLastOfTrip);
      // 経過距離をレッグのオフセット分ずらす。
      if (legIndex > 0) {
        const legOffset = cumulative[shapeOffset] ?? 0;
        step.startDistance += legOffset;
        step.endDistance += legOffset;
        const beginIndex = Math.min(
          Number(maneuver?.begin_shape_index ?? 0),
          legPoints.length - 1,
        );
        const globalPoint = coordinates[shapeOffset + beginIndex] ?? [0, 0];
        step.location = { latitude: globalPoint[1], longitude: globalPoint[0] };
      }
      steps.push(step);
    });
    shapeOffset += legPoints.length - 1;
  });

  const distance = Number(trip?.summary?.length ?? 0) * 1000;
  const duration = Number(trip?.summary?.time ?? 0);

  return {
    distance: distance > 0 ? distance : (cumulative[cumulative.length - 1] ?? 0),
    // summary.time が取れないときはマニューバの所要時間の合計で代用する。
    duration:
      duration > 0 ? duration : steps.reduce((total, step) => total + step.duration, 0),
    geometry: { type: 'LineString', coordinates },
    steps,
  };
}

/** Valhalla からの応答を待つ上限 (ms)。超えたら失敗扱いでフォールバックへ。 */
const VALHALLA_TIMEOUT_MS = 6000;

/** Valhalla ルート要求 1 回を送り、応答を RoutePlan へ正規化する。 */
async function requestValhalla(
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<RoutePlan | null> {
  // 内部タイムアウト付きコントローラ。Valhalla が応答しない ( hung ) ときに
  // 永久待ちにならないよう、6 秒で打ち切って ORS / OSRM へ即フォールバックする。
  // タイムアウトによる中断は「失敗」扱い (null を返す) にするため、
  // 外部中断 (画面を戻した等) とは区別する。
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, VALHALLA_TIMEOUT_MS);

  // 外側からの中断要求も内部のコントローラーに反映する。
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort);
  }

  let response: Response;
  try {
    response = await fetch(VALHALLA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
    // 外部からの中断 (画面を戻した等) だけは上位へ伝える。
    // タイムアウトは失敗扱い → null を返し OSRM / ORS へ切り替わる。
    if (signal?.aborted && !timedOut) {
      throw error instanceof Error && error.name === 'AbortError'
        ? error
        : new DOMException('Aborted', 'AbortError');
    }
    return null;
  }
  clearTimeout(timer);
  if (signal) signal.removeEventListener('abort', onExternalAbort);
  if (!response.ok) return null;

  let payload: any;
  try {
    payload = await response.json();
  } catch {
    return null;
  }

  const primary = normalizeValhallaTrip(payload?.trip);
  if (!primary) return null;

  const alternates: RouteOption[] = [];
  const rawAlternates: any[] = Array.isArray(payload?.alternates) ? payload.alternates : [];
  for (const alternate of rawAlternates) {
    if (alternates.length >= MAX_ROUTE_CANDIDATES - 1) break;
    const normalized = normalizeValhallaTrip(alternate?.trip);
    if (normalized) alternates.push(normalized);
  }

  return { primary, alternatives: alternates };
}

/**
 * 距離・所要時間がほぼ同じ候補を重複とみなすか。
 * (バリアント要求で同じ道順が返ることがあるため)
 */
function isDuplicateRoute(candidate: RouteOption, existing: RouteOption[]): boolean {
  return existing.some(
    (option) =>
      Math.abs(option.distance - candidate.distance) < 50 &&
      Math.abs(option.duration - candidate.duration) < 15,
  );
}

/**
 * 2 本のルートが「実質同じ道順 (同じ回廊)」かを座標から判定する。
 *
 * 片方の経路上の最大 24 地点を等間隔にサンプリングし、もう片方の
 * 経路上のサンプル点のいずれかから `toleranceM` 以内に収まる割合が
 * `shareThreshold` 以上なら同じ回廊とみなす。
 *
 * 距離・所要時間の差だけでは捉えられない「似た道の取り回し違い」
 * (吹き出しが重なって密集する原因) を除外するための判定。
 */
function routesShareCorridor(
  a: [number, number][],
  b: [number, number][],
  toleranceM = 40,
  shareThreshold = 0.7,
): boolean {
  if (a.length === 0 || b.length === 0) return false;

  // 比較先のサンプル点を先に作っておく (24 地点)。
  const bSamples: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const point = coordinateAtRatio(b, i / 23);
    if (point) bSamples.push([point.longitude, point.latitude]);
  }
  if (bSamples.length === 0) return false;

  let within = 0;
  let total = 0;
  for (let i = 0; i < 24; i += 1) {
    const point = coordinateAtRatio(a, i / 23);
    if (!point) continue;
    total += 1;
    const pa: [number, number] = [point.longitude, point.latitude];
    for (const pb of bSamples) {
      if (haversineMeters(pa, pb) <= toleranceM) {
        within += 1;
        break;
      }
    }
  }
  if (total === 0) return false;
  return within / total >= shareThreshold;
}

/**
 * 候補が既存候補のいずれかと重複 (距離・時間が近似 or 回廊が同じ) か。
 * routing.ts でも ORS 補完候補の絞り込みに使う。
 */
export function isDuplicateCandidate(candidate: RouteOption, existing: RouteOption[]): boolean {
  return (
    isDuplicateRoute(candidate, existing) ||
    existing.some((option) => routesShareCorridor(candidate.geometry.coordinates, option.geometry.coordinates))
  );
}

/**
 * Valhalla でルートを取得する。
 *
 * 自転車モード専用 (車・徒歩は従来どおり ORS / OSRM を使う)。
 * 方針の costing バリアント 3 種を並列要求し、重複を除いて
 * 最大 3 本の候補に揃える (公開インスタンスは alternates を返さない)。
 * 何らかの理由で取得できないときは null を返し、
 * 呼び出し側 (routing.ts) が ORS / OSRM へフォールバックする。
 */
export async function fetchValhallaRoute(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  signal?: AbortSignal,
  waypoints: Coordinate[] = [],
  routePolicy: RoutePolicy = 'roads',
  /** 出発点の移動方位 (degrees, 0 = 北)。リルート時に生の GPS 方位を渡す。 */
  originHeading?: number,
): Promise<RoutePlan | null> {
  // Valhalla は自転車ルートのメインエンジンとして使う。
  // (車・徒歩は costing の差別化が仕様と合わないため対象外)
  if (travelMode !== 'cycling') return null;

  // リルート時は「補正なしの生の現在地 GPS 座標 + 現在の移動方位」を
  // 出発点として渡す (同じ道へ戻す案内を防ぐ — v2.1.1)。
  // Valhalla の location `heading` は進行方向のヒントとして使われる。
  const originLocation: { lat: number; lon: number; type: 'break'; heading?: number } = {
    lat: origin.latitude,
    lon: origin.longitude,
    type: 'break',
  };
  if (originHeading != null && Number.isFinite(originHeading)) {
    originLocation.heading = originHeading;
  }

  const locations = [
    originLocation,
    ...waypoints.map((waypoint) => ({
      lat: waypoint.latitude,
      lon: waypoint.longitude,
      // through = 停止せず通過する経由地 (ルートはそこを通る)。
      type: 'through' as const,
    })),
    { lat: destination.latitude, lon: destination.longitude, type: 'break' },
  ];

  // 方針のバリアントを並列要求する (先頭 = 主候補)。
  // 自転車モードでは pedestrian costing で歩道ライン (footway) を
  // トレースさせる (車道中心の bicycle costing ではなく)。
  const variants = PEDESTRIAN_VARIANTS_BY_POLICY[routePolicy];
  const plans = await Promise.all(
    variants.map((costing) =>
      requestValhalla(
        {
          locations,
          costing: 'pedestrian',
          costing_options: { pedestrian: costing },
          alternates: MAX_ROUTE_CANDIDATES - 1,
          language: 'ja',
          units: 'kilometers',
        },
        signal,
      ).catch((error: unknown) => {
        // 中断は上位へ伝える (ORS / OSRM へ切り替えない)。
        if (error instanceof Error && error.name === 'AbortError') throw error;
        return null;
      }),
    ),
  );

  const successes = plans.filter((plan): plan is RoutePlan => plan != null);
  if (successes.length === 0) return null;

  // 主方針の応答を必ず先頭候補にする。
  const primary = successes[0]!.primary;
  const alternatives: RouteOption[] = [];
  const seen: RouteOption[] = [primary];
  for (const success of successes) {
    for (const option of [success.primary, ...success.alternatives]) {
      if (alternatives.length >= MAX_ROUTE_CANDIDATES - 1) break;
      if (isDuplicateCandidate(option, seen)) continue;
      alternatives.push(option);
      seen.push(option);
    }
  }

  return { primary, alternatives };
}
