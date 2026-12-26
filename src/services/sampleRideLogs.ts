import type { RideLog, RideTrackPoint } from '../types';
import { haversine } from '../utils/geo';
import { loadRideIndex, saveRide, saveRideIndex } from './rideStorage';

/**
 * 開発・テスト用のダミー走行ログ生成。
 *
 * 実走さながらの速度変化 (信号減速 5km/h / 平坦巡航 16km/h /
 * 下り坂スプリント 27km/h) と標高変化を含んだ
 * **時間的に連続した 2 本のサンプル走行**を作り、ライド履歴へ保存する。
 *
 * 目的:
 * - 履歴詳細の速度カラーマップ (4 帯の塗り分け) と MAX 速度ピンの確認
 * - 速度グラフ・統計グリッドの確認
 * - 2 本を選んで「選択した記録を 1 つに連結」の動作確認
 * - GPX 書き出し / もう一度このコースを走る の動作確認
 *
 * 生成データは高知駅周辺を想定した座標 (レンダリング用のダミー)。
 */

/** 1 区間 (2 ウェイポイント間) の設定。 */
interface Leg {
  /** 終点の緯度経度。 */
  lat: number;
  lon: number;
  /** この区間の走行速度 (km/h)。0 なら信号待ち・出発前の停止。 */
  speedKmh: number;
  /** 終点の標高 (m)。 */
  elevation: number;
  /**
   * 終点での路面荒れスコア (0.0 = 滑らか 〜 1.0 = ガタガタ)。
   *
   * センサー融合の「路面コンディション」表示を Web でも
   * 確認できるよう、実走を想定したダミー値を区間ごとに割り当てる。
   */
  roughness?: number;
}

/** 区間を何 m ごとに点へ分割するか。 */
const POINT_SPACING_METERS = 15;

/** 最初の走行の開始時刻 (現在時刻からさかのぼる分)。 */
const FIRST_RIDE_STARTS_MIN_AGO = 45;

/** 2 本の走行の間の休憩 (分)。連結テスト用の「途切れた記録」。 */
const BREAK_BETWEEN_MIN = 3;

/** 前半: 高知駅 → 鏡川河川敷 (約 1.8km)。信号 2 回。 */
const RIDE_1_LEGS: Leg[] = [
  { lat: 33.5597, lon: 133.5311, speedKmh: 0, elevation: 2.4, roughness: 0.08 }, // 高知駅 (出発直後の停止)
  { lat: 33.5605, lon: 133.5348, speedKmh: 10, elevation: 3.1, roughness: 0.12 },
  { lat: 33.5602, lon: 133.5381, speedKmh: 16, elevation: 3.6, roughness: 0.15 },
  { lat: 33.5613, lon: 133.5404, speedKmh: 17, elevation: 4.2, roughness: 0.14 }, // 平坦巡航
  { lat: 33.5616, lon: 133.5428, speedKmh: 9, elevation: 3.8, roughness: 0.42 }, // 河川敷脇の未舗装へ
  { lat: 33.5612, lon: 133.5441, speedKmh: 5, elevation: 3.5, roughness: 0.72 }, // 信号で減速 (ガタガタ悪路)
  { lat: 33.5604, lon: 133.5446, speedKmh: 4, elevation: 3.2, roughness: 0.78 }, // 信号待ち (低速・悪路)
  { lat: 33.5590, lon: 133.5448, speedKmh: 10, elevation: 2.9, roughness: 0.55 },
  { lat: 33.5574, lon: 133.5447, speedKmh: 16, elevation: 2.6, roughness: 0.3 },
  { lat: 33.5560, lon: 133.5435, speedKmh: 17, elevation: 2.2, roughness: 0.18 }, // 鏡川河川敷
];

