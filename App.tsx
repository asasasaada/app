import React, { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useLocationWatcher } from './src/hooks/useLocationWatcher';
import { useMediaPlaybackSync } from './src/store/useMediaPlaybackStore';
import { useRideRecording } from './src/hooks/useRideRecording';
import { useScreenBrightness } from './src/hooks/useScreenBrightness';
import { useSensorFusionLifecycle } from './src/hooks/useSensorFusion';
import { MapScreen } from './src/screens/MapScreen';
import { usePlacesStore } from './src/store/usePlacesStore';
import { useSettingsStore } from './src/store/useSettingsStore';
import { ensurePersonalEtaProfileLoaded } from './src/services/personalEtaEngine';

// バックグラウンドの位置情報タスクはアプリの起動時に登録する。
// (TaskManager.defineTask はトップレベルで呼ぶ必要があるため)
import './src/services/rideBackgroundTask';

export default function App(): React.JSX.Element {
  useLocationWatcher();
  // 自動走行レコーディングの状態を画面へ反映する。
  useRideRecording();
  // センサー融合 (デッドレコニング・勾配・路面スコア) は
  // ナビ走行中 / 自動レコーディング中だけ起動する。
  useSensorFusionLifecycle();
  // ナビ中の画面輝度と省電力モードを制御する。
  useScreenBrightness();
  // 外部メディアアプリ (Spotify など) の再生状態を同期し続ける。
  useMediaPlaybackSync();

  // お気に入り・履歴・自宅/職場とアプリ設定を永続ストレージから読み込む。
  useEffect(() => {
    void usePlacesStore.getState().hydrate();
    void useSettingsStore.getState().hydrate();
    // パーソナル ETA (脚力学習): 既存の走行ログからのバックフィル学習を
    // 起動時に 1 回だけ走らせる (未学習のときだけ。裏で静かに完了する)。
    void ensurePersonalEtaProfileLoaded();
  }, []);

  return (
    <SafeAreaProvider>
      <MapScreen />
    </SafeAreaProvider>
  );
}
