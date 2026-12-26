import { Barometer } from 'expo-sensors';
import { Platform } from 'react-native';
import { useEffect, useRef } from 'react';
import { AUTO_PAUSE_SPEED_KMH, useCycleStore } from '../store/useCycleStore';
import { useLocationStore } from '../store/useLocationStore';
import { useAppStore } from '../store/useAppStore';
import { pickSelectedRoute } from './useActiveRoute';
import type { Coordinate } from '../types';
import { haversine } from '../utils/geo';
import { routeElevationAt } from '../utils/elevation';

/** 表示・積算の更新間隔 (ms)。 */
const FLUSH_INTERVAL_MS = 250;
/** 1 回の位置更新でこれ以上動いていたら異常として距離に加算しない (m)。 */
const MAX_SEGMENT_METERS = 100;
/** これより長い空白があったときは、再開直後として距離に加算しない (ms)。 */
const MAX_GAP_MS = 10_000;
/** これ未満の速度は「停止」とみなす (km/h)。 */
const STOPPED_SPEED_KMH = 0.5;
/** 昇降とみなす標高差 (m)。気圧計のノイズを避けるため少し大きめに取る。 */
const ELEVATION_THRESHOLD_METERS = 2;
/** 海面気圧の基準 (hPa)。 */
const SEA_LEVEL_PRESSURE_HPA = 1013.25;
/** 気圧 (hPa) を標高 (m) へ変換するときの定数。 */
const ALTITUDE_FACTOR = 44330;

/**
 * 気圧 (hPa) から標高 (m) を求める。
 *
 * Android の気圧計には標高の相対値が含まれないため、
 * 国際標準大気の式で標高を算出する。
 */
function altitudeFromPressure(pressureHpa: number): number | null {
  if (!Number.isFinite(pressureHpa) || pressureHpa <= 0) return null;
  const ratio = pressureHpa / SEA_LEVEL_PRESSURE_HPA;
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  return ALTITUDE_FACTOR * (1 - Math.pow(ratio, 0.1903));
}

/**
 * 自転車用スピードメーターの計測。
 *
 * 移動手段が自転車のあいだ有効な状態にして、地図画面から呼ぶ。
 *
 * - 速度 : 実測なら GPS の速度 (`coords.speed`)、デモ走行なら疑似位置の動きから求める。
 * - 距離 : 連続する位置の移動距離を加算する (精度より小さい移動はノイズとして無視)。
 * - 標高 : 気圧計 → GPS (`coords.altitude`) → ルート標高プロファイルの
 *   優先順で求める。どれか 1 つでもあれば「現在標高」「獲得標高」が動く。
 *
 * 計測結果はサイクルストアへまとめ書き込むので、
 * 再描画の都合で途切れても失われることはない。
 */
