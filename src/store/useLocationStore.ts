import { create } from 'zustand';
import type { Coordinate } from '../types';

type LocationPermissionState = 'unknown' | 'granted' | 'denied';

/**
 * 位置情報の取得段階。デバッグ表示とエラー表示の判定に使う。
 *
 * - idle              : まだ何も開始していない
 * - requesting        : 権限をリクエスト中
 * - acquiring         : 位置を確定中 (キャッシュ / 1 回限りの取得)
 * - live              : 継続監視中
 * - denied            : 権限が拒否された
 * - error             : 取得に失敗した
 */
export type LocationPhase = 'idle' | 'requesting' | 'acquiring' | 'live' | 'denied' | 'error';

/**
 * 現在地を採用した経路。
 *
 * `demo` はデモ走行モードの疑似位置。
 * (実測の GPS 位置ではないことをデバッグ表示で明示する)
 *
 * `fallback` は Web 版で位置取得に失敗したときの静かな代替座標
 * (localStorage の前回位置 or 高知市周辺の既定座標)。
 */
export type PositionSource =
  | 'none'
  | 'lastKnown'
  | 'current'
  | 'watch'
  | 'demo'
  | 'fallback';

interface LocationStore {
  permission: LocationPermissionState;
  position: Coordinate | null;
  /**
   * デモ走行の疑似位置。
   *
   * 実測の GPS 位置 (`position`) とは別のフィールドに持つ。
   * こうすることで、デモ走行を解除しても実測位置が残り、
   * そのまま現在地へ戻れる。
   */
  demoPosition: Coordinate | null;
  /**
   * デモ走行の疑似速度 (m/s)。
   *
   * `demoPosition` を動かす `useDemoDriver` が計算した速度をそのまま保持する。
   * スピードメーターは位置の変化から速度を推定せず、この値を使うので
   * 表示と実際の移動がずれない。
   */
  demoSpeedMps: number | null;
  /** 水平精度の半径 (m)。 */
  accuracy: number | null;
  /**
   * 測位の標高 (m)。端末・測位方法によっては null
   * (そのときはサイコンの標高表示が気圧計・ルート標高へフォールバックする)。
   */
  altitude: number | null;
  /** 進行速度 (m/s)。 */
  speed: number | null;
  /** 進行方向 (degrees, 0 = 北)。コンパス値が無い場合は位置情報から推定する。 */
  heading: number | null;
  /** 最終更新時刻 (epoch ms)。 */
  updatedAt: number | null;
  error: string | null;

  /** 現在の取得段階。 */
  phase: LocationPhase;
  /** 取得段階の説明文 (画面表示用)。 */
  detail: string | null;
  /** 現在地を採用した経路。 */
  positionSource: PositionSource;
  /** キャッシュ位置 (lastKnown) の古さ (ms)。 */
  lastKnownAgeMs: number | null;
  /** 継続監視が動作中か。 */
  watching: boolean;

  setPermission: (permission: LocationPermissionState) => void;
  setPosition: (
    position: Coordinate,
    accuracy: number | null,
    speed: number | null,
    /** 測位時刻 (epoch ms)。未指定なら現在時刻。 */
    timestamp?: number | null,
    /** 測位の標高 (m)。取得できないときは null。 */
    altitude?: number | null,
  ) => void;
  setHeading: (heading: number | null) => void;
  setError: (error: string | null) => void;
  setPhase: (phase: LocationPhase, detail?: string | null) => void;
  setPositionSource: (source: PositionSource) => void;
  setLastKnownAgeMs: (ageMs: number | null) => void;
  setWatching: (watching: boolean) => void;
  /** デモ走行の疑似位置を設定する。null で破棄する。 */
  setDemoPosition: (demoPosition: Coordinate | null) => void;
  /** デモ走行の疑似速度 (m/s) を設定する。null で破棄する。 */
  setDemoSpeedMps: (demoSpeedMps: number | null) => void;
  reset: () => void;
}

/**
 * アプリ起動後に 1 回でも観測した座標のモジュール内キャッシュ。
 *
 * `reset()` でストアの `position` が null に戻っても消さない。
 * ルート計算 (useRoutePlanner) が「現在地がまだ 1 度も取れていない」
 * 状態で永久に待ち続けるのを防ぐ緊急フォールバックに使う
 * (v2.1.3: 経路選択後のフリーズ対策)。
 */
let lastSeenCoordinate: Coordinate | null = null;

/**
 * 最後に観測した座標を返す (未観測なら null)。
 *
 * ストア購読ではないため React の再レンダリングは起きない。
 * ルート取得を開始する瞬間の 1 回だけ読む用途専用。
 */
export function getLastSeenCoordinate(): Coordinate | null {
  return lastSeenCoordinate;
}

export const useLocationStore = create<LocationStore>((set) => ({
  permission: 'unknown',
  position: null,
  demoPosition: null,
  demoSpeedMps: null,
  accuracy: null,
  altitude: null,
  speed: null,
  heading: null,
  updatedAt: null,
  error: null,

  phase: 'idle',
  detail: null,
  positionSource: 'none',
  lastKnownAgeMs: null,
  watching: false,

  setPermission: (permission) => set({ permission }),
  setPosition: (position, accuracy, speed, timestamp, altitude) => {
    // モジュール内キャッシュへも記録する (reset 後の緊急フォールバック用)。
    lastSeenCoordinate = position;
    set({
      position,
      accuracy,
      speed,
      altitude: altitude ?? null,
      updatedAt: timestamp ?? Date.now(),
      error: null,
    });
  },
  setHeading: (heading) => set({ heading }),
  setError: (error) => set({ error }),
  setPhase: (phase, detail) => set({ phase, detail: detail ?? null }),
  setPositionSource: (positionSource) => set({ positionSource }),
  setLastKnownAgeMs: (lastKnownAgeMs) => set({ lastKnownAgeMs }),
  setWatching: (watching) => set({ watching }),
  setDemoPosition: (demoPosition) => set({ demoPosition }),
  setDemoSpeedMps: (demoSpeedMps) => set({ demoSpeedMps }),
  reset: () =>
    set({
      position: null,
      demoPosition: null,
      demoSpeedMps: null,
      accuracy: null,
      altitude: null,
      speed: null,
      heading: null,
      updatedAt: null,
      phase: 'idle',
      detail: null,
      positionSource: 'none',
      lastKnownAgeMs: null,
      watching: false,
    }),
}));

/**
 * デモ走行の疑似位置を破棄する。
 *
 * 破棄すると画面は実測の GPS 位置 (`position`) へ戻る。
 */
export function clearDemoPosition(): void {
  useLocationStore.setState({ demoPosition: null, demoSpeedMps: null });
}
