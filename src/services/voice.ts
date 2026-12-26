import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { VOICE_ASSETS, type VoiceKey } from '../assets/voiceAssets';
import { useAppStore } from '../store/useAppStore';
import { useSettingsStore } from '../store/useSettingsStore';

/**
 * カーナビ音声の再生 ('expo-audio')。
 *
 * - 複数のキーを渡すと順番に連続再生する (`playVoiceQueue`)。
 * - 設定でミュートされているとき (またはナビ画面のミュートボタンが ON のとき) は
 *   再生しない。キューに積んだ音声も鳴かない。
 * - 1 つの音声の再生が終わるまで次の音声へ進まない (順番に鳴らす)。
 * - **待機するフレームは 1 枠だけ**に制限し、
 *   緊急度の高い音声 (直前案内・到着・リルート) が来たときは
 *   待機中の予告を捨てて新しい音声を優先する。
 * - **ナビを終えた・デモを止めた**あとは、
 *   再生中の音声を即座に止めてキューを空にする。
 */

/** 1 つの音声の再生が終わるまでの上限 (ms)。イベントが来ない場合の保険。 */
const MAX_PLAYBACK_MS = 15_000;

/**
 * 再生待ちのフレーム (グループ) の最大数。
 *
 * 1 枠 = 「メインの指示」+「その先」 の 1 組。
 * すでに再生中のフレームに加えて、待機 1 枠しか積まない。
 */
const MAX_PENDING_GROUPS = 1;

/**
 * 緊急度の高い音声。
 *
 * 直前案内 (turn_* など)・到着 (finish)・リルート (recomputing) は、
 * 待機中の予告より優先する。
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
 * 音声の優先度 (大きいほど優先)。
 *
 * - 3 : 到着 (finish)
 * - 2 : 直前案内・リルート
 * - 1 : 「その先」の連続案内・開始
 * - 0 : 手前の予告 (prepare_*)
 */
function voicePriority(key: VoiceKey): number {
  if (key === 'finish') return 3;
  if (URGENT_VOICE_KEYS.includes(key)) return 2;
  if (key.startsWith('and_then_') || key === 'start') return 1;
  return 0;
}

/** 再生待ちのフレーム (グループ)。各グループは連続して再生する。 */
let queue: VoiceKey[][] = [];

/** 現在再生中のプレイヤー。 */
let currentPlayer: AudioPlayer | null = null;

/** 現在再生中のプレイヤーの状態購読。 */
let currentSubscription: { remove: () => void } | null = null;

/** 再生中のプレイヤーに対する保険タイマー。 */
let watchdog: ReturnType<typeof setTimeout> | null = null;

/**
 * 再生中のフレームを終わらせる関数。
 *
 * 外から (ナビ終了・ミュート) 止められたときに呼んで、
 * 再生ループを先に進める。
 */
let finishCurrent: (() => void) | null = null;

/** キューの再生ループが動いているかどうか。 */
let draining = false;

/**
 * 中断のたびに増える番号。
 *
 * 再生ループが「中止された」ことを察觉するために使います。
 * （ナビを抜けてすぐ再開したとき、古いフレームの続きを鳴らさないため）
 */
let generation = 0;

/** ミュートされているかどうか。 */
export function isVoiceMuted(): boolean {
  return useSettingsStore.getState().settings.voiceMuted;
}

/**
 * いま音声を鳴らしてよい状態かどうか。
 *
 * - ナビ中 (`mode === 'navigating'`) であること。
 * - デモ走行を一時停止しているあいだは鳴らさない。
 */
export function isNavigationActive(): boolean {
  const state = useAppStore.getState();
  if (state.mode !== 'navigating') return false;
  if (state.isDemoMode && state.isDemoPaused) return false;
  return true;
}

/**
 * 音声の再生モードを整えた promises。
 *
 * `setAudioModeAsync` は繰り返し呼ぶと音声が途切れるため、
 * 設定が成功したら使い回す。
 */
let audioModePromise: Promise<void> | null = null;

/**
 * 音声の再生モードを整える。
 *
 * - サイレントモード (音量 0) でも鳴るようにする。
 * - 他のアプリの音はフェードアウト (ダッキング) して、ナビの音声を聞き取りやすくする。
 */
function ensureAudioMode(): Promise<void> {
  if (!audioModePromise) {
    audioModePromise = setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
      shouldPlayInBackground: true,
    })
      .then(() => undefined)
      .catch((error) => {
        // 失敗したら次回の再生要求のときに再試行する。
        audioModePromise = null;
        console.warn('[Voice] 音声モードの設定に失敗しました', error);
      });
  }
  return audioModePromise;
}

/** 保険タイマーを消す。 */
function clearWatchdog(): void {
  if (watchdog != null) {
    clearTimeout(watchdog);
    watchdog = null;
  }
}

/**
 * 再生中のプレイヤーを破棄する。
 *
 * 再生中のフレームがあるときは、その promise を解決して
 * 再生ループを先に進ませる (ループが 15 秒待ったまま止まらないように)。
 */
function releaseCurrent(): void {
  clearWatchdog();

  const finish = finishCurrent;
  if (finish) {
    finishCurrent = null;
    finish();
    return;
  }

  if (currentSubscription) {
    try {
      currentSubscription.remove();
    } catch (error) {
      console.warn('[Voice] 購読の解除に失敗しました', error);
    }
    currentSubscription = null;
  }

  const player = currentPlayer;
  currentPlayer = null;
  if (!player) return;

  try {
    player.pause();
  } catch {
    // すでに破棄されている場合は無視する。
  }

  // 再生中のイベントハンドラ内から `remove()` すると競合することがあるため、
  // 次のイベントループで破棄する。
  setTimeout(() => {
    try {
      player.remove();
    } catch (error) {
      console.warn('[Voice] プレイヤーの破棄に失敗しました', error);
    }
  }, 0);
}

