/**
 * 音声検索 (声で場所を検索する機能) のラッパ。
 *
 * `expo-speech-recognition` はネイティブモジュールを読むときに
 * `requireNativeModule()` を呼ぶため、Expo Go のようにネイティブモジュールが
 * 無い環境では import した時点で例外になる。
 *
 * そこで、利用するタイミングで読み込むようにして、
 * 音声検索を使わない場面では起動しないようにしている。
 */

/** 音声認識の状態。 */
export type VoiceSearchStatus = 'idle' | 'starting' | 'listening' | 'stopping';

/** 音声認識から届くイベント。 */
type VoiceSearchEvent =
  /** 状態が変わった。 */
  | { type: 'status'; status: VoiceSearchStatus }
  /** 認識中のテキスト。isFinal が true なら確定した発話。 */
  | { type: 'transcript'; text: string; isFinal: boolean }
  /** 発話が終わって検索へ渡せるテキストが決まった。 */
  | { type: 'complete'; text: string }
  /** 失敗した。 */
  | { type: 'error'; message: string };

/** 購読の解除関数。 */
type Unsubscribe = () => void;

/** 音声認識に使う言語。 */
const RECOGNITION_LANG = 'ja-JP';

/** ネイティブモジュールの型。 */
type SpeechModule = typeof import('expo-speech-recognition')['ExpoSpeechRecognitionModule'];

/** ネイティブのイベント購読。 */
interface NativeSubscription {
  remove: () => void;
}

/** イベント通知の受け手。 */
type Listener = (event: VoiceSearchEvent) => void;

/** 読み込み済みのネイティブモジュール。 */
let speechModule: SpeechModule | null = null;

/** ネイティブモジュールの読み込み promise (失敗したら作り直す)。 */
let modulePromise: Promise<SpeechModule> | null = null;

/** 登録済みのネイティブイベント購読。 */
let nativeSubscriptions: NativeSubscription[] = [];

/** 直近に認識されたテキスト (途中結果も含む)。 */
let recognizedText = '';

/** 確定した発話。 */
let finalText = '';

/** 認識中にエラーが起きたかどうか。 */
let hasError = false;

/** イベント通知の受け手一覧。 */
let listeners: Listener[] = [];

/** エラーコードごとの利用者向けメッセージ。 */
const ERROR_MESSAGES: Record<string, string> = {
  'not-allowed': 'マイクの許可が無く、音声検索を使えません',
  'no-speech': '音声を聞き取れませんでした',
  'service-not-allowed': '音声認識サービスが利用できません',
  'language-not-supported': '日本語の音声認識に対応していません',
  network: 'ネットワークに接続できませんでした',
  busy: '他の音声認識が実行中です',
  'audio-capture': 'マイクを使えませんでした',
  interrupted: '音声認識が中断されました',
  'speech-timeout': '音声を聞き取れませんでした',
  'too-many-requests': '要求が多すぎます。しばらく待ってください',
  unknown: '音声認識に失敗しました',
};

/** エラーコードから利用者向けメッセージを作る。 */
function messageForError(code: string, fallback: string | undefined): string {
  const known = ERROR_MESSAGES[code];
  if (known) return known;
  if (fallback) return fallback;
  return '音声認識に失敗しました';
}

/**
 * ネイティブモジュールを読み込む。
 *
 * 読み込みに失敗した (Expo Go など) 場合は、次回の試行で
 * もう一度読み込めるように promise を捨てる。
 */
async function loadSpeechModule(): Promise<SpeechModule> {
  if (!modulePromise) {
    modulePromise = import('expo-speech-recognition')
      .then((mod) => mod.ExpoSpeechRecognitionModule)
      .catch((error) => {
        modulePromise = null;
        throw error;
      });
  }
  return modulePromise;
}

/** イベントを通知する。 */
function emit(event: VoiceSearchEvent): void {
  for (const listener of [...listeners]) {
    listener(event);
  }
}

