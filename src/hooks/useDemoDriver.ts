import { useCallback, useEffect, useMemo, useRef } from 'react';
import { DEMO_FRAME_MS, demoSpeedMps } from '../config';
import { useSelectedRoute } from './useActiveRoute';
import { useAppStore } from '../store/useAppStore';
import { useCycleStore } from '../store/useCycleStore';
import { clearDemoPosition, useLocationStore } from '../store/useLocationStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { cumulativeDistances, positionAtDistanceAlong, projectOntoPolyline } from '../utils/geo';

/**
 * デモ走行モードの疑似現在地を動かす。
 *
 * ルートのポリラインに沿って滑らかに進み、進行方向 (方位角) も
 * 自動で計算して地図を回転させる。
 *
 * - 描画は `requestAnimationFrame` のループで、
 *   経過時間に応じて進むのでコマ送りのガタつきが起きない。
 * - ポリラインの頂点間は距離で線形補間するので、
 *   1 フレームごとに少しずつ連続的に移動する。
 * - 疑似位置は実測位置とは別のフィールド (`demoPosition`) に置く。
 *   実測の GPS は取りこぼさず、解除すればそのまま現在地へ戻れる。
 * - 速度は移動手段ごとの基準速度 (自転車 18 / 徒歩 5 / 車 40 km/h) に
 *   設定画面の倍率 (1x / 2x / 5x) を掛けて決める。
 */
