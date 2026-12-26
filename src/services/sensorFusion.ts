import { Accelerometer, Barometer, Gyroscope } from 'expo-sensors';
import { useLocationStore } from '../store/useLocationStore';
import type { Coordinate } from '../types';

/**
 * 省電力センサー融合エンジン。
 *
 * **ナビ走行中 / 自動レコーディング中だけ**センサーを購読し、
 * 待機時は完全に停止する (購読ゼロ = バッテリー消費ゼロ)。
 *
 * 3 つの機能を提供する:
 *
 * 1. **慣性航法デッドレコニング (GPS 途切れ補完)**
 *    GPS 更新が 2.5 秒以上途切れた / 精度が 35m 以上に悪化したとき、
 *    直前の速度ベクトル + ジャイロのヨー角積分で **最大 15 秒間**
 *    推定位置を外挿する。高架下・トンネルで自車アイコンが止まったり、
 *    GPS 復帰時にワープしたりするのを防ぐ。センサーが無い環境
 *    (Web など) では最後の速度と方位で直進外挿にフォールバックする。
 * 2. **リアルタイム坂道勾配 (%)**
 *    気圧計があれば気圧変化 → 相対高度差、無ければ GPS 標高差と
 *    加速度のピッチ傾斜を融合し、平滑化して勾配 % を出す。
 * 3. **路面ガタガタ度 (舗装品質)**
 *    重力成分を除いた Z 軸振動の RMS を 0.0〜1.0 のスコアに変換
 *    (smooth / moderate / rough)。記録ポイントへ添付して
 *    履歴マップの路面モードで色分けできる。
 *
 * React の外で動く純粋なサービス。UI へは **外部ストア**
 * (`subscribeFusion` / `getFusionSnapshot`) 経由でのみ伝える。
 * スナップショットは必要時 (GPS 途切れ中の外挿・勾配変化) しか
 * 参照を替えないので、購読側の再描画は最小限で済む。
 */

/** 外挿を開始する GPS 無更新時間 (ms)。 */
const DEAD_RECKONING_GAP_MS = 2500;

/** 外挿を打ち切る上限 (ms)。これ以上は推定せず実測を待つ。 */
const DEAD_RECKONING_MAX_MS = 15000;

/** 外挿を開始する GPS 精度のしきい値 (m)。 */
const DEAD_RECKONING_ACCURACY_M = 35;

/** 外挿ループの周期 (ms)。 */
const FUSION_TICK_MS = 250;

/** 加速度・ジャイロの更新周期 (ms)。路面振動には 10Hz で十分。 */
const ACCEL_INTERVAL_MS = 100;

/** 気圧の更新周期 (ms)。 */
const BARO_INTERVAL_MS = 1000;

/** 路面振動スコアの飽和 RMS (m/s²)。これ以上で 1.0 (ガタガタ悪路)。 */
const ROUGHNESS_SATURATION_MS2 = 3.0;

/** 勾配ピルの表示の滑らかさ (EMA 係数。小さいほど滑らか)。 */
const GRADE_EMA_ALPHA = 0.12;

/**
 * 勾配を算出する窓の長さ (m) (v2.1.4)。
 * 30m 以上の移動区間の気圧高度差から勾配率 (%) を出す
 * (`GRADE_WINDOW_MIN_METERS` と同じ仕様値)。
 */
const GRADE_WINDOW_MIN_METERS = 30;
/** 勾配窓の前回更新時刻 (epoch ms)。250ms ごとの積算に使う。 */
let gradeTickAt = 0;
/** 勾配窓に積算した移動距離 (m)。 */
let gradeWindowDistanceM = 0;
/** 勾配窓の起点の気圧高度 (ドリフト補正済み、m)。 */
let gradeWindowStartAltitude: number | null = null;

/** 融合スナップショット。 */
export interface FusionSnapshot {
  /**
   * GPS 途切れ中のデッドレコニング座標。
   * GPS が正常なときは null (画面は実測座標を使う)。
   */
  extrapolated: Coordinate | null;
  /** デッドレコニング中か (表示側の補助表示用)。 */
  deadReckoning: boolean;
  /** 現在の坂道勾配 (%)。上り = 正 / 下り = 負 / 平坦 ≈ 0。 */
  gradePercent: number;
  /** 路面の荒れスコア (0.0 = 滑らか 〜 1.0 = ガタガタ)。 */
  roughness: number;
  /** 路面の荒れの分類。 */
  roughnessLevel: SurfaceLevel;
  /** センサー購読が動作中か (ナビ / 記録中)。 */
  active: boolean;
  /** 気圧計が使えるか (勾配の精度表示用)。 */
  barometerAvailable: boolean;
}