/** ネイティブのイベント購読を解除する。 */
function teardownNative(): void {
  for (const subscription of nativeSubscriptions) {
    try {
      subscription.remove();
    } catch {
      // 解除に失敗しても、次回の購読で上書きする。
    }
  }
  nativeSubscriptions = [];
}

/**
 * 音声認識の結果を購読する。
 *
 * 戻り値を呼ぶと購読が解除される。
 */
export function subscribeVoiceSearch(listener: Listener): Unsubscribe {
  listeners = [...listeners, listener];

  return () => {
    listeners = listeners.filter((item) => item !== listener);
  };
}

/**
 * 音声検索を始める。
 *
 * マイクの許可を要求してから、認識を開始する。
 * 完了した発話は `complete` イベントで通知する。
 */
export async function startVoiceSearch(): Promise<void> {
  // すでに認識中なら前の認識を中断してから始める。
  if (speechModule) {
    abortVoiceSearch();
  }

  emit({ type: 'status', status: 'starting' });

  let mod: SpeechModule;
  try {
    mod = await loadSpeechModule();
  } catch {
    emit({ type: 'error', message: 'この端末では音声検索を利用できません' });
    emit({ type: 'status', status: 'idle' });
    return;
  }
  speechModule = mod;

  // マイクと音声認識の許可を取る。
  let granted = false;
  try {
    const permission = await mod.requestPermissionsAsync();
    granted = permission.granted;
  } catch {
    granted = false;
  }

  if (!granted) {
    emit({ type: 'error', message: 'マイクの許可が無く、音声検索を使えません' });
    emit({ type: 'status', status: 'idle' });
    return;
  }

  if (!mod.isRecognitionAvailable()) {
    emit({ type: 'error', message: '音声認識サービスが利用できません' });
    emit({ type: 'status', status: 'idle' });
    return;
  }

  recognizedText = '';
  finalText = '';
  hasError = false;
  teardownNative();

  nativeSubscriptions = [
    mod.addListener('start', () => {
      emit({ type: 'status', status: 'listening' });
    }),

    mod.addListener('result', (event) => {
      const text = event.results?.[0]?.transcript?.trim() ?? '';
      if (!text) return;

      recognizedText = text;
      emit({ type: 'transcript', text, isFinal: event.isFinal });
      if (event.isFinal) finalText = text;
    }),

    mod.addListener('error', (event) => {
      // 自分で中断したときのエラーは正常な操作なので無視する。
      if (event.error === 'aborted') return;

      hasError = true;
      emit({ type: 'error', message: messageForError(event.error, event.message) });
    }),

    mod.addListener('end', () => {
      teardownNative();

      // エラーで終わったときは検索へ進まない。
      const text = hasError ? '' : finalText || recognizedText;
      emit({ type: 'status', status: 'idle' });

      if (text) {
        emit({ type: 'complete', text });
      }
    }),
  ];

  try {
    mod.start({
      lang: RECOGNITION_LANG,
      interimResults: true,
      continuous: false,
      maxAlternatives: 1,
      androidAudioFocus: true,
    });
  } catch {
    teardownNative();
    emit({ type: 'error', message: '音声認識を開始できませんでした' });
    emit({ type: 'status', status: 'idle' });
  }
}

/** 音声認識を止める (最後の結果だけ受け取る)。 */
export function stopVoiceSearch(): void {
  if (!speechModule) return;

  emit({ type: 'status', status: 'stopping' });

  try {
    speechModule.stop();
  } catch {
    emit({ type: 'status', status: 'idle' });
  }
}

/** 音声認識を中断する (結果は破棄する)。 */
export function abortVoiceSearch(): void {
  recognizedText = '';
  finalText = '';
  hasError = true;

  if (speechModule) {
    try {
      speechModule.abort();
    } catch {
      // 中断できなくても購読を解除して待ち状態を終わる。
    }
  }

  teardownNative();
  emit({ type: 'status', status: 'idle' });
}