/**
 * 1 つの音声を再生して、終わるまで待つ。
 *
 * 再生終了のイベント (`didJustFinish`) が来ない場合に備え、
 * `MAX_PLAYBACK_MS` 経ったら次の音声へ進める。
 */
function playOne(key: VoiceKey): Promise<void> {
  return new Promise<void>((resolve) => {
    let player: AudioPlayer;
    try {
      player = createAudioPlayer(VOICE_ASSETS[key]);
    } catch (error) {
      console.warn(`[Voice] ${key} のプレイヤーを作れませんでした`, error);
      resolve();
      return;
    }

    let settled = false;
    let subscription: { remove: () => void } | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearWatchdog();
      if (subscription) {
        try {
          subscription.remove();
        } catch {
          // 購読解除の失敗は無視する (再生の完了は進める)。
        }
        if (currentSubscription === subscription) currentSubscription = null;
        subscription = null;
      }
      if (currentPlayer === player) currentPlayer = null;
      if (finishCurrent === finish) finishCurrent = null;
      try {
        player.pause();
      } catch {
        // すでに破棄されている場合は無視する。
      }
      setTimeout(() => {
        try {
          player.remove();
        } catch {
          // 破棄の失敗は無視する。
        }
      }, 0);
      resolve();
    };

    currentPlayer = player;
    finishCurrent = finish;

    subscription = player.addListener('playbackStatusUpdate', (status) => {
      if (status.didJustFinish || status.error) finish();
    });
    currentSubscription = subscription;

    watchdog = setTimeout(finish, MAX_PLAYBACK_MS);

    try {
      player.play();
    } catch (error) {
      console.warn(`[Voice] ${key} を再生できませんでした`, error);
      finish();
    }
  });
}

/** キューに残ったフレームを順番に再生する。 */
async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  // この再生ループの開始時の番号。中断されたら `generation` を変えて通知する。
  const gen = generation;

  try {
    while (queue.length > 0) {
      // 中断された (ナビ終了・ミュートなど) なら止める。
      if (gen !== generation) return;

      // ミュートされたら残りの音声も鳴らさない。
      // ナビを終えた・デモを止めた場合もここで中断する。
      if (isVoiceMuted() || !isNavigationActive()) {
        queue = [];
        break;
      }

      const group = queue.shift();
      if (!group) break;

      for (const key of group) {
        // 再生開始直前に必ず確認する。
        // (キューに積んでからナビが終わった場合に鳴らさないため)
        if (gen !== generation) return;
        if (isVoiceMuted() || !isNavigationActive()) {
          queue = [];
          return;
        }
        await ensureAudioMode();
        await playOne(key);
      }
    }
  } finally {
    draining = false;
    releaseCurrent();

    // 再生中に積まれたフレームが残っていたら続けて再生する。
    if (queue.length > 0 && !isVoiceMuted() && isNavigationActive()) void drain();
  }
}

/**
 * 音声を順番に再生する。
 *
 * - すでに再生中なら、キューに積んで現在のフレームの後に鳴らす。
 * - 待機するフレームは最大 {@link MAX_PENDING_GROUPS} 枠。
 * - 緊急度の高い音声 (直前案内・到着・リルート) が来たときは、
 *   待機中の予告を捨てて新しい音声を優先する。
 * - ミュート中・ナビ外では何もしない。
 *
 * @param keys 鳴らしたい音声のキー (順番に再生される)。
 * @returns キューに積めたか (積めなかった場合は false)。
 */
export function playVoiceQueue(keys: VoiceKey[]): boolean {
  if (keys.length === 0) return false;
  if (isVoiceMuted()) return false;
  if (!isNavigationActive()) return false;

  const priority = Math.max(...keys.map(voicePriority));

  if (queue.length >= MAX_PENDING_GROUPS) {
    const queuedPriority = Math.max(...queue[0].map(voicePriority));

    // いま待っているものの方が緊急度が高いなら、新しいものは捨てる。
    if (priority < queuedPriority) return false;

    // 予告どうしなら、近い交差点の予告を残す。
    if (priority === queuedPriority && priority === 0) return false;

    // 緊急音声 (または同じ緊急度) は、古い待ち行列を捨てて優先する。
    queue = [];
  }

  queue.push(keys);
  void drain();
  return true;
}

/**
 * 再生中の音声を止める (キューに残ったものも含めて破棄する)。
 *
 * 内部で使い回す版。再生中のフレーム番号も進めて、
 * 再生ループが「中止された」ことを察觉できるようにする。
 */
function stopAll(): void {
  generation += 1;
  queue = [];
  releaseCurrent();
}

/** 再生中の音声を止める (キューに残ったものも含めて破棄する)。 */
export function stopVoice(): void {
  stopAll();
}

/**
 * ミュートが切り替えられたときに再生中の音声を止めるようにする。
 *
 * ナビ画面のカーナビを離してミュートすると、
 * 鳴っている途中だった音声も止まる。
 */
export function bindVoiceMuteListener(): () => void {
  return useSettingsStore.subscribe((state) => {
    if (state.settings.voiceMuted) {
      stopAll();
    }
  });
}

/**
 * ナビを終えた・デモ走行を止めたときに音声を止めるようにする。
 *
 * 「終了」ボタンでナビを抜けたあとに裏で音声が鳴り続けるのを防ぐ。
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
      // 最後まで鳴らしきれるよう止めない。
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
