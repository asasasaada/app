/**
 * OpenRouteService (ORS) の経路検索クライアント。
 *
 * 経路検索の第一候補として使う。
 * API キーが無い・無料枠の上限に達した・認証に失敗した・
 * 経路が見つからない・通信に失敗したときは、
 * 呼び出し側が OSRM へフォールバックできるよう
 * **例外を投げずに** null を返す。
 *
 * 現行の API は HeiGIT の統一ホストに置かれている。
 *
 * - 旧: `https://api.openrouteservice.org/v2/directions/...`
 *   2026-04-28 に非推奨となり、2026-11-24 以降は **410 Gone**。
 * - 新: `https://api.heigit.org/openrouteservice/v2/directions/...`
 *
 * 認証は `Authorization: <APIキー>` (Bearer ではない)。
 */

import {
  CYCLING_SPEED_KMH,
  ORS_ALTERNATIVE_TARGET_COUNT,
  ORS_DIRECTIONS_BASE_URL,
  ORS_PROFILE_BY_MODE,
  ORS_TIMEOUT_MS,
} from '../config';
import type { Coordinate, RouteOption, RoutePlan, RoutePolicy, RouteStep, TravelMode } from '../types';
import { bearingBetween, haversine } from '../utils/geo';
import { buildJapaneseInstruction } from '../utils/routeInstructions';
import { angleDifference } from '../utils/routeSnap';
import { fetchWithRetry, isAbortError } from './http';

/** 自転車の平均速度 (m/s)。設定画面の速度基準 (16km/h)。 */
const CYCLING_SPEED_MPS = (CYCLING_SPEED_KMH * 1000) / 3600;

/**
 * ORS の案内種別 (`InstructionType`) → 既存の maneuver 表現への対応表。
 *
 * ORS は OSRM と同じ文字列の maneuver ではなく、**数値**で種別を表す。
 * 既存のナビ画面・音声案内 (パナソニック日本語音声) は
 * OSRM 形式の maneuver 種別 (``type`` / ``modifier``) を前提にしているため、
 * ここに寄せて 변환する。
 *
 * - 0 左折 / 1 右折 / 2 鋭角左折 / 3 鋭角右折
 * - 4 緩やかな左折 / 5 緩やかな右折 / 6 直進
 * - 7 ロータリーに入る / 8 ロータリーを出る
 * - 9 U ターン / 10 目的地到着 / 11 出発
 * - 12 左へ寄って進む / 13 右へ寄って進む
 */
const ORS_MANEUVER_TYPES: Record<number, { maneuverType: string; maneuverModifier?: string }> = {
  0: { maneuverType: 'turn', maneuverModifier: 'left' },
  1: { maneuverType: 'turn', maneuverModifier: 'right' },
  2: { maneuverType: 'turn', maneuverModifier: 'sharp left' },
  3: { maneuverType: 'turn', maneuverModifier: 'sharp right' },
  4: { maneuverType: 'turn', maneuverModifier: 'slight left' },
  5: { maneuverType: 'turn', maneuverModifier: 'slight right' },
  6: { maneuverType: 'continue' },
  7: { maneuverType: 'roundabout' },
  8: { maneuverType: 'roundabout turn' },
  9: { maneuverType: 'u-turn' },
  10: { maneuverType: 'arrive' },
  11: { maneuverType: 'depart' },
  12: { maneuverType: 'fork', maneuverModifier: 'left' },
  13: { maneuverType: 'fork', maneuverModifier: 'right' },
};

/** 未知の種別だったときの既定 (直進)。 */
const DEFAULT_MANEUVER = { maneuverType: 'continue' } as const;

/**
 * 道なりとみなす進行方向の変化 (度)。
 *
 * この値未満の曲がりは「道なりのカーブ」として直進扱いにし、
 * 「左に曲がる / 右に曲がる」の案内を出さない。
 * (実機で真っ直ぐな道なのに「左に曲がる」と出たバグの修正)
 */
const GENTLE_CURVE_THRESHOLD_DEG = 30;

/** 進行方向を測るために前後へ見る距離 (m)。 */
const BEARING_SAMPLE_DISTANCE_M = 25;

