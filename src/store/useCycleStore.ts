import { create } from 'zustand';

/**
 * オートポーズ (自動一時停止) の速度しきい値 (km/h)。
 *
 * これ未満の速度が続いたら「停車中」とみなし、
 * 走行時間 (Moving Time) と距離のカウントを止める。
 * (信号待ちで平均速度が下がり続けるのを防ぐ)
 */
export const AUTO_PAUSE_SPEED_KMH = 3.0;

/**
 * 自転車用スピードメーター (サイクルコンピュータ) の計測値。
 */
interface CycleStats {
  /** 現在速度 (km/h)。 */
  currentSpeedKmh: number;
  /** 最高速度 (km/h)。 */
  maxSpeedKmh: number;
  /** 走行距離 (m)。 */
  distanceMeters: number;
  /** 走行時間 (ms)。止まっている時間も含む。 */
  elapsedMs: number;
  /** 移動中の時間 (ms)。平均速度の母数にする。 */
  movingMs: number;
  /** 現在標高 (m)。気圧計が無い端末では null。 */
  altitudeMeters: number | null;
  /** 獲得標高 (m)。 */
  elevationGainMeters: number;
}

/** 1 回の更新で増えた分。 */
interface CycleSample {
  /** 現在速度 (km/h)。 */
  speedKmh: number;
  /** 増えた走行距離 (m)。 */
  distanceMeters: number;
  /** 増えた移動時間 (ms)。 */
  movingMs: number;
  /** 増えた経過時間 (ms)。 */
  elapsedMs: number;
}

interface CycleStore extends CycleStats {
  /**
   * オートポーズ中か (現在速度が `AUTO_PAUSE_SPEED_KMH` 未満)。
   *
   * オートポーズ中は走行時間 (Moving Time) と距離を積算しない。
   */
  autoPaused: boolean;
  /**
   * デモ走行のあいだ退避した実走の計測値。
   *
   * デモ走行に入るとき `stashForDemo()` が退避し、デモが終わったら
   * `restoreFromDemo()` が元へ戻す (デモ分の加算を完全破棄する)。
   */
  demoStash: CycleStats | null;
  /**
   * リセットのたびに増える。
   *
   * 計測するフック (useCycleComputer) はこの値の変化を見て、
   * 内部の基準位置や積算途中の値も一緒にリセットする。
   */
  resetToken: number;
  /** 1 回分の計測結果をまとめて反映する。 */
  applySample: (sample: CycleSample) => void;
  /** 現在標高を設定する。 */
  setAltitude: (meters: number | null) => void;
  /** 獲得標高を加算する。 */
  addElevationGain: (meters: number) => void;
  /** 実走の計測値を退避して 0 から計測し直す (デモ走行開始時)。 */
  stashForDemo: () => void;
  /** 退避した実走の計測値へ戻す (デモ走行終了時。デモ分は破棄)。 */
  restoreFromDemo: () => void;
  /** 計測値をすべて 0 へ戻す。 */
  reset: () => void;
}

export const useCycleStore = create<CycleStore>((set) => ({
  currentSpeedKmh: 0,
  maxSpeedKmh: 0,
  distanceMeters: 0,
  elapsedMs: 0,
  movingMs: 0,
  altitudeMeters: null,
  elevationGainMeters: 0,
  autoPaused: true,
  demoStash: null,
  resetToken: 0,

  applySample: ({ speedKmh, distanceMeters, movingMs, elapsedMs }) =>
    set((state) => ({
      currentSpeedKmh: speedKmh,
      maxSpeedKmh: Math.max(state.maxSpeedKmh, speedKmh),
      distanceMeters: state.distanceMeters + distanceMeters,
      movingMs: state.movingMs + movingMs,
      elapsedMs: state.elapsedMs + elapsedMs,
      // 現在速度がしきい値未満ならオートポーズ (停車中) 扱い。
      autoPaused: speedKmh < AUTO_PAUSE_SPEED_KMH,
    })),

  setAltitude: (altitudeMeters) => set({ altitudeMeters }),

  addElevationGain: (meters) =>
    set((state) => ({ elevationGainMeters: state.elevationGainMeters + meters })),

  stashForDemo: () =>
    set((state) => {
      // デモ走行の前に実走の計測値を退避し、表示は 0 から始める。
      // (デモ分の距離・速度・時間が実走の値へ混ざらないようにする)
      if (state.demoStash != null) return state;
      return {
        demoStash: {
          currentSpeedKmh: state.currentSpeedKmh,
          maxSpeedKmh: state.maxSpeedKmh,
          distanceMeters: state.distanceMeters,
          elapsedMs: state.elapsedMs,
          movingMs: state.movingMs,
          altitudeMeters: state.altitudeMeters,
          elevationGainMeters: state.elevationGainMeters,
        },
        currentSpeedKmh: 0,
        maxSpeedKmh: 0,
        distanceMeters: 0,
        elapsedMs: 0,
        movingMs: 0,
        elevationGainMeters: 0,
        autoPaused: true,
      };
    }),

  restoreFromDemo: () =>
    set((state) => {
      // デモ走行の分は捨てて、退避していた実走の値へ戻す。
      const stash = state.demoStash;
      if (stash == null) return state;
      return {
        ...stash,
        demoStash: null,
      };
    }),

  reset: () =>
    set((state) => ({
      currentSpeedKmh: 0,
      maxSpeedKmh: 0,
      distanceMeters: 0,
      elapsedMs: 0,
      movingMs: 0,
      elevationGainMeters: 0,
      autoPaused: true,
      demoStash: null,
      resetToken: state.resetToken + 1,
    })),
}));
