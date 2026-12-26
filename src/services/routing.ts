import { CYCLING_SPEED_KMH, OSRM_BASE_URL, REQUEST_USER_AGENT } from '../config';
import type { Coordinate, RouteOption, RoutePlan, RoutePolicy, RouteStep, TravelMode } from '../types';
import { cumulativeDistances, positionAtDistanceAlong } from '../utils/geo';
import { buildJapaneseInstruction } from '../utils/routeInstructions';
import { fetchElevations, MAX_ELEVATION_POINTS_PER_REQUEST } from './elevation';
import { isAbortError } from './http';
import { fetchOrsRoute } from './openrouteservice';
import { MAX_ROUTE_CANDIDATES, fetchValhallaRoute, isDuplicateCandidate } from './valhalla';

const TIMEOUT_MS = 20000;

/** 自転車の平均速度 (m/s)。16km/h。 */
const CYCLING_SPEED_MPS = (CYCLING_SPEED_KMH * 1000) / 3600;

/** 標高フォールバックのサンプリング間隔 (m)。 */
const ELEVATION_SAMPLE_SPACING_M = 80;


/** OSRM の 1 ルートを内部形式に変換する。 */
function normalizeRoute(route: any, travelMode: TravelMode): RouteOption {
  const geometry = route?.geometry ?? { type: 'LineString', coordinates: [] };
  const coordinates: [number, number][] = (geometry.coordinates ?? []).map(
    (pair: any) => [Number(pair[0]), Number(pair[1])] as [number, number],
  );

  // 経由地の有無で OSRM の返り値が変わる。
  // legs は「出発地 → 経由地 → … → 目的地」の区間ごとに分かれる。
  const legs: any[] = Array.isArray(route?.legs) ? route.legs : [];
  const steps: RouteStep[] = [];
  let cumulative = 0;

  legs.forEach((leg, legIndex) => {
    const rawSteps: any[] = leg?.steps ?? [];

    rawSteps.forEach((raw, stepIndex) => {
      const maneuver = raw?.maneuver ?? {};
      const maneuverType = (maneuver.type ?? '').toString();

      // 中間の区間の最後のステップは「経由地への到着」なので、
      // 目的地到着の案内と混ざらないよう読み飛ばす。
      const isLastOfLeg = stepIndex === rawSteps.length - 1;
      if (isLastOfLeg && legIndex < legs.length - 1 && maneuverType === 'arrive') {
        return;
      }

      const location: [number, number] = maneuver.location ?? [0, 0];
      const distance = Number(raw?.distance ?? 0);
      const duration = Number(raw?.duration ?? 0);
      const roadName = (raw?.name ?? '').toString().trim() || undefined;
      const maneuverModifier = maneuver.modifier?.toString();
      // 環状交差点の出口番号。値が無いステップでは undefined のままにする。
      const rawExit = Number(maneuver.exit);
      const maneuverExit = Number.isFinite(rawExit) && rawExit > 0 ? rawExit : undefined;

      steps.push({
        instruction: buildJapaneseInstruction(maneuverType, maneuverModifier, roadName),
        maneuverType,
        maneuverModifier,
        maneuverExit,
        roadName,
        distance,
        duration,
        location: { longitude: Number(location[0]), latitude: Number(location[1]) },
        startDistance: cumulative,
        endDistance: cumulative + distance,
      });

      cumulative += distance;
    });
  });

  const distance = Number(route?.distance ?? 0);
  let duration = Number(route?.duration ?? 0);

  // 自転車は OSRM の速度モデル (約13km/h) ではなく、
  // 実際の平均速度 16km/h を基準に所要時間を測り直す。
  // ステップ単位の所要時間も同じ速度で測直すことで、
  // ナビ中の「残り時間」と全体の所要時間のズレを防ぐ。
  if (travelMode === 'cycling') {
    duration = distance / CYCLING_SPEED_MPS;
    for (const step of steps) {
      step.duration = step.distance / CYCLING_SPEED_MPS;
    }
  }

  return {
    distance,
    duration,
    geometry: { type: 'LineString', coordinates },
    steps,
    // OSRM の通り名要約。空文字のときは steps の「最も距離の長い道路名」で補う。
    summary: (route?.legs?.[0]?.summary ?? '').toString().trim(),
  };
}

