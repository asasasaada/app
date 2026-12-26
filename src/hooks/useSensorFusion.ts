import { useEffect } from 'react';
import { startSensorFusion, stopSensorFusion } from '../services/sensorFusion';
import { useAppStore } from '../store/useAppStore';
import { useRideStore } from '../store/useRideStore';

/**
 * センサー融合エンジンの起動・停止をアプリの状態へ連動させる。
 *
 * **ナビ走行中または自動レコーディング中だけ**購読を開始し、
 * それ以外では完全に停止する (購読ゼロ = バッテリー消費ゼロ)。
 * App ルートで 1 回だけ呼ぶ。
 */
export function useSensorFusionLifecycle(): void {
  const mode = useAppStore((state) => state.mode);
  const recording = useRideStore((state) => state.progress.recording);

  useEffect(() => {
    const active = mode === 'navigating' || recording;
    if (active) {
      startSensorFusion();
    } else {
      stopSensorFusion();
    }
    return () => {
      // アンマウント時は確実に止める (二重停止は無視される)。
      stopSensorFusion();
    };
  }, [mode, recording]);
}
