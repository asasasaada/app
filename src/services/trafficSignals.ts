import { cumulativeDistances, haversine, validMapCoordinates } from '../utils/geo';
import { noteRouteSignalCount } from '../utils/personalEta';

/**
 * ルート沿いの信号機 (OpenStreetMap) を取得し、ルート上の
 * 距離位置へマッピングするサービス。
 *
 * - Overpass API (`node["highway"="traffic_signals"]`) を使用。
 *   API キー不要・無料。
 * - ルート周辺半径 25m 以内の信号機ノードを取得し、ルートの
 *   ポリラインへ投影して「ルート始点からの距離 (m)」の昇順リストにする。
 * - 同じルート (幾何のハッシュが同じ) は 60 分キャッシュし、
 *   再検索・再選択でも通信を抑える。
 * - 失敗時はエラーを出さず空配列を返す (UI は静かに非表示)。
 */

/** ルート検索半径 (m)。ルートからこれ以上離れた信号は対象外。 */
export const SIGNAL_SEARCH_RADIUS_M = 25;

/** ナビ中の予告距離 (m)。この距離以内に入ったらピルを出す。 */
export const SIGNAL_AHEAD_DISTANCE_M = 350;

/** Overpass キャッシュの有効時間 (ms)。 */
const CACHE_TTL_MS = 60 * 60 * 1000;

/** Overpass API エンドポイント (ミラーのうち応答が安定なもの)。 */
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

/** キャッシュエントリ。 */
interface SignalCacheEntry {
  /** ルート始点からの距離 (m・昇順)。 */
  distances: number[];
  /** 取得時刻 (epoch ms)。 */
  fetchedAt: number;
}

/** モジュール単位のキャッシュ (幾何ハッシュ → 信号距離リスト)。 */
const cache = new Map<string, SignalCacheEntry>();

/** 進行中の取得 (同じルートでの重複リクエスト防止)。 */
const inflight = new Map<string, Promise<number[]>>();

/**
 * ルート幾何のハッシュ。始点・終点・座標数・総距離から作る
 * (座標列そのものをキーにすると文字列が巨大になるため)。
 */
function routeKey(coordinates: [number, number][]): string {
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  // `.at(-1)` は使わない (check:navigation が ES2020 ターゲットで
  // コンパイルするため ES2022 メソッドだとエラーになる)。
  const cumulative = cumulativeDistances(coordinates);
  const total = cumulative[cumulative.length - 1] ?? 0;
  return `${coordinates.length}-${first?.[0].toFixed(5)},${first?.[1].toFixed(5)}-${last?.[0].toFixed(5)},${last?.[1].toFixed(5)}-${Math.round(total)}`;
}

/**
 * 信号機をルート上の距離へ投影する。
 *
 * 各信号ノードを最も近いルート区間へ落とし込み、その区間の
 * 始点からの累積距離 + 区間内オフセットで距離を出す。
 */
function projectSignalsOntoRoute(
  coordinates: [number, number][],
  signals: { lat: number; lon: number }[],
): number[] {
  const cumulative = cumulativeDistances(coordinates);
  const distances: number[] = [];

  for (const signal of signals) {
    let best = Infinity;
    let bestDistanceAlong = 0;

    for (let i = 1; i < coordinates.length; i += 1) {
      const [ax, ay] = coordinates[i - 1];
      const [bx, by] = coordinates[i];
      // 区間の長さが極端に長いときは距離計算のコストを抑えるため
      // 区間中点までの距離で足切りする。
      const segStartMeters = cumulative[i - 1];
      const segLength = cumulative[i] - segStartMeters;

      // 線分への射影 (小さいスケールで平面近似 — 数十 m の誤差は許容)。
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const signalA = haversine(
        { latitude: ay, longitude: ax },
        { latitude: signal.lat, longitude: signal.lon },
      );
      if (signalA > best) continue;
      const t =
        lenSq > 0
          ? Math.max(
              0,
              Math.min(
                1,
                (((signal.lon - ax) * dx + (signal.lat - ay) * dy) / lenSq) as number,
              ),
            )
          : 0;
      const projLat = ay + t * dy;
      const projLon = ax + t * dx;
      const d = haversine(
        { latitude: signal.lat, longitude: signal.lon },
        { latitude: projLat, longitude: projLon },
      );
      if (d < best) {
        best = d;
        bestDistanceAlong = segStartMeters + t * segLength;
      }
    }

    if (best <= SIGNAL_SEARCH_RADIUS_M) {
      distances.push(Math.max(0, bestDistanceAlong));
    }
  }

  return [...new Set(distances.map((d) => Math.round(d)))].sort((a, b) => a - b);
}

/**
 * Overpass API でルート周辺の信号機ノードを取得する (POST で長 URL を回避)。
 *
 * ルート座標を 100m 間隔へ間引いて `around` フィルタに渡す
 * (全点を渡すとクエリが巨大になり Overpass が拒否する)。
 */
