import AsyncStorage from '@react-native-async-storage/async-storage';
import { gradeBandOf, GRADE_WINDOW_MIN_METERS } from '../utils/elevation';
import { haversine } from '../utils/geo';
import {
  CRUISE_MAX_KMH,
  CRUISE_MIN_KMH,
  DEFAULT_DOWNHILL_SPEED_KMH,
  DEFAULT_FLAT_SPEED_KMH,
  DEFAULT_SIGNAL_WAIT_SECONDS,
  DEFAULT_UPHILL_SPEED_KMH,
  MOVING_MIN_KMH,
  defaultPersonalEtaProfile,
  setPersonalEtaProfileCache,
  type GradeBand,
  type PersonalEtaProfile,
} from '../utils/personalEta';
import { loadRide, loadRideIndex } from './rideStorage';
import { loadSignalSpots } from './signalSpots';

/**
 * パーソナル到着予想エンジン (学習型 ETA) — 学習・永続化を担う部分。
 *
 * 純粋な所要時間計算は `utils/personalEta.ts` (ネイティブモジュールに
 * 依存しない。検証スクリプトからも実行できる) に分離してある。この
 * サービスは **過去の自転車走行ログ (GPS 軌跡) から脚力・速度特性を
 * 学習してプロファイルを AsyncStorage に永続化する** 役割だけを持つ。
 *
 * 学習の考え方:
 *
 * - 走行ログを連続区間 (セグメント) に分解し、**速度 2.0km/h 未満の
 *   信号待ち・完全停止区間を除外** した「純粋な走行区間」だけを使う
 * - 各セグメントの **勾配** (直近 30m 以上の窓の標高差 ÷ 距離) で
 *   3 つの帯に分け、帯ごとの **実測平均巡航速度** を距離・時間の
 *   重み付きで学習する (閾値は ETA 推定と共通の ±2.5% — v2.1.4)
 *   - `flatSpeedKmh`    : 平坦 (−2.5% 〜 +2.5%)
 *   - `uphillSpeedKmh`  : 上り坂 (+2.5% 以上)
 *   - `downhillSpeedKmh`: 下り坂 (−2.5% 以下)
 * - 異常値 (5km/h 未満のろのろ・40km/h 超は車移動の混入など) は
 *   除外し、データが無い帯はデフォルト基準値へフォールバックする
 * - 学習済みログが 0 件の初期状態では従来の計算モデル
 *   (ペース設定ベース) をそのまま使う (= デフォルト挙動)
 * - 信号待ち: ログ中の停止区間 (12〜120 秒) と、すでに学習済みの
 *   信号待ちスポット (`signalSpots.ts`) を合わせて平均待ち秒数を学習
 *
 * プロファイルは AsyncStorage に永続化し、起動時に既存の走行ログから
 * **自動バックフィル学習** する (初回は 1 回だけ・以降は記録完了時に更新)。
 */

/** 勾配帯ごとの学習集計 (距離と時間の累計)。 */
interface BandStat {
  /** その帯を走った累積距離 (m)。 */
  meters: number;
  /** その帯を走った累積時間 (秒)。 */
  seconds: number;
}

/** 永続化する形式 (速度は帯集計から都度再計算する)。 */
interface StoredProfile {
  version: 1;
  bandStats: Record<GradeBand, BandStat>;
  signalSampleCount: number;
  signalWaitTotalSeconds: number;
  learnedRideCount: number;
  updatedAt: number;
}

/** AsyncStorage のキー。 */
const STORAGE_KEY = 'personalnav.personalEtaProfile.v1';

/** 学習対象とする走行ログの上限 (新しい順に 30 件)。 */
const MAX_LEARN_RIDES = 30;

/** 1 セグメントの採用条件: 最小距離 (m)。これ未満は GPS ノイズ。 */
const SEGMENT_MIN_METERS = 2;

/** 1 セグメントの採用条件: 最小時間差 (ms)。 */
const SEGMENT_MIN_DT_MS = 1_000;

/** 1 セグメントの採用条件: 最大時間差 (ms)。長すぎる欠測は信頼できない。 */
const SEGMENT_MAX_DT_MS = 30_000;

/** 停止区間を信号待ちサンプルにする最短時間 (ms)。 */
const STOP_MIN_MS = 12_000;

/** 停止区間を信号待ちサンプルにする最長時間 (ms)。休憩は対象外。 */
const STOP_MAX_MS = 120_000;

/** 学習に必要な帯ごとの最低累積時間 (秒)。満たない帯はデフォルト値。 */
const BAND_MIN_SECONDS = 120;

/** 学習に必要な 1 ライドの最低距離 (m)。散歩程度的な短い記録は対象外。 */
const RIDE_MIN_METERS = 300;