/** 方位サンプリングで見る座標点数の上限。 */
const BEARING_SAMPLE_MAX_POINTS = 12;

/**
 * ルート座標配列の `index` の地点で、進行方向 (`direction = 1`) または
 * 来た方向 (`direction = -1`) の方位を測る。
 *
 * ジオメトリの点は等間隔ではないため、`BEARING_SAMPLE_DISTANCE_M` に
 * 届くまで前後へ歩いてから方位を計算する。
 */
function sampleBearing(
  coordinates: [number, number][],
  index: number,
  direction: 1 | -1,
): number | null {
  const origin = coordinates[index];
  if (!origin) return null;
  const originCoord: Coordinate = { longitude: origin[0], latitude: origin[1] };
  let accumulated = 0;
  let last: Coordinate | null = null;

  for (let offset = 1; offset <= BEARING_SAMPLE_MAX_POINTS; offset += 1) {
    const point = coordinates[index + direction * offset];
    if (!point) break;
    const coord: Coordinate = { longitude: point[0], latitude: point[1] };
    accumulated += haversine(originCoord, coord);
    last = coord;
    if (accumulated >= BEARING_SAMPLE_DISTANCE_M) {
      return bearingBetween(originCoord, coord);
    }
  }

  // 上限点数見ても十分な距離に届かない (細かく分割されたジオメトリ)
  // ときは、歩けた範囲の末端で判定する。
  return last ? bearingBetween(originCoord, last) : null;
}

/**
 * 道なりの小さなカーブを「直進」に置き換える。
 *
 * ORS は進行方向の変化が小さい節点 (カーブの途中の頂点など) でも
 * turn (0-5) / fork (12, 13) / roundabout turn (8) の案内を返すことがある。
 * maneuver 地点の前後の実際の方位差が `GENTLE_CURVE_THRESHOLD_DEG` 未満なら
 * 実質直進なので、`continue` に置き換えて案内文を作り直す。
 * (ステップは減らさないので累積距離とジオメトリの対応は崩れない)
 */
function straightenGentleTurns(
  steps: RouteStep[],
  stepGeoIndices: (number | null)[],
  coordinates: [number, number][],
): void {
  steps.forEach((step, index) => {
    if (step.maneuverType === 'depart' || step.maneuverType === 'arrive') return;
    if (step.maneuverType !== 'turn' && step.maneuverType !== 'fork' && step.maneuverType !== 'roundabout turn') {
      return;
    }
    const geoIndex = stepGeoIndices[index];
    if (geoIndex == null) return;

    const incoming = sampleBearing(coordinates, geoIndex, -1);
    const outgoing = sampleBearing(coordinates, geoIndex, 1);
    if (incoming == null || outgoing == null) return;

    if (angleDifference(incoming, outgoing) < GENTLE_CURVE_THRESHOLD_DEG) {
      step.maneuverType = 'continue';
      step.maneuverModifier = undefined;
      step.maneuverExit = undefined;
      step.instruction = buildJapaneseInstruction('continue', undefined, step.roadName);
    }
  });
}

/**
 * ORS の API キーを読み出す。
 *
 * `EXPO_PUBLIC_` で始まる変数は Metro のバケリング時にインラインされる。
 * 動的な参照 (`process.env[name]`) にすると置換されないため、
 * 必ずリテラルで書く。
 */
function orsApiKey(): string {
  try {
    const key = process.env.EXPO_PUBLIC_ORS_API_KEY;
    return typeof key === 'string' ? key.trim() : '';
  } catch {
    return '';
  }
}

/** ORS が使える状態か (API キーが設定されているか)。 */
function isOrsConfigured(): boolean {
  return orsApiKey().length > 0;
}

/** 道路名として使える文字列に整える。'-' (名前なし) は undefined にする。 */
function normalizeOrsName(value: unknown): string | undefined {
  const name = (value ?? '').toString().trim();
  if (!name || name === '-') return undefined;
  return name;
}

/** 日本語が含まれるか (ORS の指示文が日本語で返っているかの判定)。 */
function containsJapanese(text: string): boolean {
  return /[぀-ヿ㐀-鿿豈-﫿]/.test(text);
}

