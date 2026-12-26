import AsyncStorage from '@react-native-async-storage/async-storage';
import { haversine } from '../utils/geo';

/**
 * 「信号待ちスポット」の自動学習サービス。
 *
 * 走行中・ナビ中に **速度 1.5km/h 未満で 12〜120 秒間停止した地点** を
 * 検出して AsyncStorage に蓄積する。交差点で停まった回数と平均待ち
 * 時間を覚えておき、ナビ中の「🚦 平均 32s」ピルに使う。
 *
 * - 検出自体はステートレスなモジュール状態で行う (どの入口から
 *   測位が来ても同じ判定になる。バックグラウンドタスクとナビ進捗の
 *   両方から呼ばれても二重記録にならない)。
 * - 同じ場所 (25m 以内) の停止は 1 スポットへ統合し、回数と平均を更新。
 * - 保存は AsyncStorage (`personalnav.signalSpots.v1`)。
 */

/** 停止とみなす速度 (km/h 未満)。 */
const STOP_SPEED_KMH = 1.5;
/** 停止とみなす最短時間 (ms)。信号待ち・一時停止クラス。 */
const STOP_MIN_MS = 12_000;
/** 停止とみなす最長時間 (ms)。これより長い休憩は信号待ちではない。 */
const STOP_MAX_MS = 120_000;
/** 同一スポットとみなす距離 (m)。 */
const SPOT_MERGE_RADIUS_M = 25;
/** 停止中にこれ以上離れたら「止まったまま」とはみなさない (m)。 */
const STOP_DRIFT_LIMIT_M = 30;
/** 学習スポットの上限 (古いものから削る)。 */
const MAX_SPOTS = 400;

const STORAGE_KEY = 'personalnav.signalSpots.v1';

/** 学習済みの信号待ちスポット。 */
export interface LearnedSignalSpot {
  /** 中心座標。 */
  latitude: number;
  longitude: number;
  /** 平均待ち時間 (秒)。 */
  averageWaitSeconds: number;
  /** ここで止まった回数。多いほど「よく止まる信号」。 */
  count: number;
  /** 最後に止まった時刻 (epoch ms)。古いスポットの削除に使う。 */
  lastAt: number;
}

/** 開いている停止の観測状態 (モジュール単位・1 か所だけ)。 */
interface OpenStop {
  latitude: number;
  longitude: number;
  startedAt: number;
}

/** 現在観測中の停止 (無ければ null)。 */
let openStop: OpenStop | null = null;

/**
 * 測位から速度 (km/h) を求める。
 *
 * GPS 速度が無いときは 0 (止まっている) として扱う — 停止検出は
 * 「動いていないことを示す証拠が無い」より「止まっている」側に
 * 倒した方が学習漏れが少ない。
 */
function speedKmhOf(point: { speed: number | null }): number {
  if (point.speed == null || !Number.isFinite(point.speed) || point.speed < 0) return 0;
  return point.speed * 3.6;
}

/** 学習スポットを AsyncStorage から読み込む。 */
export async function loadSignalSpots(): Promise<LearnedSignalSpot[]> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as LearnedSignalSpot[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 学習スポットを AsyncStorage へ保存する (失敗は静かに無視)。 */
async function saveSignalSpots(spots: LearnedSignalSpot[]): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(spots));
  } catch {
    // 保存に失敗してもアプリは動き続ける。
  }
}

/**
 * 停止が確定した地点を学習スポットへ統合する。
 *
 * 既存スポットから 25m 以内のものがあれば回数・平均を更新し、
 * 無ければ新規登録する。上限を超えたら古いものから削る。
 */
async function recordSignalWait(
  latitude: number,
  longitude: number,
  waitSeconds: number,
): Promise<void> {
  const spots = await loadSignalSpots();
  const near = spots.find(
    (spot) =>
      haversine(
        { latitude: spot.latitude, longitude: spot.longitude },
        { latitude, longitude },
      ) <= SPOT_MERGE_RADIUS_M,
  );

  if (near) {
    // 加重平均で待ち時間を更新 (直近の待ち時間ほど影響を保つため回数を重量にする)。
    const total = near.averageWaitSeconds * near.count + waitSeconds;
    near.count += 1;
    near.averageWaitSeconds = Math.round(total / near.count);
    near.latitude = (near.latitude + latitude) / 2;
    near.longitude = (near.longitude + longitude) / 2;
    near.lastAt = Date.now();
  } else {
    spots.push({
      latitude,
      longitude,
      averageWaitSeconds: Math.round(waitSeconds),
      count: 1,
      lastAt: Date.now(),
    });
  }

  // 上限を超えたら古い停止から削る (回数が多くても古いものは捨てる)。
  spots.sort((a, b) => b.lastAt - a.lastAt);
  await saveSignalSpots(spots.slice(0, MAX_SPOTS));
}

/**
 * 開いている停止を閉じ、条件を満たせば学習する。
 *
 * 12〜120 秒の停止だけが信号待ちとして記録される
 * (12 秒未満 = 一瞬の停止、120 秒超 = 休憩や立ち話)。
 */
async function closeOpenStop(finishedAt: number): Promise<void> {
  if (!openStop) return;
  const { latitude, longitude, startedAt } = openStop;
  openStop = null;

  const durationMs = finishedAt - startedAt;
  if (durationMs < STOP_MIN_MS || durationMs > STOP_MAX_MS) return;

  await recordSignalWait(latitude, longitude, Math.round(durationMs / 1000));
}

/**
 * デモ走行 (シミュレーション) 中かどうか。
 *
 * デモの座標は疑似的なものなので学習しない。
 */
function isDemoMode(): boolean {
  try {
    // 遅延 import を避けるため直接参照 (store はプラットフォーム共通)。
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useAppStore } = require('../store/useAppStore') as typeof import('../store/useAppStore');
    return useAppStore.getState().isDemoMode;
  } catch {
    return false;
  }
}

/**
 * 1 件の測位を信号待ち検出へ通す。
 *
 * ナビ走行中・自動レコーディング中のどちらの入口から呼んでもよく、
 * 同じ GPS データなら二重に数えない (開いている停止は 1 か所だけ)。
 *
 * @param point 現在の測位 (speed は m/s・無ければ null)。
 */
export async function observeForSignalStops(point: {
  latitude: number;
  longitude: number;
  speed: number | null;
  timestamp: number;
}): Promise<void> {
  if (isDemoMode()) return;
  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return;

  const speedKmh = speedKmhOf(point);

  if (speedKmh < STOP_SPEED_KMH) {
    if (!openStop) {
      // 停止の開始。
      openStop = {
        latitude: point.latitude,
        longitude: point.longitude,
        startedAt: point.timestamp,
      };
      return;
    }
    // 停止中に大きく移動したら別の場所 — 一旦閉じて新しく開始する。
    const drift = haversine(
      { latitude: openStop.latitude, longitude: openStop.longitude },
      { latitude: point.latitude, longitude: point.longitude },
    );
    if (drift > STOP_DRIFT_LIMIT_M) {
      await closeOpenStop(point.timestamp);
      openStop = {
        latitude: point.latitude,
        longitude: point.longitude,
        startedAt: point.timestamp,
      };
    }
    return;
  }

  // 動き出した → 停止を確定して学習する。
  await closeOpenStop(point.timestamp);
}