/** プロファイルが学習済みとみなす最低ライド数。 */
const LEARNED_MIN_RIDES = 1;

/** 空の帯集計。 */
function emptyBandStat(): BandStat {
  return { meters: 0, seconds: 0 };
}

/** 帯集計から速度 (km/h) を出す (データ不足はデフォルト値)。 */
function bandSpeedKmh(stat: BandStat, fallbackKmh: number): number {
  if (stat.seconds < BAND_MIN_SECONDS || stat.meters <= 0) return fallbackKmh;
  const kmh = (stat.meters / stat.seconds) * 3.6;
  if (!Number.isFinite(kmh) || kmh < CRUISE_MIN_KMH) return fallbackKmh;
  return Math.min(kmh, CRUISE_MAX_KMH);
}

/** 永続形式 → プロファイル (帯データ不足はデフォルト値で補う)。 */
function storedToProfile(stored: StoredProfile): PersonalEtaProfile {
  const flat = stored.bandStats?.flat ?? emptyBandStat();
  const up = stored.bandStats?.uphill ?? emptyBandStat();
  const down = stored.bandStats?.downhill ?? emptyBandStat();
  const signalSampleCount = Math.max(0, stored.signalSampleCount ?? 0);
  const waitTotal = Math.max(0, stored.signalWaitTotalSeconds ?? 0);
  const learnedRideCount = Math.max(0, stored.learnedRideCount ?? 0);
  return {
    flatSpeedKmh: bandSpeedKmh(flat, DEFAULT_FLAT_SPEED_KMH),
    uphillSpeedKmh: bandSpeedKmh(up, DEFAULT_UPHILL_SPEED_KMH),
    downhillSpeedKmh: bandSpeedKmh(down, DEFAULT_DOWNHILL_SPEED_KMH),
    learnedRideCount,
    signalSampleCount,
    averageSignalWaitSeconds:
      signalSampleCount > 0 && waitTotal > 0
        ? Math.min(180, Math.round(waitTotal / signalSampleCount))
        : DEFAULT_SIGNAL_WAIT_SECONDS,
    learned: learnedRideCount >= LEARNED_MIN_RIDES,
    updatedAt: stored.updatedAt ?? 0,
  };
}

/** プロファイル → 永続形式 (学習値から帯集計を近似で復元する)。 */
function profileToStored(profile: PersonalEtaProfile): StoredProfile {
  // 帯集計は速度に戻す (仮の 10km を均して秒数を出す)。リセット後の
  // 再学習では帯集計が作り直されるため、この近似で十分。
  const toStat = (kmh: number): BandStat => ({
    meters: 10_000,
    seconds: Math.round(10_000 / ((kmh * 1000) / 3600)),
  });
  return {
    version: 1,
    bandStats: {
      flat: toStat(profile.flatSpeedKmh),
      uphill: toStat(profile.uphillSpeedKmh),
      downhill: toStat(profile.downhillSpeedKmh),
    },
    signalSampleCount: profile.signalSampleCount,
    signalWaitTotalSeconds:
      profile.averageSignalWaitSeconds * Math.max(1, profile.signalSampleCount),
    learnedRideCount: profile.learnedRideCount,
    updatedAt: profile.updatedAt,
  };
}

/** 読み込み + バックフィルの二重実行防止。 */
let loadInflight: Promise<PersonalEtaProfile> | null = null;

/**
 * プロファイルを読み込む (キャッシュ済みなら即返す)。
 *
 * 初回呼び出し時 (まだ何も学習していないとき) は、保存済みの走行ログ
 * から **自動バックフィル学習** を行ってから返す。App 起動時と
 * 設定画面・経路確認シートの表示時に呼ぶ。
 */
export async function ensurePersonalEtaProfileLoaded(): Promise<PersonalEtaProfile> {
  if (loadInflight != null) return loadInflight;

  loadInflight = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as StoredProfile;
        if (stored && stored.version === 1) {
          const profile = storedToProfile(stored);
          setPersonalEtaProfileCache(profile);
          return profile;
        }
      }
    } catch {
      // 壊れていたらデフォルトからやり直す。
    }
    // 未学習 → 既存の走行ログからバックフィル学習。
    return learnFromRideLogs();
  })();

  const profile = await loadInflight;
  loadInflight = null;
  return profile;
}

/**
 * 走行ログ全体からプロファイルを学習し直す。
 *
 * インデックスの新しい順に最大 30 件の **自転車走行** を読み込み、
 * 純粋な走行区間 (速度 2.0km/h 以上) の帯別集計と、停止区間
 * (12〜120 秒) の信号待ちサンプルを集める。既存の学習済み信号
 * スポットも合わせて平均待ち秒数に反映する。
 *
 * 失敗しても例外を出さず、現在のプロファイル (またはデフォルト) を返す。
 */
