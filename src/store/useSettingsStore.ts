import { create } from 'zustand';
import { DEMO_SPEEDS, type DemoSpeed } from '../config';
import { loadSettings, saveSettings } from '../services/storage';
import type { AppSettings, TravelMode } from '../types';

interface SettingsStore {
  /** アプリの設定。 */
  settings: AppSettings;
  /** 保存済みの設定の読み込みが終わったか。 */
  hydrated: boolean;

  /** 保存済みの設定を読み込む。 */
  hydrate: () => Promise<void>;
  /** 設定を書き換えて保存する。 */
  update: (patch: Partial<AppSettings>) => void;
  /** デモ走行の速度を変える。 */
  setDemoSpeed: (speed: DemoSpeed) => void;
  /** 音声ガイドのミュートを切り替える。 */
  toggleVoiceMute: () => void;
  /** 歩道・自転車道の強調表示を切り替える。 */
  toggleShowSidewalks: () => void;
}

/** 設定の初期値。 */
const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  defaultTravelMode: 'cycling',
  // 巡航ペースは「ふつう (15 km/h)」を既定にする。
  cyclingPace: 'normal',
  // 歩道・自転車道の強調表示は既定で ON (自転車の安全性の確認用)。
  showSidewalks: true,
  // 3D 建物表示は既定で OFF (GPU 負荷を抑えた軽量 2D を既定にする)。
  showBuildings3D: false,
  // 3D 地形起伏・太陽影は既定で ON (重い端末では設定で OFF にできる)。
  showTerrain3D: true,
  demoSpeed: 1,
  voiceMuted: false,
  preventScreenSleep: false,
  showMediaControls: true,
  showPipButton: true,
  autoRideRecording: false,
  autoBrightness: false,
  speedMeterLocked: false,
  speedMeterOffset: null,
  // 実走平均速度ベースの ETA は既定で OFF (従来のモデルを使う)。
  realRideEta: false,
  // Liquid Glass デザインは試験的機能のため既定で OFF。
  liquidGlassDesign: false,
};

const TRAVEL_MODES: TravelMode[] = ['driving', 'walking', 'cycling'];

/**
 * 保存済みの設定を既定値と突き合わせて修復する。
 *
 * ストレージの中身は壊れている可能性があるため、
 * 列挙値や数値の型を確認してから使う。
 */
function sanitizeSettings(loaded: Partial<AppSettings> | null): AppSettings {
  if (!loaded) return DEFAULT_SETTINGS;

  const theme =
    loaded.theme === 'light' || loaded.theme === 'dark' || loaded.theme === 'system'
      ? loaded.theme
      : DEFAULT_SETTINGS.theme;

  const defaultTravelMode =
    loaded.defaultTravelMode && TRAVEL_MODES.includes(loaded.defaultTravelMode)
      ? loaded.defaultTravelMode
      : DEFAULT_SETTINGS.defaultTravelMode;

  // 巡航ペースは保存済み値が有効なときだけ採用する (旧データとの互換)。
  const cyclingPace =
    loaded.cyclingPace === 'slow' ||
    loaded.cyclingPace === 'normal' ||
    loaded.cyclingPace === 'fast'
      ? loaded.cyclingPace
      : DEFAULT_SETTINGS.cyclingPace;

  const demoSpeed = DEMO_SPEEDS.includes(loaded.demoSpeed as DemoSpeed)
    ? (loaded.demoSpeed as DemoSpeed)
    : DEFAULT_SETTINGS.demoSpeed;

  return {
    theme,
    defaultTravelMode,
    cyclingPace,
    showSidewalks:
      typeof loaded.showSidewalks === 'boolean'
        ? loaded.showSidewalks
        : DEFAULT_SETTINGS.showSidewalks,
    showBuildings3D:
      typeof loaded.showBuildings3D === 'boolean'
        ? loaded.showBuildings3D
        : DEFAULT_SETTINGS.showBuildings3D,
    showTerrain3D:
      typeof loaded.showTerrain3D === 'boolean'
        ? loaded.showTerrain3D
        : DEFAULT_SETTINGS.showTerrain3D,
    demoSpeed,
    voiceMuted:
      typeof loaded.voiceMuted === 'boolean'
        ? loaded.voiceMuted
        : DEFAULT_SETTINGS.voiceMuted,
    preventScreenSleep:
      typeof loaded.preventScreenSleep === 'boolean'
        ? loaded.preventScreenSleep
        : DEFAULT_SETTINGS.preventScreenSleep,
    showMediaControls:
      typeof loaded.showMediaControls === 'boolean'
        ? loaded.showMediaControls
        : DEFAULT_SETTINGS.showMediaControls,
    showPipButton:
      typeof loaded.showPipButton === 'boolean'
        ? loaded.showPipButton
        : DEFAULT_SETTINGS.showPipButton,
    autoRideRecording:
      typeof loaded.autoRideRecording === 'boolean'
        ? loaded.autoRideRecording
        : DEFAULT_SETTINGS.autoRideRecording,
    autoBrightness:
      typeof loaded.autoBrightness === 'boolean'
        ? loaded.autoBrightness
        : DEFAULT_SETTINGS.autoBrightness,
    speedMeterLocked:
      typeof loaded.speedMeterLocked === 'boolean'
        ? loaded.speedMeterLocked
        : DEFAULT_SETTINGS.speedMeterLocked,
    speedMeterOffset: sanitizeSpeedMeterOffset(loaded.speedMeterOffset),
    realRideEta:
      typeof loaded.realRideEta === 'boolean'
        ? loaded.realRideEta
        : DEFAULT_SETTINGS.realRideEta,
    liquidGlassDesign:
      typeof loaded.liquidGlassDesign === 'boolean'
        ? loaded.liquidGlassDesign
        : DEFAULT_SETTINGS.liquidGlassDesign,
  };
}

/** サイコンの保存位置を検証する。壊れていれば既定 (null) へ戻す。 */
function sanitizeSpeedMeterOffset(
  loaded: AppSettings['speedMeterOffset'] | undefined,
): AppSettings['speedMeterOffset'] {
  if (
    loaded &&
    typeof loaded === 'object' &&
    Number.isFinite(loaded.x) &&
    Number.isFinite(loaded.y) &&
    loaded.x >= 0 &&
    loaded.y >= 0
  ) {
    return { x: loaded.x, y: loaded.y };
  }
  return null;
}

/**
 * アプリ設定のストア。
 *
 * 値は `AsyncStorage` へ保存するので、
 * ビルドし直さなくてもいまの APK のまま設定が引き継がれる。
 */
export const useSettingsStore = create<SettingsStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hydrated: false,

  hydrate: async () => {
    const loaded = await loadSettings();
    set({ settings: sanitizeSettings(loaded), hydrated: true });
  },

  update: (patch) => {
    const settings = sanitizeSettings({ ...get().settings, ...patch });
    set({ settings });
    void saveSettings(settings);
  },

  setDemoSpeed: (speed) => {
    get().update({ demoSpeed: speed });
  },

  toggleVoiceMute: () => {
    const { settings } = get();
    get().update({ voiceMuted: !settings.voiceMuted });
  },
  toggleShowSidewalks: () => {
    const { settings } = get();
    get().update({ showSidewalks: !settings.showSidewalks });
  },
}));