/**
 * ステップの位置を求める。
 *
 * ORS のステップは `way_points` に **ジオメトリ配列のインデックス** を持つ
 * (`[開始index, 終端index]`)。マヌーバの位置は開始 index に対応する座標。
 * (実測: `way_points[0]` が交差点、`distance` はその交差点の直後の区間長)
 *
 * 互換のため、`location` に直接座標がある形式も受け付ける。
 */
function resolveStepLocation(
  raw: any,
  coordinates: [number, number][],
  fallback: Coordinate,
): Coordinate {
  const wayPoints = Array.isArray(raw?.way_points) ? raw.way_points : null;
  if (wayPoints && wayPoints.length > 0) {
    const index = Number(wayPoints[0]);
    const point = Number.isFinite(index) ? coordinates[index] : undefined;
    if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) {
      return { longitude: point[0], latitude: point[1] };
    }
  }

  const location = raw?.location;
  if (Array.isArray(location) && location.length >= 2) {
    const longitude = Number(location[0]);
    const latitude = Number(location[1]);
    if (Number.isFinite(longitude) && Number.isFinite(latitude)) {
      return { longitude, latitude };
    }
  }

  return fallback;
}

/** ORS の 1 ルート (feature) を内部形式に変換する。 */
function normalizeOrsRoute(feature: any, travelMode: TravelMode): RouteOption {
  const geometry = feature?.geometry ?? { type: 'LineString', coordinates: [] };
  const coordinates: [number, number][] = (geometry.coordinates ?? []).map(
    (pair: any) => [Number(pair[0]), Number(pair[1])] as [number, number],
  );

  // `elevation: true` で返る 3 要素目を保持する。
  // 1 点でも欠けていると補間の対応が崩れるので、全点そろっているときだけ載せる。
  const rawCoordinates: any[] = geometry.coordinates ?? [];
  let elevations: number[] | undefined;
  if (rawCoordinates.length === coordinates.length && rawCoordinates.length >= 2) {
    const values = rawCoordinates.map((pair: any) => Number(pair?.[2]));
    if (values.every((value) => Number.isFinite(value))) {
      elevations = values;
    }
  }

  const origin: Coordinate = coordinates[0]
    ? { longitude: coordinates[0][0], latitude: coordinates[0][1] }
    : { longitude: 0, latitude: 0 };

  // 経由地の有無で ORS の応答が変わる。
  // segments は「出発地 → 経由地 → … → 目的地」の区間ごとに分かれる。
  const segments: any[] = Array.isArray(feature?.properties?.segments)
    ? feature.properties.segments
    : [];

  const steps: RouteStep[] = [];
  /** 各ステップの maneuver 位置 (ルート座標配列の index)。不明なら null。 */
  const stepGeoIndices: (number | null)[] = [];
  let cumulative = 0;

  segments.forEach((segment, segmentIndex) => {
    const rawSteps: any[] = Array.isArray(segment?.steps) ? segment.steps : [];

    rawSteps.forEach((raw, stepIndex) => {
      const type = Number(raw?.type);
      const maneuver = ORS_MANEUVER_TYPES[type] ?? DEFAULT_MANEUVER;

      // 中間の区間の最後のステップは「経由地への到着」なので、
      // 目的地到着の案内と混ざらないよう読み飛ばす。
      const isLastOfSegment = stepIndex === rawSteps.length - 1;
      if (isLastOfSegment && segmentIndex < segments.length - 1 && type === 10) {
        return;
      }

      const distance = Number(raw?.distance ?? 0);
      const duration = Number(raw?.duration ?? 0);
      const roadName = normalizeOrsName(raw?.name);
      const location = resolveStepLocation(raw, coordinates, origin);

      // maneuver 地点のジオメトリ index (直進判定に使う)。
      const wp0 = Number(raw?.way_points?.[0]);
      const geoIndex =
        Number.isFinite(wp0) && coordinates[wp0] != null ? wp0 : null;

      // 環状交差点の出口番号。
      // 値が無いステップでは undefined のままにする。
      const rawExit = Number(raw?.exit_number);
      const maneuverExit = Number.isFinite(rawExit) && rawExit > 0 ? rawExit : undefined;

      // ORS は `language: ja` で日本語の指示文を返す。
      // 日本語で返らなかった場合はアプリ側の指示文ビルダーに落とす。
      const orsInstruction = (raw?.instruction ?? '').toString().trim();
      const instruction = containsJapanese(orsInstruction)
        ? orsInstruction
        : buildJapaneseInstruction(maneuver.maneuverType, maneuver.maneuverModifier, roadName);

      steps.push({
        instruction,
        maneuverType: maneuver.maneuverType,
        maneuverModifier: maneuver.maneuverModifier,
        maneuverExit,
        roadName,
        distance,
        duration,
        location,
        startDistance: cumulative,
        endDistance: cumulative + distance,
      });
      stepGeoIndices.push(geoIndex);

      cumulative += distance;
    });
  });

  // 道なりの小さなカーブ (角度差 30 度未満) は直進扱いにする。
  // 真っ直ぐな道で「左に曲がる」と案内される実機バグの修正。
  straightenGentleTurns(steps, stepGeoIndices, coordinates);

  const summary = feature?.properties?.summary ?? {};
  const distance = Number(summary.distance ?? cumulative);
  let duration = Number(summary.duration ?? 0);

  // 自転車は ORS の速度モデルではなく、実際の平均速度 16km/h を基準に
  // 所要時間を測り直す。ステップ単位も同じ速度で測直すことで、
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
    elevations,
    // ORS には OSRM の `legs[0].summary` 相当がない。
    // 未設定のままとし、通り名の要約は steps から求める。
    summary: undefined,
  };
}