/** 路面の荒れの分類。 */
export type SurfaceLevel = 'smooth' | 'moderate' | 'rough';

/** 荒れスコアを分類する。 */
export function classifyRoughness(score: number): SurfaceLevel {
  if (score >= 0.65) return 'rough';
  if (score >= 0.35) return 'moderate';
  return 'smooth';
}

/** 初期 (何も計算していない) スナップショット。 */
const IDLE_SNAPSHOT: FusionSnapshot = {
  extrapolated: null,
  deadReckoning: false,
  gradePercent: 0,
  roughness: 0,
  roughnessLevel: 'smooth',
  active: false,
  barometerAvailable: false,
};

/** 現在のスナップショット (参照は変化時だけ替える)。 */
let snapshot: FusionSnapshot = IDLE_SNAPSHOT;

/** スナップショットの購読者 (UI 側)。 */
const fusionListeners = new Set<() => void>();

/** スナップショットを差し替えて購読者へ通知する。 */
function publish(next: Partial<FusionSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  for (const listener of fusionListeners) {
    try {
      listener();
    } catch {
      // 購読側の例外で融合エンジンを止めない。
    }
  }
}

/** スナップショット変化を購読する (useSyncExternalStore 用)。 */
export function subscribeFusion(listener: () => void): () => void {
  fusionListeners.add(listener);
  return () => {
    fusionListeners.delete(listener);
  };
}

/** 現在のスナップショットを返す (useSyncExternalStore 用)。 */
export function getFusionSnapshot(): FusionSnapshot {
  return snapshot;
}

/** 記録ポイントへ添付する最新の路面荒れスコア。 */
export function getSurfaceRoughness(): number {
  return snapshot.roughness;
}

// ---------------------------------------------------------------------------
// 内部状態
// ---------------------------------------------------------------------------

/** 直前の GPS フィックス。 */
interface GpsFix {
  latitude: number;
  longitude: number;
  /** 水平精度 (m)。 */
  accuracy: number | null;
  /** 速度 (m/s)。GPS が速度を返さなければ隣接フィックスから推定。 */
  speed: number | null;
  /** 進行方向 (度・北基準)。 */
  heading: number | null;
  /** 標高 (m)。無ければ null。 */
  altitude: number | null;
  /** フィックス時刻 (epoch ms)。 */
  timestamp: number;
}

let lastFix: GpsFix | null = null;
/** ひとつ前のフィックス (速度ベクトル推定用)。 */
let prevFix: GpsFix | null = null;

/** ジャイロのヨー角積分 (フィックス以降の累積回転・度)。 */
let yawSinceFix = 0;
/** 加速度の速度積分の簡易代替 (m/s² の前後成分の積算)。 */
let forwardAccelIntegral = 0;

/** 気圧から出した相対高度 (フィックス時刻基準・m)。 */
let baroAltitude: number | null = null;
/** 気圧高度のゆっくりドリフト (天候変化を打ち消す基準)。 */
let baroAltitudeDrift: number | null = null;

/** 加速度の重力推定 (ローパス)。 */
let gravity = { x: 0, y: 0, z: -9.81 };
/** 直近 1 秒ぶんの Z 軸振動残差 (RMS 集計用)。 */
const vibrationSamples: number[] = [];

/** 平滑化した勾配 (%)。 */
let gradeEma = 0;

/** センサー購読・タイマーの解除関数。 */
let stopFunctions: (() => void)[] = [];
/** 融合が動作中か。 */
let fusionActive = false;

/** 度 → ラジアン。 */
const RAD = Math.PI / 180;

/**
 * 気圧 (hPa) を海面換算高度 (m) へ変換する (国際標準大気の簡易式)。
 */
function pressureToAltitude(pressureHpa: number): number {
  return 44330 * (1 - (pressureHpa / 1013.25) ** 0.190294);
}

