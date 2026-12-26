import { REQUEST_USER_AGENT } from '../config';

/** 外部 API への既定のタイムアウト (ms)。 */
const HTTP_TIMEOUT_MS = 12000;

/** 公共サービスへ送るリクエストヘッダ。 */
function buildHeaders(): Record<string, string> {
  return {
    'User-Agent': REQUEST_USER_AGENT,
    'Accept-Language': 'ja',
  };
}

/**
 * fetch をタイムアウト付きで実行する。
 *
 * `externalSignal` を渡すと、呼び出し側から処理を中断できる。
 * (Overpass の並列ミラーで遅れたものを取り消すときに使う)。
 */
export async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs: number = HTTP_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();

  // すでに中断されている場合はリクエストを始めない。
  if (externalSignal?.aborted) {
    clearTimeout(timer);
    controller.abort();
    throw createAbortError();
  }
  externalSignal?.addEventListener('abort', onExternalAbort);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: { ...buildHeaders(), ...(init?.headers ?? {}) },
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/** 再試行の既定回数。 */
const DEFAULT_RETRIES = 2;

/** 再試行までの待ち (ms)。回数を重ねるごとに待つ。 */
const DEFAULT_RETRY_DELAY_MS = 600;

/** 中断 (`AbortError`) による失敗かどうか。 */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/** 中断を表すエラーを作る。 */
function createAbortError(): Error {
  const error = new Error('リクエストが中断されました');
  error.name = 'AbortError';
  return error;
}

/** 指定時間だけ待つ。待ち中に中断されたら拒否する。 */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort);
  });
}

/** 再試行の指定。 */
interface RetryOptions {
  /** 1 回あたりの待ち上限 (ms)。 */
  timeoutMs?: number;
  /** 再試行する回数 (0 なら再試行しない)。 */
  retries?: number;
  /** 再試行までの基本待ち (ms)。回数を重ねるごとに倍になる。 */
  retryDelayMs?: number;
  /** 外側から中断するためのシグナル。 */
  externalSignal?: AbortSignal;
}

/**
 * fetch を再試行つきで実行する。
 *
 * 再試行するのは「一時的な異常」のときだけ。
 *
 * - 通信エラー・5xx : 一時的な troubles の可能性が高いので再試行する
 * - 429 / 4xx       : **再試行しない**。429 は無料枠の上限なので
 *                     待っていても解決しない。呼び出し側が
 *                     別のサービス (フォールバック) へ切り替えるため、
 *                     すぐ結果を返さないと困る
 *
 * 429 と 4xx はレスポンスとしてそのまま返し、
 * 「どのサービスへ切り替えるか」だけを呼び出し側に委ねる。
 */
export async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  options: RetryOptions = {},
): Promise<Response> {
  const {
    timeoutMs = HTTP_TIMEOUT_MS,
    retries = DEFAULT_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    externalSignal,
  } = options;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (externalSignal?.aborted) throw createAbortError();

    let response: Response | null = null;
    try {
      response = await fetchWithTimeout(url, init, timeoutMs, externalSignal);
    } catch (error) {
      // 中断は再試行しても直らないので、そのまま伝える。
      if (isAbortError(error)) throw error;
      lastError = error;
      response = null;
    }

    if (response) {
      // 429 と 4xx はそのまま呼び出し側へ渡す (再試行しない)。
      if (response.status < 500) return response;
      // 5xx は再試行する。最終試行ならレスポンスを返す。
      if (attempt === retries) return response;
      lastError = new Error(`HTTP ${response.status}`);
    }

    if (attempt < retries) {
      await delay(retryDelayMs * (attempt + 1), externalSignal);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('リクエストに失敗しました');
}