async function fetchSignalsNearRoute(
  coordinates: [number, number][],
): Promise<{ lat: number; lon: number }[]> {
  // 100m 間隔へ間引く (信号の取りこぼしは射影半径 25m が吸収する)。
  const cumulative = cumulativeDistances(coordinates);
  const sampled: string[] = [];
  let nextMilestone = 0;
  for (let i = 0; i < coordinates.length; i += 1) {
    if (cumulative[i] >= nextMilestone || i === coordinates.length - 1) {
      sampled.push(`${coordinates[i][1].toFixed(5)} ${coordinates[i][0].toFixed(5)}`);
      nextMilestone = cumulative[i] + 100;
    }
  }

  const query =
    `[out:json][timeout:15];` +
    `node["highway"="traffic_signals"](around:${SIGNAL_SEARCH_RADIUS_M},${sampled.join(',')});` +
    `out body;`;

  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(query)}`,
  });
  if (!res.ok) return [];

  const json = (await res.json()) as {
    elements?: { type?: string; lat?: number; lon?: number }[];
  };
  const out: { lat: number; lon: number }[] = [];
  for (const element of json.elements ?? []) {
    if (element.type !== 'node') continue;
    if (typeof element.lat !== 'number' || typeof element.lon !== 'number') continue;
    out.push({ lat: element.lat, lon: element.lon });
  }
  return out;
}

/**
 * ルート沿いの信号機位置 (ルート始点からの距離・昇順) を取得する。
 *
 * キャッシュにあれば即返す。無ければ取得してから返す
 * (失敗時は空配列。呼び出し側は「信号情報なし」として扱う)。
 *
 * @param coordinates ルートの座標列 ([lng, lat] タプル・サーバールートと同じ形式)。
 */
export async function fetchRouteSignalDistances(
  coordinates: [number, number][],
): Promise<number[]> {
  const valid = validMapCoordinates(coordinates);
  if (valid.length < 2) return [];

  const key = routeKey(valid);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.distances;
  }

  const running = inflight.get(key);
  if (running) return running;

  const task = (async () => {
    try {
      const signals = await fetchSignalsNearRoute(valid);
      const distances = projectSignalsOntoRoute(valid, signals);
      cache.set(key, { distances, fetchedAt: Date.now() });
      // パーソナル ETA エンジンの純粋部へ実測件数を書き込む
      // (所要時間の同期計算から信号機の実データを使えるようにする)。
      noteRouteSignalCount(valid, distances.length);
      return distances;
    } catch {
      // オフライン・タイムアウトは静かに諦める (空 = 信号情報なし)。
      return [];
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, task);
  return task;
}



/**
 * 学習済み信号待ちスポットを信号距離リストへ統合する。
 *
 * 同じ場所 (25m 以内) の信号機ノードと学習スポットは 1 つにまとめ、
 * 学習情報 (平均待ち秒) を優先して表示する。
 *
 * @returns 昇順のスポット列。`learned` は学習済みスポット由来かどうか。
 */
export interface SignalSpotAhead {
  /** ルート始点からの距離 (m)。 */
  distanceAlong: number;
  /** 学習済みスポットの平均待ち時間 (秒)。未学習のときは null。 */
  averageWaitSeconds: number | null;
  /** 学習済みスポット由来か (頻出停止地点)。 */
  learned: boolean;
}

/**
 * 信号機 + 学習済み停止スポットを 1 つのリストへ統合する。
 *
 * 同一箇所 (25m 以内) のペアは学習側の情報を優先し、
 * 信号機だけの箇所は `learned: false` で残す。
 */
export function mergeSignalSpots(
  signalDistances: number[],
  learnedSpots: { distanceAlong: number; averageWaitSeconds: number | null }[],
): SignalSpotAhead[] {
  const merged: SignalSpotAhead[] = [];
  const usedLearned = new Set<number>();

  for (const signal of signalDistances) {
    const near = learnedSpots.findIndex(
      (spot) => Math.abs(spot.distanceAlong - signal) <= 25,
    );
    if (near >= 0) {
      usedLearned.add(near);
      merged.push({
        distanceAlong: signal,
        averageWaitSeconds: learnedSpots[near].averageWaitSeconds,
        learned: true,
      });
    } else {
      merged.push({ distanceAlong: signal, averageWaitSeconds: null, learned: false });
    }
  }

  // 信号機ノードが無い学習済み停止スポット (学習由来の信号待ち)。
  learnedSpots.forEach((spot, index) => {
    if (usedLearned.has(index)) return;
    merged.push({
      distanceAlong: spot.distanceAlong,
      averageWaitSeconds: spot.averageWaitSeconds,
      learned: true,
    });
  });

  return merged.sort((a, b) => a.distanceAlong - b.distanceAlong);
}

/**
 * 進行中の距離から「次の信号 / 学習済み停止スポット」を返す。
 *
 * @param spots 昇順ソート済みのスポット列。
 * @param distanceAlong ルート始点からの現在距離 (m)。
 * @returns 前方 {@link SIGNAL_AHEAD_DISTANCE_M} m 以内の最初のスポット。無ければ null。
 */
export function nextSignalAhead(
  spots: SignalSpotAhead[],
  distanceAlong: number,
): SignalSpotAhead | null {
  for (const spot of spots) {
    const ahead = spot.distanceAlong - distanceAlong;
    if (ahead > 8 && ahead <= SIGNAL_AHEAD_DISTANCE_M) return spot;
  }
  return null;
}