/**
 * 「安心 (歩道優先)」ルートで ORS へ渡す追加オプション。
 *
 * - `avoid_features`: 階段・フェリーを避ける (自転車で降りる / 押して
 *   移動する区間になりやすいため)。
 * - `profile_params.weightings.green / quiet`: 河川敷・公園・緑道などの
 *   「緑のある道」と「交通量の少ない静かな道」を強く優先する。
 *   歩道が途切れる幹線道路より、裏道や川沿いの道へ迂回しやすくなる。
 * - 未舗装路 (gravel 等) の回避は ORS の `avoid_features` では指定できない
 *   (指定できるのは ferries / steps / fords など)。quiet 重み付けが
 *   舗装された静かな道を優先するので、ここでは指定しない (送ると
 *   400 になるため「対応していないなら送らない」を安全側に取る)。
 *
 * `green` / `quiet` の重み付けは ORS の自転車・徒歩プロファイルのみ対応。
 * 車 (`driving-car`) には無いので、車では「安心」タブでも
 * 標準どおりの検索になる (options を付けない)。
 */
function safeRouteOptions(travelMode: TravelMode): Record<string, unknown> | undefined {
  if (travelMode === 'driving') return undefined;

  return {
    avoid_features: ['steps', 'ferries'],
    profile_params: {
      weightings: {
        green: 0.8,
        quiet: 0.8,
      },
    },
  };
}

/** ORS へ送るリクエストのボディ。 */
function buildRequestBody(
  origin: Coordinate,
  destination: Coordinate,
  waypoints: Coordinate[],
  withAlternatives: boolean,
  routeOptions?: Record<string, unknown>,
): Record<string, unknown> {
  // ORS の座標順序は [経度, 緯度]。
  const coordinates: [number, number][] = [
    [origin.longitude, origin.latitude],
    ...waypoints.map((point) => [point.longitude, point.latitude] as [number, number]),
    [destination.longitude, destination.latitude],
  ];

  const body: Record<string, unknown> = {
    coordinates,
    language: 'ja',
    instructions: true,
    // 頂点ごとの標高 ([lng, lat, ele]) を返させる。
    // 高低差グラフと激坂警告に使う。
    elevation: true,
  };

  // 「安心 (歩道優先)」の重み付け。対応していない API / プロファイルに
  // 送ると 400 になるため、その場合は呼び出し側が外して再試行する。
  if (routeOptions) {
    body.options = routeOptions;
  }

  if (withAlternatives) {
    body.alternative_routes = {
      target_count: ORS_ALTERNATIVE_TARGET_COUNT,
      weight_factor: 1.4,
    };
  }

  return body;
}