/**
 * OSRM で経路を取得する (フォールバック用)。
 *
 * - メインルート (routes[0]) と代替ルート (routes[1..]) を返す。
 * - `alternatives=true` は長距離の経路でのみ代替が返ってくることがある。
 * - `waypoints` を渡すと、その地点を順番に経由するルートになる。
 * - `signal` を渡すと、外側から通信を打ち切れる。
 *   (画面を戻したあとに遅れてルート線が表示されるのを防ぐため)
 */
async function fetchOsrmRoute(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  signal?: AbortSignal,
  waypoints: Coordinate[] = [],
): Promise<RoutePlan> {
  const base = OSRM_BASE_URL[travelMode];
  // OSRM は「出発地;経由地;…;目的地」の順に並べる。
  const points = [
    `${origin.longitude},${origin.latitude}`,
    ...waypoints.map((point) => `${point.longitude},${point.latitude}`),
    `${destination.longitude},${destination.latitude}`,
  ];
  const coordinates = points.join(';');
  const url =
    `${base}/${coordinates}` +
    '?overview=full&geometries=geojson&steps=true&alternatives=true';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  // 外側からの中断要求も内部のコントローラーに反映する。
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener('abort', onExternalAbort);
    }
  }

  let json: any;
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': REQUEST_USER_AGENT, 'Accept-Language': 'ja' },
    });
    if (!response.ok) {
      throw new Error(`OSRM API error: ${response.status}`);
    }
    json = await response.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }

  if (json?.code !== 'Ok' || !Array.isArray(json?.routes) || json.routes.length === 0) {
    throw new Error(
      json?.code === 'NoRoute'
        ? '経路が見つかりませんでした。別の場所をお試しください。'
        : '経路を取得できませんでした。',
    );
  }

  const routes = json.routes.map((route: any) => normalizeRoute(route, travelMode));
  const [primary, ...alternatives] = routes;

  return { primary, alternatives };
}

/**
 * ルート頂点ごとの標高 (`RouteOption.elevations`) が揃っているか。
 */
function hasCompleteElevations(route: RouteOption): boolean {
  const elevations = route.elevations;
  return (
    Array.isArray(elevations) &&
    elevations.length === route.geometry.coordinates.length &&
    elevations.length >= 2 &&
    elevations.every((value) => Number.isFinite(value))
  );
}

/**
 * 標高が欠けているルートに、標高 API で取得した標高を補間して埋める。
 *
 * ルートを等間隔 (約 80m, 最大 100 点) にサンプリングして
 * Open-Meteo Elevation API で標高を取り、頂点ごとに線形補間する。
 * 失敗してもルーティング自体は成功扱い (標高なしで続行)。
 */
async function attachRouteElevations(
  route: RouteOption,
  signal?: AbortSignal,
): Promise<void> {
  if (hasCompleteElevations(route)) return;

  const coords = route.geometry.coordinates;
  if (coords.length < 2) return;

  // 頂点間の累積距離 (m)。
  const cumulative = cumulativeDistances(coords);
  const total = cumulative[cumulative.length - 1];
  if (!(total > 0)) return;

  // 等間隔サンプル点 (最大 100 点)。
  const count = Math.min(
    MAX_ELEVATION_POINTS_PER_REQUEST,
    Math.max(2, Math.ceil(total / ELEVATION_SAMPLE_SPACING_M)),
  );
  const samplePoints: Coordinate[] = [];
  const sampleDistances: number[] = [];
  for (let k = 0; k < count; k += 1) {
    const along = (total * k) / (count - 1);
    sampleDistances.push(along);
    const projected = positionAtDistanceAlong(coords, cumulative, along);
    if (!projected) return;
    samplePoints.push(projected.coordinate);
  }

  const elevations = await fetchElevations(samplePoints, signal);
  if (!elevations || elevations.length !== samplePoints.length) return;
  if (signal?.aborted) return;

  // 頂点ごとにサンプル間を線形補間。
  route.elevations = cumulative.map((distance) =>
    interpolateElevation(sampleDistances, elevations, distance),
  );
}

