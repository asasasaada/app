import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import {
  getRidePermissionStateAsync,
  restoreRideState,
  startRideMonitoring,
  stopRideMonitoring,
  subscribeRideState,
} from '../services/rideRecording';
import { loadRideIndex } from '../services/rideStorage';
import { useRideStore } from '../store/useRideStore';
import { useSettingsStore } from '../store/useSettingsStore';
import type { RideRecorderState } from '../utils/rideRecorder';

/** レコーダの状態を、画面に出す進捗へ変換する。 */
function toProgress(state: RideRecorderState) {
  return {
    recording: state.recording,
    startedAt: state.ride?.startedAt ?? null,
    distanceMeters: state.ride?.distanceMeters ?? 0,
    maxSpeedKmh: state.ride?.maxSpeedKmh ?? 0,
    elevationGainMeters: state.ride?.elevationGainMeters ?? 0,
    lowSpeedStartTime: state.lowSpeedStartTime,
  };
}

/**
 * 自動走行レコーディングの実行を画面へ 実行するフック。
 *
 * - 保存済みの走行記録一覧を読み込む
 * - 記録状態の変化を購読してバッジの表示を更新する
 * - 設定で ON/OFF を切り替えたらバックグラウンド監視を開始・停止する
 * - バックグラウンド権限を「常に許可」にしたあと、復帰時に確かめ直す
 */
export function useRideRecording(): void {
  const autoRideRecording = useSettingsStore((state) => state.settings.autoRideRecording);
  const settingsHydrated = useSettingsStore((state) => state.hydrated);
  const setProgress = useRideStore((state) => state.setProgress);
  const setRides = useRideStore((state) => state.setRides);

  // 保存済みの走行記録一覧を読み込む。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rides = await loadRideIndex();
        if (cancelled) return;
        setRides(rides);
      } catch {
        // 読み込めないときは空のままにする。
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setRides]);

  // 記録状態の変化を購読する。
  //
  // 記録が終わった (& 止まった) ときは、保存済みの一覧を更新する。
  const wasRecordingRef = useRef(false);
  useEffect(() => {
    const unsubscribe = subscribeRideState((state) => {
      setProgress(toProgress(state));
      const wasRecording = wasRecordingRef.current;
      wasRecordingRef.current = state.recording;
      if (!wasRecording || state.recording) return;
      void (async () => {
        try {
          const rides = await loadRideIndex();
          setRides(rides);
        } catch {
          // 読み込めないときは前のままにする。
        }
      })();
    });
    return unsubscribe;
  }, [setProgress, setRides]);

  // アプリを開き直したあとに保存済みの記録を復元する。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const state = await restoreRideState();
      if (cancelled) return;
      setProgress(toProgress(state));
    })();
    return () => {
      cancelled = true;
    };
  }, [setProgress]);

  // 設定が ON のあいだはバックグラウンドで位置情報を監視する。
  useEffect(() => {
    if (!settingsHydrated) return;
    if (autoRideRecording) {
      void startRideMonitoring();
    } else {
      void stopRideMonitoring();
    }
  }, [autoRideRecording, settingsHydrated]);

  // アプリが前面に戻ったときにバックグラウンド権限を確認し直す。
  //
  // Android 11 以降はバックグラウンド権限の要求でシステムの設定画面が開くため、
  // ユーザーが「常に許可」を選んだことはここでは分からない。
  // 復帰のたびに確かめ直して、監視の開始・停止を切り替える。
  useEffect(() => {
    if (!settingsHydrated || !autoRideRecording) return;
    const handleChange = (next: string): void => {
      if (next !== 'active') return;
      void (async () => {
        const permission = await getRidePermissionStateAsync();
        if (permission === 'background' || permission === 'foreground') {
          await startRideMonitoring();
        } else {
          await stopRideMonitoring();
        }
      })();
    };
    const subscription = AppState.addEventListener('change', handleChange);
    return () => subscription.remove();
  }, [autoRideRecording, settingsHydrated]);
}