export function useDemoDriver(): void {
  const mode = useAppStore((state) => state.mode);
  const isDemoMode = useAppStore((state) => state.isDemoMode);
  const isDemoPaused = useAppStore((state) => state.isDemoPaused);
  const hasArrived = useAppStore((state) => state.hasArrived);
  const travelMode = useAppStore((state) => state.travelMode);
  const route = useSelectedRoute();

  const isRunning = mode === 'navigating' && isDemoMode;

  const cumulative = useMemo(() => {
    if (!route) return [];
    return cumulativeDistances(route.geometry.coordinates);
  }, [route]);

  /** ルート始点から疑似現在地までの距離 (m)。 */
  const distanceAlongRef = useRef(0);

  /** 位置情報ストアへ最後に反映した疑似速度 (m/s)。 */
  const publishedSpeedRef = useRef<number | null>(null);

  /**
   * 疑似速度を位置情報ストアへ反映する。
   *
   * 値は同じものしか書き込まない (フレームごとに store を更新しないため)。
   */
  const publishSpeed = useCallback((speedMps: number | null) => {
    if (publishedSpeedRef.current === speedMps) return;
    publishedSpeedRef.current = speedMps;
    useLocationStore.getState().setDemoSpeedMps(speedMps);
  }, []);

  /** 疑似現在地をポリライン上の指定位置へ移動する。 */
  const moveTo = useCallback(
    (distanceAlong: number) => {
      if (!route) return;
      const coords = route.geometry.coordinates;
      if (coords.length < 2) return;

      const point = positionAtDistanceAlong(coords, cumulative, distanceAlong);
      if (!point) return;

      const location = useLocationStore.getState();
      // 疑似位置は実測位置とは別のフィールドに置く。
      location.setDemoPosition(point.coordinate);
      location.setHeading(point.bearing);
    },
    [route, cumulative],
  );

  /**
   * デモ走行の開始時 (またはルートが差し替わったとき) に、
   * 現在地からルート上への位置を計算して疑似現在地を置き直す。
   */
  useEffect(() => {
    if (!isRunning || !route) return;

    const coords = route.geometry.coordinates;
    if (coords.length < 2) return;

    const store = useLocationStore.getState();

    /**
     * 出発点の基準にする位置。
     *
     * デモ開始直後のときは実測の現在地を使う。
     * 走行中にルートが差し替わったとき (リルートなど) は、
     * 疑似現在地の位置を新しいルートへ射影する。
     * (実測位置で射影すると、ルートが入れ替わった途中にデモが
     *  最初から吹っ飛んでしまう)
     */
    const base = store.demoPosition ?? store.position;
    // 出発地を現在地以外に設定しているときは、ルートの始点
    // (= 選択した出発地) からプレビュー走行を始める。
    const customOrigin = useAppStore.getState().origin != null;
    const startDistance = customOrigin
      ? 0
      : base
        ? projectOntoPolyline(coords, cumulative, base).distanceAlong
        : 0;

    distanceAlongRef.current = startDistance;
    moveTo(startDistance);
    // 取得元はデモのままにする (実測の GPS 更新で上書きしない)。
    store.setPositionSource('demo');
  }, [isRunning, route, cumulative, moveTo]);

  /**
   * 疑似現在地を滑らかに前進させる。
   *
   * `requestAnimationFrame` のループでフレームごとに「経過時間 × 速度」だけ
   * 進む。位置はポリライン上の距離から求めるので、頂点と頂点の間でも
   * 滑らかに移動する (コマ送りのガタつきが起きない)。
   */
  useEffect(() => {
    if (!isRunning || !route || isDemoPaused || hasArrived) return;
    if (route.geometry.coordinates.length < 2) return;

    const total = cumulative[cumulative.length - 1];
    if (total <= 0) return;

    let frame = 0;
    let lastTime = 0;
    let lastEmit = 0;

    const tick = (timestamp: number) => {
      if (lastTime === 0) {
        // 最初のフレームは時間差を求められないので、ここでは進めない。
        lastTime = timestamp;
        frame = requestAnimationFrame(tick);
        return;
      }

      // 画面が裏に回されたなどで大きな時間差が出ても、
      // 一度に飛び跳ねないよう 1 フレームあたりの進み幅に上限を設ける。
      const elapsed = Math.min((timestamp - lastTime) / 1000, 0.25);
      lastTime = timestamp;

      // 速度倍率は設定画面から選べるので、その都度読み直す。
      const speedMultiplier = useSettingsStore.getState().settings.demoSpeed;
      // 移動手段ごとの基準速度 (km/h) に倍率を掛けた値 (m/s)。
      const speedMps = demoSpeedMps(travelMode, speedMultiplier);
      publishSpeed(speedMps);

      const next = Math.min(total, distanceAlongRef.current + speedMps * elapsed);
      distanceAlongRef.current = next;

      // 描画の更新間隔は DEMO_FRAME_MS (約 30fps)。
      if (timestamp - lastEmit >= DEMO_FRAME_MS) {
        lastEmit = timestamp;
        moveTo(next);
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isRunning, route, cumulative, isDemoPaused, hasArrived, moveTo, travelMode, publishSpeed]);

  /**
   * 止まっているあいだ (一時停止・到着・ナビ終了) は速度を 0 として扱う。
   *
   * スピードメーターは 0.0 km/h を表示する。
   */
  useEffect(() => {
    if (!isRunning || isDemoPaused || hasArrived) {
      publishSpeed(0);
    }
  }, [isRunning, isDemoPaused, hasArrived, publishSpeed]);

  /**
   * デモ走行を解除したときは疑似位置を破棄して、
   * 実測の GPS 位置へ戻す。
   *
   * (破棄すると地図の現在地マーカーとカメラはそのまま実測位置へ戻る)
   */
  const wasDemoRef = useRef(false);
  useEffect(() => {
    if (!wasDemoRef.current && isDemoMode) {
      // デモ走行の開始前に、実走のサイコン計測値を退避する。
      // (デモ分の距離・時間・速度が実走の値へ混ざらないようにする。
      //  退避後は 0 から計測し、デモが終わったら元へ戻す)
      useCycleStore.getState().stashForDemo();
    }
    if (wasDemoRef.current && !isDemoMode) {
      // デモ走行の分を完全に破棄して、退避した実走の値へ戻す。
      useCycleStore.getState().restoreFromDemo();
      clearDemoPosition();
      // 書き込んだ速度も破棄する (次回のデモ開始で貼り付かないように)。
      publishedSpeedRef.current = null;

      const location = useLocationStore.getState();
      // 方位もコンパスの値へ戻す (次の GPS 更新で方位を入れ直す)。
      location.setHeading(null);
      location.setPositionSource(
        location.position == null
          ? 'none'
          : location.watching
            ? 'watch'
            : 'current',
      );
    }
    wasDemoRef.current = isDemoMode;
  }, [isDemoMode]);
}