/** GPS フィックスを取り込む (useLocationStore の購読から呼ばれる)。 */
function onGpsFix(): void {
  const state = useLocationStore.getState();
  const position = state.demoPosition ?? state.position;
  if (position == null || state.updatedAt == null) return;

  prevFix = lastFix;
  lastFix = {
    latitude: position.latitude,
    longitude: position.longitude,
    accuracy: state.accuracy,
    speed: state.speed,
    heading: state.heading,
    altitude: null,
    timestamp: state.updatedAt,
  };

  // 速度が GPS から来ていないときは隣接フィックスから推定する。
  if ((lastFix.speed == null || lastFix.speed < 0) && prevFix != null) {
    const dt = (lastFix.timestamp - prevFix.timestamp) / 1000;
    if (dt > 0.2 && dt < 30) {
      const dLat = (lastFix.latitude - prevFix.latitude) * 111320;
      const dLng =
        (lastFix.longitude - prevFix.longitude) *
        111320 *
        Math.cos(RAD * lastFix.latitude);
      lastFix.speed = Math.min(30, Math.hypot(dLat, dLng) / dt);
    }
  }

  // フィックスが来た = 外挿は役目を終える。センサー積算も起点に戻す。
  yawSinceFix = 0;
  forwardAccelIntegral = 0;
  baroAltitudeDrift = baroAltitude;

  // GPS 途切れ中だったなら外挿を解いたスナップショットへ戻す。
  if (snapshot.extrapolated != null) {
    publish({ extrapolated: null, deadReckoning: false });
  }
}

/**
 * 現在の速度・方向から 1 ステップ先を外挿する (デッドレコニング本体)。
 *
 * 直進外挿 + ジャイロのヨー積分で向きを曲げる簡易円弧モデル。
 */
function computeDeadReckoned(now: number): Coordinate | null {
  const fix = lastFix;
  if (fix == null) return null;

  const elapsedMs = now - fix.timestamp;
  // 途切れ (時間) か精度悪化 (35m 超) のどちらかで外挿へ切り替える。
  const poorAccuracy = fix.accuracy != null && fix.accuracy > DEAD_RECKONING_ACCURACY_M;
  if (elapsedMs < DEAD_RECKONING_GAP_MS && !poorAccuracy) return null;
  if (elapsedMs > DEAD_RECKONING_MAX_MS) return null;

  // 加速度積分で速度を修正し、推進していない (停止中) なら外挿しない。
  const baseSpeed = fix.speed ?? 0;
  const estimatedSpeed = Math.max(0, baseSpeed + forwardAccelIntegral);
  if (estimatedSpeed < 0.5) return null;

  const bearing = (fix.heading ?? 0) + yawSinceFix;
  const distanceM = estimatedSpeed * (elapsedMs / 1000);

  // 円弧近似: ヨー回転の半分だけ進行方向が変わったものとして進める。
  const midBearing = bearing - yawSinceFix / 2;
  const dNorth = distanceM * Math.cos(RAD * midBearing);
  const dEast = distanceM * Math.sin(RAD * midBearing);

  return {
    latitude: fix.latitude + dNorth / 111320,
    longitude:
      fix.longitude +
      dEast / (111320 * Math.cos(RAD * Math.max(1, Math.abs(fix.latitude)))),
  };
}

/**
 * 直近の気圧高度と移動距離から勾配 (%) を更新する。
 *
 * v2.1.4: 250ms ごとの短いサンプル (走行 1m 程度) で気圧高度差を
 * 割ると気圧センサーの誤差がそのまま勾配の誤差になるため、
 * **直近 30m 以上の移動区間の平滑化標高差**から勾配率 (%) を
 * 算出する (仕様)。窓が 30m に達した時点で 1 サンプルだけ EMA へ
 * 流し込み、窓を積み直す。停車中は距離が積み上がらないので
 * 勾配は更新されない (信号待ちで表示がふらつかない)。
 */
