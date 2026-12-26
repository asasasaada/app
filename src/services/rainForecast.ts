/**
 * Open-Meteo の降水予報 (15 分刻み) で「濡れずに到着できるか」を
 * 判定するサービス。
 *
 * - API キー不要 (https://open-meteo.com/)。`minutely_15=precipitation` で
 *   今後 60 分の降水を 15 分刻み、`hourly=precipitation` を予備に使う。
 * - 現在地と目的地の両方をチェックし、降雨 (> 0.2mm) が 60 分以内に
 *   予測されるときだけ警告を返す (晴れ・曇りのときは null = 非表示)。
 * - 取得に失敗したらエラーを出さず null を返す (UI は静かに非表示)。
 * - キャッシュ: 同じ地点は 10 分以内なら再取得しない。
 */

/** 降雨とみなす降水量のしきい値 (mm/15分 or mm/h)。 */
const RAIN_THRESHOLD_MM = 0.2;

/** 予報を見る範囲 (分)。 */
export const RAIN_LOOKAHEAD_MIN = 60;

/** キャッシュの有効時間 (ms)。 */
const CACHE_TTL_MS = 10 * 60 * 1000;

/** 判定結果。 */
export interface RainAlert {
  /** 種別。 */
  kind:
    | 'before-arrival'
    | 'after-arrival'
    | 'on-route-now';
  /** 表示文面 (例: `あと15分で雨予報 (今出発なら到着までセーフ)`)。 */
  message: string;
  /** 現在地で雨が降り始めるまでの推定分数 (不明なら null)。 */
  minutesUntilRainAtPosition: number | null;
  /** 目的地で雨が降り始めるまでの推定分数 (不明なら null)。 */
  minutesUntilRainAtDestination: number | null;
  /** 到着までの推定時間 (分)。 */
  etaMinutes: number;
  /** 取得時刻 (epoch ms)。 */
  fetchedAt: number;
}

/** Open-Meteo の 15 分刻み降水レスポンス (使う部分だけ)。 */
interface MinutelyResponse {
  minutely_15?: {
    time?: string[];
    precipitation?: (number | null)[];
  };
  hourly?: {
    time?: string[];
    precipitation?: (number | null)[];
  };
}

/** キャッシュ (地点キー → 予報)。 */
const cache = new Map<string, { data: MinutelyResponse; fetchedAt: number }>();

/** 地点ごとのキャッシュキー (小数点 3 桁 = 約 100m の粒度)。 */
function pointKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

/**
 * Open-Meteo から今後 60 分の降水予報を取得する。
 *
 * 15 分刻み (`minutely_15`) がメイン。取れない環境では
 * 1 時間刻み (`hourly`) へフォールバックする。
 */
