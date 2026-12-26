import type { VoiceKey } from '../assets/voiceAssets';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';

/**
 * カーナビ音声の再生 (Web 版)。
 *
 * ネイティブ版 (`voice.ts`) は `expo-audio` で録音済みの .ogg を鳴らすが、
 * Web では代わりにブラウザ標準の `window.speechSynthesis` で
 * 同じ文面を日本語音声で読み上げる。
 *
 * - キューの動作 (優先度・待機 1 枠・中断) はネイティブ版と同じ。
 * - 音声キーごとの文面は `VOICE_TEXTS` に対応表として持つ。
 * - `speechSynthesis` が無い環境 (古いブラウザ等) では何も鳴らさず、
 *   コンソールへ一度だけ警告を出す。
 *
 * Metro はプラットフォーム拡張子により、Web ではこのファイルを
 * `voice` として解決する (Android では `voice.ts` のまま = 無変更)。
 */

/** 1 つの音声の再生が終わるまでの上限 (ms)。ネイティブ版と同じ保険。 */
const MAX_PLAYBACK_MS = 15_000;

/** 再生待ちのフレーム (グループ) の最大数。ネイティブ版と同じ。 */
const MAX_PENDING_GROUPS = 1;

/**
 * 緊急度の高い音声 (直前案内・到着・リルート)。
 * ネイティブ版と同じリスト。
 */
const URGENT_VOICE_KEYS: readonly VoiceKey[] = [
  'finish',
  'turn_right',
  'turn_left',
  'keep_right',
  'keep_left',
  'go_straight',
  'u_turn',
  'exit_right',
  'exit_left',
  'roundabout_1',
  'roundabout_2',
  'roundabout_3',
  'roundabout_4',
  'roundabout_5',
  'roundabout_6',
  'recomputing',
];

/**
 * 音声キーごとの読み上げ文面。
 *
 * 録音音声 (`assets/sounds/japanese_panasonic3/*.ogg`) と同じ内容を
 * 日本語で書き起こしたもの。`and_then_*` / `compound_*` は
 * 「その先、〜」/「〜、その先〜」の複合文面にしてある。
 */
const VOICE_TEXTS: Record<VoiceKey, string> = {
  /* 開始・終了・再検索 */
  start: 'ルート案内を開始します',
  finish: '目的地付近です。案内を終了します',
  recomputing: '現在位置からルートを再探索しています',
  exit_now: '出口です。まもなく出口です',
  speed_signal: '速度規制の信号があります',
  speed_warning: '速度超過です。減速してください',

  /* 事前予告 */
  prepare_turn_right: 'この先、信号を右折です',
  prepare_turn_left: 'この先、信号を左折です',
  prepare_exit_right: 'この先、右方面の出口です',
  prepare_exit_left: 'この先、左方面の出口です',

  /* 実行指示 */
  turn_right: '右折です',
  turn_left: '左折です',
  keep_right: 'そのまま右方向に進んでください',
  keep_left: 'そのまま左方向に進んでください',
  go_straight: 'この先、直進です',
  u_turn: 'Uターンです',
  exit_right: '右方面の出口です',
  exit_left: '左方面の出口です',

  /* 連続案内 */
  and_then_turn_right: 'その先、右折です',
  and_then_turn_left: 'その先、左折です',
  and_then_keep_right: 'その先、右方向へ進んでください',
  and_then_keep_left: 'その先、左方向へ進んでください',
  and_then_go_straight: 'その先、直進です',
  and_then_exit_right: 'その先、右方面の出口です',
  and_then_exit_left: 'その先、左方面の出口です',

  /* 複合・環状交差点 */
  compound_turn_right: '右折です。その先、右折です',
  compound_turn_left: '左折です。その先、左折です',
  compound_keep_right: '右方向に進んでください。その先、右方向です',
  compound_keep_left: '左方向に進んでください。その先、左方向です',
  compound_go_straight: '直進です。その先、直進です',
  compound_exit_right: '右方面の出口です。その先、右方面の出口です',
  compound_exit_left: '左方面の出口です。その先、左方面の出口です',
  roundabout_1: '1 本目の出口を直進してください',
  roundabout_2: '2 本目の出口を右方向です',
  roundabout_3: '3 本目の出口を右方向です',
  roundabout_4: '4 本目の出口を右方向です',
  roundabout_5: '5 本目の出口を右方向です',
  roundabout_6: '6 本目の出口を右方向です',
};

/** 音声の優先度 (ネイティブ版と同じ)。 */
function voicePriority(key: VoiceKey): number {
  if (key === 'finish') return 3;
  if (URGENT_VOICE_KEYS.includes(key)) return 2;
  if (key.startsWith('and_then_') || key === 'start') return 1;
  return 0;
}

/** 再生待ちのフレーム (グループ)。各グループは連続して読み上げる。 */
let queue: VoiceKey[][] = [];

/** 現在読み上げ中の utterance を止めるための印。 */
let generation = 0;

/** キューの再生ループが動いているかどうか。 */
let draining = false;

/** 保険タイマー。 */
let watchdog: ReturnType<typeof setTimeout> | null = null;

/** speechSynthesis が使えるかどうか (一度だけ判定して使い回す)。 */
let speechAvailable: boolean | null = null;

function clearWatchdog(): void {
  if (watchdog != null) {
    clearTimeout(watchdog);
    watchdog = null;
  }
}

/** ミュートされているかどうか。 */
export function isVoiceMuted(): boolean {
  return useSettingsStore.getState().settings.voiceMuted;
}