/** 後半: 鏡川河川敷 → 桂浜方面 (約 2.7km)。下りスプリントと坂あり。 */
const RIDE_2_LEGS: Leg[] = [
  { lat: 33.5560, lon: 133.5435, speedKmh: 0, elevation: 2.2, roughness: 0.15 }, // 再スタート (停止)
  // 川沿いを少し北へ戻って折り返す (前半の終盤と重なり、ヒートマップで濃くなる)。
  { lat: 33.5574, lon: 133.5447, speedKmh: 12, elevation: 2.6, roughness: 0.2 },
  { lat: 33.5560, lon: 133.5435, speedKmh: 16, elevation: 2.2, roughness: 0.16 },
  { lat: 33.5515, lon: 133.5448, speedKmh: 11, elevation: 3.6, roughness: 0.35 },
  { lat: 33.5475, lon: 133.5461, speedKmh: 16, elevation: 5.2, roughness: 0.12 }, // 巡航
  { lat: 33.5445, lon: 133.5471, speedKmh: 21, elevation: 7.8, roughness: 0.14 },
  { lat: 33.5422, lon: 133.5479, speedKmh: 24, elevation: 10.4, roughness: 0.18 }, // 高速域
  { lat: 33.5404, lon: 133.5485, speedKmh: 27, elevation: 4.8, roughness: 0.24 }, // 下り坂スプリント
  { lat: 33.5390, lon: 133.5490, speedKmh: 25, elevation: 2.6, roughness: 0.6 }, // 砂利道へ
  { lat: 33.5378, lon: 133.5494, speedKmh: 18, elevation: 2.3, roughness: 0.75 }, // ガタガタ悪路
  { lat: 33.5370, lon: 133.5497, speedKmh: 5, elevation: 2.1, roughness: 0.7 }, // 信号
  { lat: 33.5364, lon: 133.5499, speedKmh: 4, elevation: 1.9, roughness: 0.66 },
  { lat: 33.5358, lon: 133.5501, speedKmh: 12, elevation: 6.4, roughness: 0.4 }, // 徐々に上り
  { lat: 33.5352, lon: 133.5503, speedKmh: 16, elevation: 12.6, roughness: 0.22 }, // 桂浜方面の高台
];

/** 速度 (km/h) を m/s へ。 */
function kmhToMs(kmh: number): number {
  return kmh / 3.6;
}

/**
 * 区間列からトラック点列を組み立てる。
 *
 * - 各区間を約 15m ごとの点へ分割 (1 点でも必ず 2 点は作る)
 * - 速度は区間の値をそのまま使い、標高は区間の始点 → 終点を線形補間
 * - 時刻は「距離 ÷ 速度」で積算 (停止区間は実時間が進む)
 */
function buildTrack(startedAt: number, legs: Leg[]): { track: RideTrackPoint[]; endedAt: number } {
  const track: RideTrackPoint[] = [];
  let timestamp = startedAt;

  for (let i = 1; i < legs.length; i += 1) {
    const from = legs[i - 1];
    const to = legs[i];
    const legMeters = haversine(
      { latitude: from.lat, longitude: from.lon },
      { latitude: to.lat, longitude: to.lon },
    );
    const steps = Math.max(1, Math.round(legMeters / POINT_SPACING_METERS));

    for (let step = 1; step <= steps; step += 1) {
      const ratio = step / steps;
      const speedKmh = to.speedKmh;
      // 停止区間 (speed 0) は 2 秒ずつ時刻を進める。走行区間は距離ベース。
      const dtSec = speedKmh > 0 ? legMeters / steps / kmhToMs(Math.max(speedKmh, 1)) : 2;
      timestamp += Math.round(dtSec * 1000);

      track.push({
        latitude: Number((from.lat + (to.lat - from.lat) * ratio).toFixed(5)),
        longitude: Number((from.lon + (to.lon - from.lon) * ratio).toFixed(5)),
        timestamp,
        speed: Number(kmhToMs(speedKmh).toFixed(2)),
        elevation: Number((from.elevation + (to.elevation - from.elevation) * ratio).toFixed(1)),
        accuracy: 5,
        // 区間の荒れスコアを始点 → 終点で線形補間し、
        // 少しのばらつき (センサーっぽい揺らぎ) を加える。
        roughness: Math.max(
          0,
          Math.min(
            1,
            Number(
              (
                (from.roughness ?? 0.1) +
                ((to.roughness ?? 0.1) - (from.roughness ?? 0.1)) * ratio +
                Math.sin(step * 2.3 + i) * 0.03
              ).toFixed(2),
            ),
          ),
        ),
      });
    }
  }

  return { track, endedAt: timestamp };
}