/** ORS へ 1 回要求した結果。 */
type OrsResponse =
  | { ok: true; json: any }
  | { ok: false; status: number; body: string };

/** ORS の経路検索 API を 1 回叩く。 */
async function requestDirections(
  profile: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<OrsResponse> {
  const url = `${ORS_DIRECTIONS_BASE_URL}/${profile}/geojson`;

  const response = await fetchWithRetry(
    url,
    {
      method: 'POST',
      headers: {
        // ORS は Bearer ではなく、キーをそのまま載せる。
        Authorization: orsApiKey(),
        'Content-Type': 'application/json; charset=utf-8',
        Accept: 'application/json, application/geo+json',
      },
      body: JSON.stringify(body),
    },
    { timeoutMs: ORS_TIMEOUT_MS, externalSignal: signal },
  );

  if (!response.ok) {
    // 429 (無料枠の上限) / 401 (認証エラー) などの本文は診断用に読む。
    const text = await response.text().catch(() => '');
    return { ok: false, status: response.status, body: text };
  }

  try {
    return { ok: true, json: await response.json() };
  } catch {
    return { ok: false, status: response.status, body: '' };
  }
}

/**
 * ORS で経路を取得する。
 *
 * 失敗したとき (API キー無し・429・401・ネットワークエラー・
 * 経路が見つからない) は null を返す。
 * 呼び出し側はこの null を見て OSRM へ切り替える。
 *
 * 代替ルートは ORS の `alternative_routes` パラメータで要求する。
 * 対応していない API の場合は 400 になるので、
 * 代替なしで 1 度だけ試してから諦める。
 *
 * 「安心 (歩道優先)」の方針 (`routePolicy = 'safe'`) のときは
 * 歩道・緑道・静かな道を優先する重み付けを `options` に載せる。
 * オプション非対応の API / プロファイルで 400 が返った場合は、
 * **options を外して基本オプションで 1 度だけ再試行** する
 * (ルート検索そのものを失敗させない安全設計)。
 */
export async function fetchOrsRoute(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  signal?: AbortSignal,
  waypoints: Coordinate[] = [],
  routePolicy: RoutePolicy = 'roads',
): Promise<RoutePlan | null> {
  if (!isOrsConfigured()) return null;

  const profile = ORS_PROFILE_BY_MODE[travelMode];
  const preferredOptions =
    routePolicy === 'safe' ? safeRouteOptions(travelMode) : undefined;

  let result: OrsResponse;
  try {
    result = await requestDirections(
      profile,
      buildRequestBody(origin, destination, waypoints, true, preferredOptions),
      signal,
    );

    // 重み付けなどの options が原因で 400 のときは、
    // options を外した基本オプションで 1 度だけやり直す。
    // (古い ORS やプロファイルによっては green / quiet が無い)
    if (
      !result.ok &&
      result.status === 400 &&
      preferredOptions
    ) {
      if (__DEV__) {
        console.info('[ORS] 安心ルートの options が拒否されたため基本設定で再試行します');
      }
      result = await requestDirections(
        profile,
        buildRequestBody(origin, destination, waypoints, true, undefined),
        signal,
      );
    }
  } catch (error) {
    // 中断はそのまま呼び出し側へ伝える (フォールバックしない)。
    if (isAbortError(error)) throw error;
    // 通信エラー。フォールバックへ回すため null を返す。
    return null;
  }

  if (!result.ok) {
    // `alternative_routes` に対応しない API の場合の保険。
    // 代替要求が 400 で弾かれたときだけ、代替なしで 1 度だけ試す。
    if (result.status === 400 && result.body.includes('alternative_routes')) {
      try {
        result = await requestDirections(
          profile,
          buildRequestBody(origin, destination, waypoints, false),
          signal,
        );
      } catch (error) {
        if (isAbortError(error)) throw error;
        return null;
      }
    }

    if (!result.ok) return null;
  }

  const features = result.json?.features;
  if (!Array.isArray(features) || features.length === 0) return null;

  const routes = features.map((feature: any) => normalizeOrsRoute(feature, travelMode));
  const [primary, ...alternatives] = routes;

  if (!primary || primary.steps.length === 0) return null;

  return { primary, alternatives };
}