/** 等間隔サンプルの標高列を指定距離で線形補間する。 */
function interpolateElevation(
  sampleDistances: number[],
  elevations: number[],
  distance: number,
): number {
  if (distance <= sampleDistances[0]) return elevations[0];
  const last = sampleDistances.length - 1;
  if (distance >= sampleDistances[last]) return elevations[last];

  for (let i = 1; i < sampleDistances.length; i += 1) {
    if (distance <= sampleDistances[i]) {
      const start = sampleDistances[i - 1];
      const end = sampleDistances[i];
      const ratio = end > start ? (distance - start) / (end - start) : 0;
      return elevations[i - 1] + (elevations[i] - elevations[i - 1]) * ratio;
    }
  }
  return elevations[last];
}

/**
 * ルート計画に標高を補う (自転車のみ。車・徒歩では使わない)。
 *
 * 失敗は無視する (標高なしのままグラフを非表示にする)。
 */
async function attachPlanElevations(
  plan: RoutePlan,
  travelMode: TravelMode,
  signal?: AbortSignal,
): Promise<void> {
  if (travelMode !== 'cycling') return;
  const routes = [plan.primary, ...plan.alternatives];
  // 候補ごとに並列で補う (逐次だと代替ルートの数だけ待たされる)。
  await Promise.all(
    routes.map(async (route) => {
      try {
        await attachRouteElevations(route, signal);
      } catch {
        // 標高が取れなくてもルートは生かす。
      }
    }),
  );
}

/**
 * 移動手段ごとの直線フォールバックの想定速度 (m/s)。
 *
 * Valhalla / ORS / OSRM のすべてが使えないときに、直線補正ルートの
 * 所要時間を概算するのに使う。街乗りの実態に合わせた控えめな値。
 */
const STRAIGHT_FALLBACK_SPEED_MPS: Record<TravelMode, number> = {
  cycling: (CYCLING_SPEED_KMH * 1000) / 3600,
  walking: 1.25,
  driving: 7.0,
};

/**
 * **直線補正フォールバック** のルートを組み立てる (v2.1.3)。
 *
 * Valhalla / ORS / OSRM のすべてが失敗・タイムアウトしたときでも、
 * 「出発地 → 経由地 → 目的地」を結ぶ直線を RouteOption 形式で返し、
 * ルート線と所要時間を **必ず** 1〜2 秒以内に描画させる。
 * 通れない場所 (海・建物) を貫くことがある代わりに、
 * 「ルートを計算しています...」で止まり続けるよりは良い。
 * ネットワークが回復したら通常どおりリルートで差し替わる。
 */
function buildStraightLineFallback(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  waypoints: Coordinate[],
): RoutePlan {
  // [lng, lat] の座標列を作る (出発地 → 経由地 → 目的地)。
  const stops: Coordinate[] = [origin, ...waypoints, destination];
  const coordinates: [number, number][] = [];
  for (const stop of stops) {
    const pair: [number, number] = [stop.longitude, stop.latitude];
    const previous = coordinates[coordinates.length - 1];
    // 同一座標の連続は除く (長さ 0 の線分を作らない)。
    if (previous != null && Math.abs(previous[0] - pair[0]) < 1e-9 && Math.abs(previous[1] - pair[1]) < 1e-9) {
      continue;
    }
    coordinates.push(pair);
  }

  const cumulative = cumulativeDistances(coordinates);
  const totalDistance = cumulative[cumulative.length - 1] ?? 0;
  const speed = STRAIGHT_FALLBACK_SPEED_MPS[travelMode];
  const totalDuration = totalDistance / speed;

  const route: RouteOption = {
    distance: totalDistance,
    duration: totalDuration,
    geometry: { type: 'LineString', coordinates },
    // 直線なので案内ステップは「出発」と「到着」の 2 つだけ。
    steps: [
      {
        instruction: 'スタート地点を出発します',
        maneuverType: 'depart',
        distance: totalDistance,
        duration: totalDuration,
        location: origin,
        startDistance: 0,
        endDistance: totalDistance,
      },
      {
        instruction: '目的地に到着します',
        maneuverType: 'arrive',
        distance: 0,
        duration: 0,
        location: destination,
        startDistance: totalDistance,
        endDistance: totalDistance,
      },
    ],
    elevations: null,
    summary: '',
  };

  return { primary: route, alternatives: [] };
}