/** rideRecorder と同じ要領で統計を計算する (閾値は記録側と共通の値)。 */
function buildRide(routeName: string, startedAt: number, legs: Leg[]): RideLog {
  const { track, endedAt } = buildTrack(startedAt, legs);

  let distanceMeters = 0;
  let movingMs = 0;
  let maxSpeedKmh = 0;
  let elevationGainMeters = 0;
  let lastElevation: number | null = null;

  for (let i = 1; i < track.length; i += 1) {
    const prev = track[i - 1];
    const point = track[i];
    const elapsedMs = point.timestamp - prev.timestamp;
    const segmentMeters = haversine(prev, point);
    if (elapsedMs > 0) distanceMeters += segmentMeters;

    const speedKmh = (point.speed ?? 0) * 3.6;
    if (speedKmh >= 3) movingMs += elapsedMs;
    maxSpeedKmh = Math.max(maxSpeedKmh, speedKmh);

    const elevation = point.elevation;
    if (elevation != null) {
      if (lastElevation == null) {
        lastElevation = elevation;
      } else if (elevation > lastElevation + 2) {
        elevationGainMeters += elevation - lastElevation;
        lastElevation = elevation;
      } else if (elevation < lastElevation - 2) {
        lastElevation = elevation;
      }
    }
  }

  const durationMs = Math.max(0, endedAt - startedAt);
  const averageSpeedKmh =
    movingMs > 0 ? (distanceMeters / (movingMs / 1000)) * 3.6 : 0;

  return {
    id: `ride-${startedAt}`,
    startedAt,
    endedAt,
    distanceMeters,
    durationMs,
    movingMs,
    averageSpeedKmh,
    maxSpeedKmh,
    elevationGainMeters,
    routeName,
    track,
  };
}

/**
 * テスト用のサンプル走行 2 本を組み立てる。
 *
 * - 「前半：高知駅 → 鏡川河川敷 (約 1.8km)」
 * - 「後半：鏡川河川敷 → 桂浜方面 (約 2.7km)」
 *
 * 2 本は 3 分の休憩を挟んで時間的に連続しており、
 * 「選択して連結」で 1 本にマージできる状態になっている。
 */
export function generateSampleRideLogs(): RideLog[] {
  const firstStart = Date.now() - FIRST_RIDE_STARTS_MIN_AGO * 60_000;

  const first = buildRide('前半：高知駅 → 鏡川河川敷 (約1.8km)', firstStart, RIDE_1_LEGS);
  const secondStart = first.endedAt + BREAK_BETWEEN_MIN * 60_000;
  const second = buildRide('後半：鏡川河川敷 → 桂浜方面 (約2.7km)', secondStart, RIDE_2_LEGS);

  return [first, second];
}

/**
 * サンプル走行 2 本をライド履歴へ保存する。
 *
 * インデックスは新しい順へ並べ替えて保存する。
 * 戻り値は保存した件数 (2)。
 */
export async function saveSampleRideLogs(): Promise<number> {
  const rides = generateSampleRideLogs();

  for (const ride of rides) {
    await saveRide(ride);
  }

  const index = await loadRideIndex();
  const summaries = rides.map(({ track: _track, ...summary }) => summary);
  await saveRideIndex(
    [...summaries, ...index.filter((item) => !rides.some((ride) => ride.id === item.id))].sort(
      (a, b) => b.startedAt - a.startedAt,
    ),
  );

  return rides.length;
}