async function fetchPrecipitation(
  latitude: number,
  longitude: number,
  signal?: AbortSignal,
): Promise<MinutelyResponse | null> {
  const key = pointKey(latitude, longitude);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(5)}` +
      `&longitude=${longitude.toFixed(5)}` +
      `&minutely_15=precipitation&hourly=precipitation` +
      `&forecast_days=1&timezone=auto`;
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as MinutelyResponse;
    cache.set(key, { data: json, fetchedAt: Date.now() });
    return json;
  } catch {
    // オフライン・タイムアウトは静かに諦める。
    return null;
  }
}

/**
 * 時刻文字列 (`2026-12-20T14:45` ローカル時刻) を
 * 「現在からの経過分数」へ変換する。
 *
 * Open-Meteo は `timezone=auto` で現地時刻を返すので、
 * 文字列を現地タイムゾーンのまま解釈して差分を取る。
 */
function minutesFromNow(timeString: string, now: Date): number | null {
  // `YYYY-MM-DDTHH:mm` を分解して現地時刻として構築する
  // (Date.parse だと UTC 扱いになるため)。
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(timeString);
  if (!match) return null;
  const [, y, mo, d, h, mi] = match;
  const target = new Date(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
  );
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - now.getTime()) / 60000);
}

/**
 * 予報列から「雨が降り始めるまでの分数」を求める。
 *
 * @returns 60 分以内に雨 (≥ 0.2mm) が来るなら分数 (1〜60)、
 *          60 分以内に雨が無いなら null。
 */
function minutesUntilRain(
  response: MinutelyResponse,
  now: Date,
  thresholdMm = RAIN_THRESHOLD_MM,
): number | null {
  // 15 分刻みを優先し、無ければ 1 時間刻みを使う。
  const time = response.minutely_15?.time ?? response.hourly?.time ?? [];
  const precip =
    response.minutely_15?.precipitation ?? response.hourly?.precipitation ?? [];

  for (let i = 0; i < time.length; i += 1) {
    const value = precip[i];
    if (value == null || !Number.isFinite(value)) continue;
    if (value < thresholdMm) continue;

    const minutes = minutesFromNow(time[i], now);
    if (minutes == null) continue;
    // 予報の第 1 区間は「現在を含む」(0 分)。既に降っている場合も
    // 0 として扱い、「今雨が降っている/降り始める」を伝える。
    return Math.max(0, minutes);
  }
  return null;
}

/**
 * 雨予報の判定結果を組み立てる。
 *
 * 判定ルール:
 * - 現在地・目的地の 60 分以内降雨だけを見る (その先は表示しない)。
 * - 現在地で降り始めるまでの時間 < 到着予定 → 「今出発なら到着までセーフ」
 *   (雨が来る前に行動を始められる、という前向きな案内)。
 * - 現在地は大丈夫だが目的地で降る → 「到着前に雨の可能性あり」。
 */
function buildAlert(
  positionMinutes: number | null,
  destinationMinutes: number | null,
  etaMinutes: number,
  fetchedAt: number,
): RainAlert | null {
  const hasPositionRain = positionMinutes != null;
  const hasDestinationRain = destinationMinutes != null;
  if (!hasPositionRain && !hasDestinationRain) return null;

  if (hasPositionRain) {
    const minutes = positionMinutes as number;
    if (minutes <= 5) {
      return {
        kind: 'on-route-now',
        message: '☔ 雨が降り始めています。雨具のご準備を',
        minutesUntilRainAtPosition: minutes,
        minutesUntilRainAtDestination: destinationMinutes,
        etaMinutes,
        fetchedAt,
      };
    }
    if (minutes > etaMinutes) {
      return {
        kind: 'before-arrival',
        message: `☔ あと${minutes}分で雨予報 (今出発なら到着までセーフ)`,
        minutesUntilRainAtPosition: minutes,
        minutesUntilRainAtDestination: destinationMinutes,
        etaMinutes,
        fetchedAt,
      };
    }
    return {
      kind: 'on-route-now',
      message: `☔ あと${minutes}分で雨予報 (到着前に雨の可能性あり)`,
      minutesUntilRainAtPosition: minutes,
      minutesUntilRainAtDestination: destinationMinutes,
      etaMinutes,
      fetchedAt,
    };
  }

  // 目的地側だけ雨 (現在地は 60 分以内に降らない)。
  return {
    kind: 'after-arrival',
    message: '☔ 到着後に雨の可能性あり',
    minutesUntilRainAtPosition: null,
    minutesUntilRainAtDestination: destinationMinutes,
    etaMinutes,
    fetchedAt,
  };
}

/**
 * 現在地と目的地の降雨リスクを判定する。
 *
 * @param position 現在地 (または出発予定地)。
 * @param destination 目的地。
 * @param etaMinutes 到着までの推定時間 (分・選択中ルートの duration から)。
 * @returns 警告が必要なときのみ RainAlert (晴れ・曇りは null)。
 */
export async function fetchRainAlert(
  position: { latitude: number; longitude: number },
  destination: { latitude: number; longitude: number } | null,
  etaMinutes: number,
  signal?: AbortSignal,
): Promise<RainAlert | null> {
  const now = new Date();
  const fetchedAt = now.getTime();

  // 現在地は必須。目的地が遠くて fetch 精度上不要でも現在地判定だけで成立する。
  const positionForecast = await fetchPrecipitation(
    position.latitude,
    position.longitude,
    signal,
  );
  const positionMinutes = positionForecast
    ? minutesUntilRain(positionForecast, now)
    : null;

  // 目的地: 現在地とほぼ同じ位置なら同じ予報を使い分ける必要がない。
  let destinationMinutes: number | null = null;
  if (destination) {
    const distanceDeg =
      Math.abs(destination.latitude - position.latitude) +
      Math.abs(destination.longitude - position.longitude);
    if (distanceDeg > 0.05) {
      const destinationForecast = await fetchPrecipitation(
        destination.latitude,
        destination.longitude,
        signal,
      );
      destinationMinutes = destinationForecast
        ? minutesUntilRain(destinationForecast, now)
        : null;
    } else {
      destinationMinutes = positionMinutes;
    }
  }

  return buildAlert(positionMinutes, destinationMinutes, etaMinutes, fetchedAt);
}