export async function learnFromRideLogs(): Promise<PersonalEtaProfile> {
  try {
    const index = (await loadRideIndex())
      .filter((ride) => ride.travelMode === 'cycling')
      .slice(0, MAX_LEARN_RIDES);

    const bands: Record<GradeBand, BandStat> = {
      flat: emptyBandStat(),
      uphill: emptyBandStat(),
      downhill: emptyBandStat(),
    };
    let waitTotalSeconds = 0;
    let waitSampleCount = 0;
    let learnedRideCount = 0;

    for (const summary of index) {
      if (summary.distanceMeters < RIDE_MIN_METERS) continue;
      const ride = await loadRide(summary.id);
      if (ride == null) continue;

      const result = learnFromTrack(ride.track ?? []);
      if (result.cruiseMeters <= 0) continue;
      learnedRideCount += 1;
      for (const band of ['flat', 'uphill', 'downhill'] as const) {
        bands[band].meters += result.bandStats[band].meters;
        bands[band].seconds += result.bandStats[band].seconds;
      }
      waitTotalSeconds += result.waitTotalSeconds;
      waitSampleCount += result.waitSampleCount;
    }

    // 既存の学習済み信号スポットも平均待ち秒数に足し合わせる
    // (走行ログの停止サンプルと同じ重み扱い)。
    try {
      const spots = await loadSignalSpots();
      for (const spot of spots) {
        if (spot.count <= 0 || spot.averageWaitSeconds <= 0) continue;
        waitSampleCount += spot.count;
        waitTotalSeconds += spot.averageWaitSeconds * spot.count;
      }
    } catch {
      // 信号スポットが読めなくても速度学習は成立させる。
    }

    const profile: PersonalEtaProfile = {
      flatSpeedKmh: bandSpeedKmh(bands.flat, DEFAULT_FLAT_SPEED_KMH),
      uphillSpeedKmh: bandSpeedKmh(bands.uphill, DEFAULT_UPHILL_SPEED_KMH),
      downhillSpeedKmh: bandSpeedKmh(bands.downhill, DEFAULT_DOWNHILL_SPEED_KMH),
      learnedRideCount,
      signalSampleCount: waitSampleCount,
      averageSignalWaitSeconds:
        waitSampleCount > 0 && waitTotalSeconds > 0
          ? Math.min(180, Math.max(5, Math.round(waitTotalSeconds / waitSampleCount)))
          : DEFAULT_SIGNAL_WAIT_SECONDS,
      learned: learnedRideCount >= LEARNED_MIN_RIDES,
      updatedAt: Date.now(),
    };

    await persistProfile(profile);
    setPersonalEtaProfileCache(profile);
    return profile;
  } catch {
    // ログ読み込みに失敗してもアプリは止めない。
    const fallback = defaultPersonalEtaProfile();
    setPersonalEtaProfileCache(fallback);
    return fallback;
  }
}