function updateGrade(now: number, _extrapolated: Coordinate | null): void {
  const fix = lastFix;
  if (fix == null) return;

  let gradeSample: number | null = null;

  // --- 1) 気圧計があれば「30m 窓」の気圧高度差 / 移動距離 (最も正確) ---
  if (baroAltitude != null && baroAltitudeDrift != null) {
    // 天候ドリフト (10 分程度のゆっくり変化) を差し引く。
    const relativeAltitude = baroAltitude - baroAltitudeDrift;

    // 前回の更新 (250ms 前) からの移動距離を窓に積算する。
    const stepDt = gradeTickAt > 0 ? Math.min((now - gradeTickAt) / 1000, 2) : 0;
    gradeTickAt = now;
    gradeWindowDistanceM += (fix.speed ?? 0) * stepDt;

    // 窓の起点の気圧高度を覚える。
    if (gradeWindowStartAltitude == null) gradeWindowStartAltitude = relativeAltitude;

    if (gradeWindowDistanceM >= GRADE_WINDOW_MIN_METERS) {
      const riseM = relativeAltitude - gradeWindowStartAltitude;
      gradeSample = (riseM / gradeWindowDistanceM) * 100;
      // 窓を積み直す (次の 30m はここから)。
      gradeWindowDistanceM = 0;
      gradeWindowStartAltitude = relativeAltitude;
    }
  } else {
    // 気圧計が無い環境では窓を進めない (ピッチフォールバックへ任せる)。
    gradeWindowDistanceM = 0;
    gradeWindowStartAltitude = null;
  }

  // --- 2) GPS 標高差 (気圧計が無いときのフォールバック) ---
  if (gradeSample == null && fix.altitude != null && prevFix?.altitude != null) {
    const dAlt = fix.altitude - prevFix.altitude;
    const dt = Math.max((fix.timestamp - prevFix.timestamp) / 1000, 1);
    const distanceM = Math.max((fix.speed ?? 0) * dt, 3);
    if (Math.abs(dAlt) < 40) {
      gradeSample = (dAlt / distanceM) * 100;
    }
  }

  // --- 3) 加速度のピッチ傾斜 (気圧も GPS 標高も無い環境の最終フォールバック) ---
  if (gradeSample == null) {
    const pitch = currentPitchFromGravity();
    if (pitch != null) {
      gradeSample = Math.tan(pitch) * 100;
    }
  }

  if (gradeSample == null || !Number.isFinite(gradeSample)) return;
  // 物理ありえない勾配 (25% 超) はノイズとして切り捨て。
  const clamped = Math.max(-25, Math.min(25, gradeSample));
  gradeEma = gradeEma + GRADE_EMA_ALPHA * (clamped - gradeEma);
  publish({ gradePercent: Math.round(gradeEma * 10) / 10 });
}

/**
 * 重力推定ベクトルから「前後の傾斜角 (ピッチ)」を求める。
 * 車体が前方へ傾く (上り) ほど正。取得できないときは null。
 */
function currentPitchFromGravity(): number | null {
  const magnitude = Math.hypot(gravity.x, gravity.y, gravity.z);
  if (magnitude < 5 || magnitude > 15) return null;
  // 端末の Y 軸 (進行方向) と重力のなす角からピッチを求める。
  const ratio = Math.max(-1, Math.min(1, gravity.y / magnitude));
  return Math.asin(ratio);
}

/** 直近 1 秒の Z 軸振動 RMS から荒れスコアへ変換して通知する。 */
function updateRoughness(): void {
  if (vibrationSamples.length === 0) return;
  const sumSquares = vibrationSamples.reduce((sum, v) => sum + v * v, 0);
  const rms = Math.sqrt(sumSquares / vibrationSamples.length);
  if (vibrationSamples.length > 40) vibrationSamples.splice(0, vibrationSamples.length - 40);
  const score = Math.max(0, Math.min(1, rms / ROUGHNESS_SATURATION_MS2));
  const rounded = Math.round(score * 100) / 100;
  if (rounded !== snapshot.roughness) {
    publish({ roughness: rounded, roughnessLevel: classifyRoughness(rounded) });
  }
}

/** 融合ティック (外挿 + 勾配の更新)。 */
function tick(): void {
  if (!fusionActive) return;
  const now = Date.now();
  const extrapolated = computeDeadReckoned(now);
  if ((extrapolated == null) !== (snapshot.extrapolated == null) || extrapolated != null) {
    publish({
      extrapolated,
      deadReckoning: extrapolated != null,
    });
  }
  updateGrade(now, extrapolated);
}

// ---------------------------------------------------------------------------
// 公開 API
// ---------------------------------------------------------------------------

/**
 * センサー融合を開始する (ナビ走行中 / 自動レコーディング中に呼ぶ)。
 *
 * 二重呼び出しは無視される。センサーが無い環境 (Web・気圧計なし端末)
 * でも例外を出さず、使えるセンサーだけで動く。
 */
