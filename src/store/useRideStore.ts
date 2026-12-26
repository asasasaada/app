import { create } from 'zustand';
import type { RideLog, RideProgress, RideSummary } from '../types';

interface RideStore {
  /* --- 記録中の走行 --- */
  /** 走行記録の進捗 (バッジ表示用)。 */
  progress: RideProgress;

  /* --- 保存済みの走行記録 --- */
  /** 走行記録のメタ情報一覧 (新しい順)。 */
  rides: RideSummary[];
  /** いま開いている走行記録の本体 (座標トラックを含む)。 */
  selectedRide: RideLog | null;
  /** 走行記録の一覧を読み込み中か。 */
  loading: boolean;

  /** 記録中の進捗を更新する。 */
  setProgress: (progress: RideProgress) => void;
  /** 保存済みの走行記録一覧を設定する。 */
  setRides: (rides: RideSummary[]) => void;
  /** いま開いている走行記録を設定する (null で閉じる)。 */
  setSelectedRide: (ride: RideLog | null) => void;
  /** 読み込み中フラグを立てる。 */
  setLoading: (loading: boolean) => void;
}

/** 記録中ではないときの進捗。 */
const IDLE_PROGRESS: RideProgress = {
  recording: false,
  startedAt: null,
  distanceMeters: 0,
  maxSpeedKmh: 0,
  elevationGainMeters: 0,
  lowSpeedStartTime: null,
};

/**
 * 走行記録のストア。
 *
 * 実際の判定は `rideRecording` サービスがバックグラウンドで行い、
 * ここでは「画面に出す情報」だけを保持する。
 */
export const useRideStore = create<RideStore>((set) => ({
  progress: IDLE_PROGRESS,

  rides: [],
  selectedRide: null,
  loading: false,

  setProgress: (progress) => set({ progress }),
  setRides: (rides) => set({ rides }),
  setSelectedRide: (selectedRide) => set({ selectedRide }),
  setLoading: (loading) => set({ loading }),
}));