/** 1 ライドのトラックから学習する (帯集計 + 停止サンプル)。 */
function learnFromTrack(track: {
  latitude: number;
  longitude: number;
  timestamp: number;
  speed: number | null;
  elevation: number | null;
}[]): {
  bandStats: Record<GradeBand, BandStat>;
  cruiseMeters: number;
  waitTotalSeconds: number;
  waitSampleCount: number;
} {
  const bandStats: Record<GradeBand, BandStat> = {
    flat: emptyBandStat(),
    uphill: emptyBandStat(),
    downhill: emptyBandStat(),
  };
  let cruiseMeters = 0;
  let waitTotalSeconds = 0;
  let waitSampleCount = 0;

  // 停止区間の検出用 (速度 2.0km/h 未満が続く区間の開始インデックス)。
  let stopStartIndex = -1;
  // 勾配推定の 30m 窓 (v2.1.4)。窓が 30m に達した時点で帯を確定し、
  // 窓に含まれる区間ぶんの距離・時間をまとめて帯ごとに集計する。
  let learnWindowMeters = 0;
  let learnWindowRiseM = 0;
  /** 帯が確定するまで待っている区間 (距離 m・時間 s)。 */
  let pendingMeters = 0;
  let pendingSeconds = 0;
  /** 現在の 30m 窓のすべての区間で標高が取れているか (1 点でも欠けたら false)。 */
  let windowHasElevation = true;

  for (let i = 1; i < track.length; i += 1) {
    const prev = track[i - 1]!;
    const current = track[i]!;
    const dtMs = current.timestamp - prev.timestamp;
    if (dtMs < SEGMENT_MIN_DT_MS || dtMs > SEGMENT_MAX_DT_MS) {
      // 欠測・バーストは境界として扱う (停止区間も切る)。
      stopStartIndex = -1;
      continue;
    }
    const segment = haversine(
      { latitude: prev.latitude, longitude: prev.longitude },
      { latitude: current.latitude, longitude: current.longitude },
    );
    if (segment < SEGMENT_MIN_METERS) continue;

    // 速度: GPS 速度があれば優先、無ければ距離 ÷ 時間で推定。
    const speedKmh =
      current.speed != null
        ? current.speed * 3.6
        : (segment / (dtMs / 1000)) * 3.6;
    if (!Number.isFinite(speedKmh)) continue;

    if (speedKmh < MOVING_MIN_KMH) {
      // 信号待ち・完全停止区間の始まりを覚える。
      if (stopStartIndex < 0) stopStartIndex = i - 1;
      continue;
    }

    // ここから走行区間: 直前の停止が 12〜120 秒なら信号待ちサンプル。
    if (stopStartIndex >= 0) {
      const stopMs = track[i - 1]!.timestamp - track[stopStartIndex]!.timestamp;
      if (stopMs >= STOP_MIN_MS && stopMs <= STOP_MAX_MS) {
        waitSampleCount += 1;
        waitTotalSeconds += Math.round(stopMs / 1000);
      }
      stopStartIndex = -1;
    }

    // 異常値フィルタ (ろのろ・車移動の混入を除外)。
    if (speedKmh < CRUISE_MIN_KMH || speedKmh > CRUISE_MAX_KMH) continue;

    const seconds = dtMs / 1000;

    // 勾配帯の判定: v2.1.4 では 1 点ごとの短い区間ではなく
    // **直近 30m 以上の窓の標高差**から勾配率 (%) を出す
    // (GPS 標高誤差による上り / 下りの頻繁なブレを防ぐ)。
    // 閾値は ETA 推定側と同じ ±2.5%。
    const prevEle = prev.elevation;
    const curEle = current.elevation;
    const segmentHasElevation =
      prevEle != null &&
      curEle != null &&
      Number.isFinite(prevEle) &&
      Number.isFinite(curEle);
    if (!segmentHasElevation) windowHasElevation = false;
    else learnWindowRiseM += (curEle as number) - (prevEle as number);

    learnWindowMeters += segment;
    pendingMeters += segment;
    pendingSeconds += seconds;

    if (learnWindowMeters >= GRADE_WINDOW_MIN_METERS) {
      // 窓の標高が一部でも欠けていたら帯に数えない (平坦扱いにすると偏る)。
      if (windowHasElevation) {
        const gradePercent = (learnWindowRiseM / learnWindowMeters) * 100;
        if (Number.isFinite(gradePercent) && Math.abs(gradePercent) <= 25) {
          const band = gradeBandOf(gradePercent);
          bandStats[band].meters += pendingMeters;
          bandStats[band].seconds += pendingSeconds;
        }
      }
      learnWindowMeters = 0;
      learnWindowRiseM = 0;
      pendingMeters = 0;
      pendingSeconds = 0;
      windowHasElevation = true;
    }

    cruiseMeters += segment;
  }

  // トラック末尾まで停止のまま終わった区間も判定する。
  if (stopStartIndex >= 0 && track.length > 0) {
    const stopMs = track[track.length - 1]!.timestamp - track[stopStartIndex]!.timestamp;
    if (stopMs >= STOP_MIN_MS && stopMs <= STOP_MAX_MS) {
      waitSampleCount += 1;
      waitTotalSeconds += Math.round(stopMs / 1000);
    }
  }

  return { bandStats, cruiseMeters, waitTotalSeconds, waitSampleCount };
}

/** プロファイルを AsyncStorage へ保存する (失敗は静かに無視)。 */
async function persistProfile(profile: PersonalEtaProfile): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(profileToStored(profile)));
  } catch {
    // 保存に失敗してもメモリ上のキャッシュで動き続ける。
  }
}

/**
 * プロファイルを初期値へリセットする。
 *
 * 学習データを消してデフォルト基準値に戻す。次に走行記録が完了する
 * と再び学習が始まる。
 */
export async function resetPersonalEtaProfile(): Promise<PersonalEtaProfile> {
  const fresh = defaultPersonalEtaProfile();
  setPersonalEtaProfileCache(fresh);
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // 消せなくてもメモリ上はリセット済み。
  }
  return fresh;
}

/**
 * 走行記録が 1 件完了したときの通知 (rideRecording から呼ぶ)。
 *
 * 全体を学習し直してプロファイルを更新する (通信なし・ローカルのみ)。
 */
export function onRideCompletedForEta(): void {
  void (async () => {
    try {
      await learnFromRideLogs();
    } catch {
      // 学習に失敗しても記録完了の流れは止めない。
    }
  })();
}