export function startSensorFusion(): void {
  if (fusionActive) return;
  fusionActive = true;

  // --- GPS (位置ストア) の購読 ---
  const unsubscribeGps = useLocationStore.subscribe(onGpsFix);
  stopFunctions.push(unsubscribeGps);

  // --- 加速度 (路面振動 + ピッチ) ---
  try {
    void Accelerometer.isAvailableAsync()
      .then(async (available) => {
        if (!available || !fusionActive) return;
        Accelerometer.setUpdateInterval(ACCEL_INTERVAL_MS);
        const subscription = Accelerometer.addListener(({ x, y, z }) => {
          // 重力成分をローパス (EMA α=0.08) で推定し、
          // 残り (高周波) を振動の残差として集める。
          gravity = {
            x: gravity.x + 0.08 * (x - gravity.x),
            y: gravity.y + 0.08 * (y - gravity.y),
            z: gravity.z + 0.08 * (z - gravity.z),
          };
          const residual = Math.hypot(
            x - gravity.x,
            y - gravity.y,
            z - gravity.z,
          );
          vibrationSamples.push(residual);
          // 前後加速度 (進行方向の加減速) を積算して外挿の速度補正に使う。
          forwardAccelIntegral = Math.max(
            -8,
            Math.min(8, forwardAccelIntegral + (y - gravity.y) * (ACCEL_INTERVAL_MS / 1000)),
          );
          updateRoughness();
        });
        stopFunctions.push(() => subscription.remove());
      })
      .catch(() => {
        // 加速度センサーが使えなくても他の機能は動かす。
      });
  } catch {
    // Web など未対応環境は無視。
  }

  // --- ジャイロ (ヨー角積分) ---
  try {
    void Gyroscope.isAvailableAsync()
      .then(async (available) => {
        if (!available || !fusionActive) return;
        Gyroscope.setUpdateInterval(ACCEL_INTERVAL_MS);
        const subscription = Gyroscope.addListener(({ z }) => {
          // ヨー角 (z 軸) を積分 (deg/s × dt)。
          yawSinceFix = (yawSinceFix + z * (ACCEL_INTERVAL_MS / 1000)) % 360;
        });
        stopFunctions.push(() => subscription.remove());
      })
      .catch(() => {
        // ジャイロ無しは直進外挿へフォールバック。
      });
  } catch {
    // 無視。
  }

  // --- 気圧 (相対高度 → 勾配) ---
  try {
    void Barometer.isAvailableAsync()
      .then(async (available) => {
        if (!available || !fusionActive) return;
        Barometer.setUpdateInterval(BARO_INTERVAL_MS);
        const subscription = Barometer.addListener(({ pressure }) => {
          if (typeof pressure !== 'number' || !Number.isFinite(pressure)) return;
          baroAltitude = pressureToAltitude(pressure);
          if (snapshot.barometerAvailable !== true) {
            publish({ barometerAvailable: true });
          }
        });
        stopFunctions.push(() => subscription.remove());
      })
      .catch(() => {
        // 気圧計なし端末は GPS 標高 / ピッチへフォールバック。
      });
  } catch {
    // 無視。
  }

  // --- 融合ティック ---
  const tickTimer = setInterval(tick, FUSION_TICK_MS);
  stopFunctions.push(() => clearInterval(tickTimer));

  publish({ active: true });
}

/**
 * センサー融合を完全に停止する (ナビ終了・記録終了時に呼ぶ)。
 * 全購読を解除し、スナップショットを初期状態へ戻す (消費電力ゼロ)。
 */
export function stopSensorFusion(): void {
  fusionActive = false;
  for (const stop of stopFunctions) {
    try {
      stop();
    } catch {
      // 個別の解除失敗で残りを止めない。
    }
  }
  stopFunctions = [];
  yawSinceFix = 0;
  forwardAccelIntegral = 0;
  lastFix = null;
  prevFix = null;
  baroAltitude = null;
  baroAltitudeDrift = null;
  gradeEma = 0;
  vibrationSamples.length = 0;
  publish({
    extrapolated: null,
    deadReckoning: false,
    gradePercent: 0,
    roughness: 0,
    roughnessLevel: 'smooth',
    active: false,
    barometerAvailable: false,
  });
}