export function useCycleComputer(active: boolean): void {
  /** 直前の位置。 */
  const lastPositionRef = useRef<Coordinate | null>(null);
  /** 直前の位置の更新時刻 (epoch ms)。 */
  const lastTimestampRef = useRef<number | null>(null);
  /** 反映待ちの走行距離 (m)。 */
  const pendingDistanceRef = useRef(0);
  /** 反映待ちの移動時間 (ms)。 */
  const pendingMovingMsRef = useRef(0);
  /** 直近の速度 (km/h)。 */
  const speedRef = useRef(0);
  /** 獲得標高の計算に使う標高の基準 (m)。 */
  const lastAltitudeRef = useRef<number | null>(null);
  /** 最後に見たリセット番号。 */
  const resetTokenRef = useRef(useCycleStore.getState().resetToken);

  // ------------------------------------------------------------------
  // 位置から速度と距離を求める。
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!active) return;

    /** 積算済みの値をサイクルストアへ反映する。 */
    const flush = (elapsedMs: number): void => {
      useCycleStore.getState().applySample({
        speedKmh: speedRef.current,
        distanceMeters: pendingDistanceRef.current,
        movingMs: pendingMovingMsRef.current,
        elapsedMs,
      });
      pendingDistanceRef.current = 0;
      pendingMovingMsRef.current = 0;
    };

    const unsubscribe = useLocationStore.subscribe((state) => {
      const position = state.demoPosition ?? state.position;
      if (!position) return;

      /**
       * デモ走行のあいだは、疑似速度をそのまま反映する。
       *
       * 位置の変化を待たずに先に反映することで、
       * 一時停止中など「位置が止まっているあいだも 0km/h になる」。
       */
      if (state.demoPosition != null && state.demoSpeedMps != null) {
        const demoSpeedKmh = state.demoSpeedMps * 3.6;
        speedRef.current =
          Number.isFinite(demoSpeedKmh) && demoSpeedKmh >= STOPPED_SPEED_KMH
            ? demoSpeedKmh
            : 0;
      }

      // 位置が変わらない更新 (方位だけ変わるなど) は無視する。
      if (lastPositionRef.current === position) return;

      const now = Date.now();
      const previous = lastPositionRef.current;
      const previousTimestamp = lastTimestampRef.current;

      if (!previous || previousTimestamp == null) {
        lastPositionRef.current = position;
        lastTimestampRef.current = now;
        // GPS の速度 (m/s) はそのまま使える。
        if (state.demoPosition == null && state.speed != null && state.speed >= 0) {
          speedRef.current = state.speed * 3.6;
        }
        return;
      }

      const elapsedMs = now - previousTimestamp;
      if (elapsedMs <= 0) return;

      // 長い空白 (アプリが裏に回されたなど) の後は、続きとして数えない。
      if (elapsedMs > MAX_GAP_MS) {
        lastPositionRef.current = position;
        lastTimestampRef.current = now;
        speedRef.current = 0;
        return;
      }

      const segmentMeters = haversine(previous, position);

      // 速度の求め方:
      // - デモ走行は `useDemoDriver` が計算した疑似速度をそのまま使う。
      //   (位置の変化から推定すると描画間隔のゆらぎで値がぶれるため)
      // - 実測は GPS の速度 (`coords.speed`) を優先し、
      //   取得できないときだけ位置の変化から求める。
      let speedKmh: number;
      if (state.demoPosition != null) {
        speedKmh =
          state.demoSpeedMps != null
            ? state.demoSpeedMps * 3.6
            : (segmentMeters / (elapsedMs / 1000)) * 3.6;
      } else if (state.speed != null && state.speed >= 0) {
        speedKmh = state.speed * 3.6;
      } else {
        // 測位精度より小さい移動はノイズとみなして停止扱いにする。
        const accuracy = state.accuracy;
        const isJitter = accuracy != null && segmentMeters < accuracy;
        speedKmh = isJitter ? 0 : (segmentMeters / (elapsedMs / 1000)) * 3.6;
      }

      if (!Number.isFinite(speedKmh) || speedKmh < STOPPED_SPEED_KMH) {
        speedKmh = 0;
      }
      speedRef.current = speedKmh;

      // オートポーズ (自動一時停止):
      // 現在速度が 3.0 km/h 未満のあいだは「停車中」とみなし、
      // 距離と走行時間 (Moving Time) を積算しない。
      // (信号待ちや一時停止で平均速度が下がり続けるのを防ぐ)
      const riding = speedKmh >= AUTO_PAUSE_SPEED_KMH;
      if (riding && segmentMeters > 0 && segmentMeters <= MAX_SEGMENT_METERS) {
        pendingDistanceRef.current += segmentMeters;
      }
      if (riding) {
        pendingMovingMsRef.current += elapsedMs;
      }

      lastPositionRef.current = position;
      lastTimestampRef.current = now;
    });

    let lastTick = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const elapsedMs = now - lastTick;
      lastTick = now;
      flush(elapsedMs);
    }, FLUSH_INTERVAL_MS);

    return () => {
      unsubscribe();
      clearInterval(timer);
      // 積算し残したぶんは最後の 1 回で反映する。
      flush(0);
    };
  }, [active]);

  // ------------------------------------------------------------------
  // 標高と獲得標高を求める。
  //
  // 3 つの情報源を優先順に使い、**どれか 1 つでもあれば動く** (v2.1.1):
  //   ① 気圧計 (expo-sensors Barometer) — 相対変化が最も正確
  //   ② GPS の coords.altitude (useLocationStore.altitude)
  //   ③ ルート標高プロファイル (ナビ中のみ・現在地までの距離で補間)
  // 情報源が切り替わったときは獲得標高の基準を作り直す
  // (情報源が違うだけで一気に加算されるのを防ぐ)。
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!active) return;

    /** 現在の標高の情報源。切り替え時に基準を作り直す。 */
    let source: 'barometer' | 'gps' | 'route' | null = null;
    /** 情報源ごとの獲得標高のしきい値 (m)。GPS はノイズが大きいので広め。 */
    const THRESHOLD_BY_SOURCE = {
      barometer: ELEVATION_THRESHOLD_METERS,
      gps: ELEVATION_THRESHOLD_METERS + 1,
      route: ELEVATION_THRESHOLD_METERS,
    } as const;

    /** 標高サンプルを取り込む (情報源の切替もここで面倒を見る)。 */
    const applyAltitude = (
      altitude: number,
      nextSource: keyof typeof THRESHOLD_BY_SOURCE,
    ): void => {
      if (source !== nextSource) {
        // 情報源が変わった → 基準を作り直して、差分を加算しない。
        source = nextSource;
        lastAltitudeRef.current = altitude;
        useCycleStore.getState().setAltitude(altitude);
        return;
      }

      const lastAltitude = lastAltitudeRef.current;
      if (lastAltitude == null) {
        // 最初の 1 回は基準だけ定める。
        lastAltitudeRef.current = altitude;
        useCycleStore.getState().setAltitude(altitude);
        return;
      }

      const threshold = THRESHOLD_BY_SOURCE[nextSource];
      if (altitude > lastAltitude + threshold) {
        useCycleStore.getState().addElevationGain(altitude - lastAltitude);
        lastAltitudeRef.current = altitude;
      } else if (altitude < lastAltitude - threshold) {
        // 下ったぶんは獲得標高に数えない (基準だけを下げる)。
        lastAltitudeRef.current = altitude;
      }
      useCycleStore.getState().setAltitude(altitude);
    };

    // --- ① 気圧計 ---
    let barometerSubscription: { remove: () => void } | null = null;
    let cancelled = false;

    const start = async (): Promise<void> => {
      try {
        const available = await Barometer.isAvailableAsync();
        if (!available || cancelled) return;

        Barometer.setUpdateInterval(1000);
        barometerSubscription = Barometer.addListener(({ pressure, relativeAltitude }) => {
          const altitude =
            Platform.OS === 'ios' && typeof relativeAltitude === 'number'
              ? relativeAltitude
              : altitudeFromPressure(pressure);
          if (altitude == null) return;
          applyAltitude(altitude, 'barometer');
        });
      } catch {
        // 気圧計が無い端末では ② ③ へフォールバックする。
      }
    };

    void start();

    // --- ② GPS の coords.altitude ---
    // 気圧計の可用性判定 (非同期) が終わるまで少し待ってから引き受ける。
    // 気圧計がある端末で GPS 標高が先に情報源になるのを防ぐ。
    const startedAt = Date.now();
    const unsubscribeGps = useLocationStore.subscribe((state) => {
      // 気圧計が使える端末では気圧計を優先する (相対変化が正確)。
      if (source === 'barometer') return;
      if (Date.now() - startedAt < 1500) return;
      if (state.altitude == null || !Number.isFinite(state.altitude)) return;
      applyAltitude(state.altitude, 'gps');
    });

    // --- ③ ルート標高プロファイル (ナビ中のみ) ---
    const unsubscribeRoute = useAppStore.subscribe((state) => {
      if (source === 'barometer' || source === 'gps') return;
      const progress = state.navProgress;
      if (progress == null) return;
      const route = pickSelectedRoute(
        state.routePlans,
        state.selectedRouteIndexes,
        state.travelMode,
      );
      if (route == null) return;
      const altitude = routeElevationAt(route, progress.distanceAlong);
      if (altitude == null || !Number.isFinite(altitude)) return;
      applyAltitude(altitude, 'route');
    });

    return () => {
      cancelled = true;
      barometerSubscription?.remove();
      unsubscribeGps();
      unsubscribeRoute();
    };
  }, [active]);

  // ------------------------------------------------------------------
  // リセットされたら内部の基準値も戻す。
  // ------------------------------------------------------------------
  useEffect(() => {
    const unsubscribe = useCycleStore.subscribe((state) => {
      if (state.resetToken === resetTokenRef.current) return;
      resetTokenRef.current = state.resetToken;

      lastPositionRef.current = null;
      lastTimestampRef.current = null;
      pendingDistanceRef.current = 0;
      pendingMovingMsRef.current = 0;
      speedRef.current = 0;
      lastAltitudeRef.current = null;
    });

    return () => unsubscribe();
  }, []);
}