/**
 * いま音声を鳴らしてよい状態かどうか (ネイティブ版と同じ)。
 */
export function isNavigationActive(): boolean {
  const state = useAppStore.getState();
  if (state.mode !== 'navigating') return false;
  if (state.isDemoMode && state.isDemoPaused) return false;
  return true;
}

/** speechSynthesis が使えるか確認する (使えなければ警告は一度だけ)。 */
function ensureSpeech(): SpeechSynthesis | null {
  if (speechAvailable === false) return null;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    speechAvailable = false;
    console.warn('[Voice] このブラウザは window.speechSynthesis に対応していません');
    return null;
  }
  speechAvailable = true;
  return window.speechSynthesis;
}

/** 現在読み上げ中の発話をすべて止める。 */
function cancelSpeech(): void {
  clearWatchdog();
  const speech = ensureSpeech();
  if (!speech) return;
  try {
    speech.cancel();
  } catch {
    // すでに停止している場合は無視する。
  }
}

/**
 * 1 つの音声を読み上げて、終わるまで待つ。
 *
 * `end` / `error` イベントが来ない場合に備え、
 * {@link MAX_PLAYBACK_MS} 経ったら次の音声へ進める。
 */
function speakOne(key: VoiceKey, gen: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const speech = ensureSpeech();
    const text = VOICE_TEXTS[key];
    if (!speech || !text) {
      resolve();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearWatchdog();
      resolve();
    };

    try {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ja-JP';
      utterance.rate = 1.05;
      utterance.onend = finish;
      utterance.onerror = finish;

      // 中断 (stopVoice / ミュート) されていたら鳴らさない。
      if (gen !== generation) {
        finish();
        return;
      }

      watchdog = setTimeout(finish, MAX_PLAYBACK_MS);
      speech.speak(utterance);
    } catch (error) {
      console.warn(`[Voice] ${key} を読み上げできませんでした`, error);
      finish();
    }
  });
}

/** キューに残ったフレームを順番に読み上げる (ネイティブ版と同じ流れ)。 */
async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  const gen = generation;

  try {
    while (queue.length > 0) {
      if (gen !== generation) return;
      if (isVoiceMuted() || !isNavigationActive()) {
        queue = [];
        break;
      }

      const group = queue.shift();
      if (!group) break;

      for (const key of group) {
        if (gen !== generation) return;
        if (isVoiceMuted() || !isNavigationActive()) {
          queue = [];
          return;
        }
        await speakOne(key, gen);
      }
    }
  } finally {
    draining = false;
    cancelSpeech();

    if (queue.length > 0 && !isVoiceMuted() && isNavigationActive()) void drain();
  }
}

/**
 * 音声を順番に読み上げる (ネイティブ版と同じ優先度制御)。
 *
 * @returns キューに積めたか (積めなかった場合は false)。
 */
export function playVoiceQueue(keys: VoiceKey[]): boolean {
  if (keys.length === 0) return false;
  if (isVoiceMuted()) return false;
  if (!isNavigationActive()) return false;
  if (!ensureSpeech()) return false;

  const priority = Math.max(...keys.map(voicePriority));

  if (queue.length >= MAX_PENDING_GROUPS) {
    const queuedPriority = Math.max(...queue[0].map(voicePriority));

    if (priority < queuedPriority) return false;
    if (priority === queuedPriority && priority === 0) return false;

    queue = [];
  }

  queue.push(keys);
  void drain();
  return true;
}

/** 再生中の音声を止める (キューに残ったものも含めて)。 */
function stopAll(): void {
  generation += 1;
  queue = [];
  cancelSpeech();
}

/** 再生中の音声を止める (キューに残ったものも含めて破棄する)。 */
export function stopVoice(): void {
  stopAll();
}

/**
 * ミュートが切り替えられたときに読み上げ中の音声を止める。
 * (ネイティブ版と同じ挙動)
 */
export function bindVoiceMuteListener(): () => void {
  return useSettingsStore.subscribe((state) => {
    if (state.settings.voiceMuted) {
      stopAll();
    }
  });
}

/**
 * ナビを終えた・デモ走行を止めたときに音声を止める。
 * (ネイティブ版と同じ挙動)
 */
export function bindVoiceStopListener(): () => void {
  /** 直前にナビ中だったか。 */
  let wasNavigating = useAppStore.getState().mode === 'navigating';
  /** 直前にデモ走行が有効だったか。 */
  let wasDemoMode = useAppStore.getState().isDemoMode;
  /** 直前にデモ走行が一時停止していたか。 */
  let wasDemoPaused = useAppStore.getState().isDemoPaused;

  return useAppStore.subscribe((state) => {
    const isNavigating = state.mode === 'navigating';

    const stopped =
      // ナビを終えた (終了ボタン・戻る操作・リセット)。
      // ただし到着画面 (`arrived`) へ移るときは、到着の音声を
      // 最後まで読み上げきれるよう止めない。
      (wasNavigating && !isNavigating && state.mode !== 'arrived') ||
      // デモ走行を止めた。
      (wasDemoMode && !state.isDemoMode) ||
      // デモ走行を一時停止した。
      (state.isDemoMode && state.isDemoPaused && !wasDemoPaused);

    if (stopped) {
      stopAll();
    }

    wasNavigating = isNavigating;
    wasDemoMode = state.isDemoMode;
    wasDemoPaused = state.isDemoPaused;
  });
}