/**
 * 経路を取得する。
 *
 * **第一候補は OpenRouteService (ORS)**。
 * API キーが無い・無料枠の上限 (429) に達した・認証に失敗した・
 * 経路が見つからない・通信に失敗したときは、
 * 自動的に既存の OSRM へフォールバックする。
 *
 * ORS へ要求した通信が中断された場合はフォールバックしない。
 * (画面を戻しただけなので、遅れてルート線が表示されるのを防ぐため)
 *
 * OSRM も失敗したときは **直線補正フォールバック** を返す (v2.1.3)。
 * これで「ルートを計算しています...」で止まり続けることがなくなる。
 *
 * 自転車のルートには標高を補う: ORS は `elevation: true` で
 * 頂点ごとの標高を返し、OSRM フォールバック時は標高 API で補間する。
 * (直線補正フォールバックのときは描画を最優先し標高は取らない)
 */
export async function fetchRoute(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  signal?: AbortSignal,
  waypoints: Coordinate[] = [],
  routePolicy: RoutePolicy = 'roads',
  /**
   * 出発点の移動方位 (degrees, 0 = 北)。
   *
   * リルート時に「補正なしの生の現在地 GPS 座標 + 現在の移動方位」を
   * 出発点として渡すために使う (同じ道へ戻す案内を防ぐ)。
   * 自転車 (Valhalla) の出発地点 `heading` として API へ伝わる。
   */
  originHeading?: number,
): Promise<RoutePlan> {
  let plan: RoutePlan | null = null;

  if (travelMode === 'cycling') {
    // 自転車は Valhalla をメインエンジンにする。
    // 公開 Valhalla インスタンスは現状 1 本しか候補を返さないため、
    // ORS と並列に問い合わせて代替候補を補完し、最大 3 本の候補を揃える。
    const [valhallaPlan, orsPlan] = await Promise.all([
      fetchValhallaRoute(
        origin,
        destination,
        travelMode,
        signal,
        waypoints,
        routePolicy,
        originHeading,
      ).catch(
        (error: unknown) => {
          // 中断はそのまま伝える (OSRM へ切り替えない)。
          if (isAbortError(error)) throw error;
          return null;
        },
      ),
      fetchOrsRoute(origin, destination, travelMode, signal, waypoints, routePolicy).catch(
        (error: unknown) => {
          if (isAbortError(error)) throw error;
          return null;
        },
      ),
    ]);

    const primaryPlan = valhallaPlan ?? orsPlan;
    if (primaryPlan) {
      const extraAlternatives: RouteOption[] = [];
      // Valhalla が成功したとき、足りない候補を ORS の候補で補完する
      // (ORS がメインのときは補完不要)。
      // 補完候補も既存候補と「実質同じ道順」なら加えない
      // (地図上の吹き出しが重なって密集するのを防ぐ)。
      if (valhallaPlan != null && orsPlan != null) {
        const orsCandidates = [orsPlan.primary, ...orsPlan.alternatives];
        const seen = [primaryPlan.primary, ...primaryPlan.alternatives, ...extraAlternatives];
        for (const candidate of orsCandidates) {
          if (extraAlternatives.length >= MAX_ROUTE_CANDIDATES - 1) break;
          if (isDuplicateCandidate(candidate, seen)) continue;
          extraAlternatives.push(candidate);
          seen.push(candidate);
        }
      }
      plan = {
        primary: primaryPlan.primary,
        alternatives: [...primaryPlan.alternatives, ...extraAlternatives].slice(
          0,
          MAX_ROUTE_CANDIDATES - 1,
        ),
      };
    }
  } else {
    try {
      plan = await fetchOrsRoute(
        origin,
        destination,
        travelMode,
        signal,
        waypoints,
        routePolicy,
      );
    } catch (error) {
      // 中断はそのまま伝える (OSRM へ切り替えない)。
      if (isAbortError(error)) throw error;
    }
  }

  // Valhalla / ORS の両方が使えないときは OSRM で最後まで試す。
  // それも失敗したら直線補正フォールバックで必ずルートを返す (v2.1.3)。
  let straightFallback = false;
  if (!plan) {
    try {
      plan = await fetchOsrmRoute(origin, destination, travelMode, signal, waypoints);
    } catch (error) {
      // 中断はそのまま伝える (直線フォールバックへ切り替えない)。
      if (isAbortError(error)) throw error;
      plan = buildStraightLineFallback(origin, destination, travelMode, waypoints);
      straightFallback = true;
    }
  }

  if (!straightFallback) {
    try {
      await attachPlanElevations(plan, travelMode, signal);
    } catch {
      // 標高取得の失敗はルート取得の失敗にしない。
    }
  }

  return plan;
}
