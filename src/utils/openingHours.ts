/**
 * OSM の `opening_hours` タグを解析して、現在の状態を判定する。
 *
 * 対応している記法は OSM の基本的なものだけだが、
 * 検索結果の一覧や詳細画面で「営業中 / まもなく閉店 / 営業時間外」を
 * 出せる十分な範囲を扱っている。
 *
 * - `24/7`                       : 24時間営業
 * - `Mo-Fr 09:00-22:00`         : 曜日と時間範囲
 * - `Mo-Su 08:00-20:00`         : 曜日範囲
 * - `Sa,Su 10:00-18:00`         : 曜日の列挙
 * - `09:00-12:00,13:00-18:00`   : 1 日に複数の時間範囲
 * - `Mo-Fr 20:00-02:00`         : 日をまたぐ時間範囲
 * - `Mo-Fr 09:00-22:00; Sa off` : 曜日ごとの休店
 */

/** 営業状態。 */
type OpeningStatus = 'open' | 'closing_soon' | 'closed' | 'unknown';

/** 営業状態の判定結果。 */
interface OpeningHoursInfo {
  /** 営業状態。 */
  status: OpeningStatus;
  /** 表示用の見出し (例: 「営業中」)。 */
  label: string;
  /** 表示用の補足 (例: 「22:00まで」)。 */
  detail?: string;
  /** 次の開店・閉店までの残り時間 (分)。 */
  minutesUntilChange?: number;
}

/** 営業情報が無いときの表示。 */
const UNKNOWN: OpeningHoursInfo = { status: 'unknown', label: '営業時間情報なし' };

/** 1 日 (24 時間) を分単位で表したもの。 */
const DAY_MINUTES = 1440;

/** 閉店まで何分以内なら「まもなく閉店」とするか。 */
const CLOSING_SOON_MINUTES = 60;

/** 曜日のコード。0 = 月曜日。 */
const DAY_CODES: Record<string, number> = {
  mo: 0,
  tu: 1,
  we: 2,
  th: 3,
  fr: 4,
  sa: 5,
  su: 6,
};

/** 営業区間 (分)。`end` は 1440 を超えることがある (日跨ぎ)。 */
interface Interval {
  start: number;
  end: number;
}

/** 解析済みの 1 ルール。 */
interface ParsedRule {
  /** 対象の曜日 (0 = 月)。空配列は「毎日」。 */
  days: number[];
  /** `off` と書かれたルール (この日は休店)。 */
  closed: boolean;
  /** 営業区間。 */
  intervals: Interval[];
  /** 24時間営業。 */
  always: boolean;
}

/** 曜日セレクター (`Mo-Fr` `Sa,Su` `Mo`) を曜日の集合へ変換する。 */
function parseDays(selector: string): number[] | null {
  const out: number[] = [];

  for (const part of selector.split(',')) {
    const range = part.split('-');

    if (range.length === 2) {
      const from = DAY_CODES[range[0].trim().toLowerCase()];
      const to = DAY_CODES[range[1].trim().toLowerCase()];
      if (from == null || to == null) return null;

      // 月 → 金 のように範囲をまたぐとき (金 → 月)  対応する。
      let day = from;
      for (;;) {
        out.push(day);
        if (day === to) break;
        day = (day + 1) % 7;
      }
      continue;
    }

    const day = DAY_CODES[part.trim().toLowerCase()];
    if (day == null) return null;
    out.push(day);
  }

  return out;
}

/** 時間セレクター (`09:00-22:00,13:00-18:00`) を営業区間へ変換する。 */
function parseIntervals(selector: string): Interval[] {
  const out: Interval[] = [];

  for (const chunk of selector.split(',')) {
    const match = chunk
      .trim()
      .match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})(\+)?$/);
    if (!match) continue;

    const start = Number(match[1]) * 60 + Number(match[2]);
    let end = Number(match[3]) * 60 + Number(match[4]);

    // `+` は「翌日まで」を表す。
    if (match[5]) end += DAY_MINUTES;
    // 終了が始まりより前なら、日をまたぐ区間として扱う。
    if (end <= start) end += DAY_MINUTES;

    out.push({ start, end });
  }

  return out;
}

/** 1 つのルール (区切りの `;` で分けた 1 節) を解析する。 */
function parseRule(rule: string): ParsedRule | null {
  const trimmed = rule.trim();
  if (!trimmed) return null;

  if (/^24\/7$/i.test(trimmed)) {
    return { days: [], closed: false, intervals: [], always: true };
  }

  const tokens = trimmed.split(/\s+/);
  let days: number[] = [];
  let timeToken = trimmed;

  // 先頭が曜日セレクターなら取り出す。
  const first = tokens[0];
  if (first && /^[A-Za-z,\-]+$/.test(first)) {
    const parsed = parseDays(first);
    if (parsed) {
      days = parsed;
      timeToken = tokens.slice(1).join(' ');
    }
  }

  const isOff = /^(off|closed)$/i.test(timeToken.trim());

  return {
    days,
    closed: isOff,
    intervals: isOff ? [] : parseIntervals(timeToken),
    always: false,
  };
}

/**
 * 指定した日に営業している区間を求める。
 *
 * 戻り値の 0 時はその日の 0 時、1440 分は翌日 0 時を表す。
 * 前日のルールから日跨ぎで継続している区間も、ここに含めておく。
 */
function intervalsOnDay(rules: ParsedRule[], day: number): Interval[] {
  const out: Interval[] = [];

  const matches = (rule: ParsedRule, target: number): boolean =>
    rule.days.length === 0 || rule.days.includes(target);

  const todayRules = rules.filter((rule) => matches(rule, day));
  // `off` のルールがある日は全体を休店とする。
  if (todayRules.some((rule) => rule.closed)) return [];

  for (const rule of todayRules) {
    for (const interval of rule.intervals) {
      const start = Math.max(0, interval.start);
      const end = Math.min(DAY_MINUTES, interval.end);
      if (end > start) out.push({ start, end });
    }
  }

  // 前日のルールから続いている (日をまたぐ) 区間。
  const previousDay = (day + 6) % 7;
  const previousRules = rules.filter((rule) => matches(rule, previousDay));
  if (!previousRules.some((rule) => rule.closed)) {
    for (const rule of previousRules) {
      for (const interval of rule.intervals) {
        if (interval.end > DAY_MINUTES) {
          out.push({ start: 0, end: interval.end - DAY_MINUTES });
        }
      }
    }
  }

  return out;
}

/** 分を「22:00」の形式にする。 */
function formatClockMinutes(minutes: number): string {
  const normalized = ((Math.round(minutes) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const hh = `${Math.floor(normalized / 60)}`.padStart(2, '0');
  const mm = `${normalized % 60}`.padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * `opening_hours` の文字列と現在時刻から営業状態を判定する。
 *
 * 解析できない・情報が無い場合は `unknown` を返す。
 * `now` が null のとき (現在時刻がまだ取れていないとき) も `unknown` とする。
 */
export function evaluateOpeningHours(
  spec: string | undefined | null,
  now: Date | null,
): OpeningHoursInfo {
  if (!spec || !now) return UNKNOWN;

  const rules = spec
    .split(';')
    .map((rule) => parseRule(rule))
    .filter((rule): rule is ParsedRule => rule != null);

  if (rules.length === 0) return UNKNOWN;

  // 24時間営業の指定があれば、それを優先する。
  if (rules.some((rule) => rule.always)) {
    return { status: 'open', label: '営業中', detail: '24時間営業' };
  }

  const today = (now.getDay() + 6) % 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todayIntervals = intervalsOnDay(rules, today);

  /* --- 営業中の判定 --- */
  let closingAt: number | null = null;
  for (const interval of todayIntervals) {
    if (nowMinutes >= interval.start && nowMinutes < interval.end) {
      if (closingAt == null || interval.end < closingAt) closingAt = interval.end;
    }
  }

  if (closingAt != null) {
    const minutesUntilChange = closingAt - nowMinutes;
    if (minutesUntilChange <= CLOSING_SOON_MINUTES) {
      return {
        status: 'closing_soon',
        label: 'まもなく閉店',
        detail: `${formatClockMinutes(closingAt)}まで`,
        minutesUntilChange,
      };
    }
    return {
      status: 'open',
      label: '営業中',
      detail: `${formatClockMinutes(closingAt)}まで`,
      minutesUntilChange,
    };
  }

  /* --- 次の開店を探す --- */
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = (today + offset) % 7;
    const intervals = intervalsOnDay(rules, day);

    for (const interval of intervals) {
      // すでに始まっている区間は「次の開店」ではない。
      if (offset === 0 && interval.start <= nowMinutes) continue;
      const opensAt = interval.start;

      const label =
        offset === 0
          ? `本日 ${formatClockMinutes(opensAt)} 開店`
          : offset === 1
            ? `明日 ${formatClockMinutes(opensAt)} 開店`
            : `${now.getMonth() + 1}/${now.getDate()} ${formatClockMinutes(opensAt)} 開店`;

      return {
        status: 'closed',
        label: '営業時間外',
        detail: label,
        minutesUntilChange: offset * DAY_MINUTES + (opensAt - nowMinutes),
      };
    }
  }

  // 1 週間以内に開店する日が無い (終日休など) の場合。
  return { status: 'closed', label: '営業時間外' };
}

/**
 * 営業状態を 1 行の文字列にまとめる。
 *
 * 例: 「営業中 • 24時間営業」「営業時間情報なし」
 */
export function openingHoursLine(info: OpeningHoursInfo): string {
  if (!info.detail) return info.label;
  return `${info.label} • ${info.detail}`;
}

/* ------------------------------------------------------------------ *
 * Foursquare (Places API) の営業時間
 * ------------------------------------------------------------------ */

/**
 * Foursquare の `regular` にある曜日の並び。
 *
 * Foursquare は 1 = 月曜 … 7 = 日曜 で表す。
 */
const FSQ_DAY_LABELS = ['月', '火', '水', '木', '金', '土', '日'];

/** 旧 v3 形式の `regular` (曜日名をキーにするオブジェクト) の対応表。 */
const FSQ_V3_DAY_KEYS: [string, number][] = [
  ['monday', 1],
  ['tuesday', 2],
  ['wednesday', 3],
  ['thursday', 4],
  ['friday', 5],
  ['saturday', 6],
  ['sunday', 7],
];

/** Foursquare の営業時間を内部形式へ正規化したもの。 */
export interface FoursquareHours {
  /** 現在営業中か。判定できないときは undefined。 */
  openNow?: boolean;
  /** 日本語の営業時間表記 (例: 「月-日 0:00-24:00」)。 */
  display?: string;
}

/**
 * Foursquare の `regular` を「月-金 09:00-18:00 / 土 09:00-17:00」にする。
 *
 * 連続する曜日はまとめ、同じ時間帯が並ぶときは 1 つにまとめる。
 */
function formatRegularHours(regular: any[]): string {
  /** 曜日 → 「開始-終了」。 */
  const byDay = new Map<number, string>();

  for (const item of regular) {
    const day = Number(item?.day);
    if (!Number.isFinite(day) || day < 1 || day > 7) continue;

    const open = (item?.open ?? '').toString().trim();
    const close = (item?.close ?? '').toString().trim();
    if (!open || !close) continue;

    byDay.set(day, `${open}-${close}`);
  }

  if (byDay.size === 0) return '';

  const groups: { from: number; to: number; time: string }[] = [];

  for (const day of [...byDay.keys()].sort((a, b) => a - b)) {
    const time = byDay.get(day) as string;
    const last = groups[groups.length - 1];

    if (last && last.to === day - 1 && last.time === time) {
      last.to = day;
      continue;
    }

    groups.push({ from: day, to: day, time });
  }

  return groups
    .map((group) => {
      const days =
        group.from === group.to
          ? FSQ_DAY_LABELS[group.from - 1]
          : `${FSQ_DAY_LABELS[group.from - 1]}-${FSQ_DAY_LABELS[group.to - 1]}`;
      return `${days} ${group.time}`;
    })
    .join(' / ');
}

/**
 * Foursquare の `hours` を内部形式へ正規化する。
 *
 * 現行の Places API は `hours` を**配列**で返す (営業時間帯ごとに 1 要素)。
 * 旧 v3 形式 (オブジェクト 1 つ) も受け取れるようにしておく。
 *
 * `hours.display` は `Accept-Language: ja` を付けたとき日本語で返ってくる。
 * 空のときは `hours.regular` から日本語の表記を組み立てる。
 */
export function normalizeFoursquareHours(hours: unknown): FoursquareHours {
  if (!hours) return {};

  const entries = Array.isArray(hours) ? hours : [hours];
  const result: FoursquareHours = {};
  let regular: any[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;

    // 営業中だと申告している帯が 1 つでもあれば「営業中」。
    if (entry.open_now === true) {
      result.openNow = true;
    } else if (entry.open_now === false && result.openNow === undefined) {
      result.openNow = false;
    }

    const display = (entry.display ?? '').toString().trim();
    if (!result.display && display) result.display = display;

    if (regular.length > 0) continue;

    if (Array.isArray(entry.regular) && entry.regular.length > 0) {
      regular = entry.regular;
      continue;
    }

    // 旧 v3 形式 (曜日名をキーにするオブジェクト) を配列へ変換する。
    if (entry.regular && typeof entry.regular === 'object') {
      const converted: any[] = [];

      for (const [key, value] of Object.entries(entry.regular)) {
        const day = FSQ_V3_DAY_KEYS.find(([name]) => name === key.toLowerCase())?.[1];
        if (!day) continue;
        converted.push({ day, open: (value as any)?.open, close: (value as any)?.close });
      }

      if (converted.length > 0) regular = converted;
    }
  }

  if (!result.display && regular.length > 0) {
    result.display = formatRegularHours(regular);
  }

  return result;
}

/**
 * Foursquare の `open_now` から営業状態を作る。
 *
 * 判定できない (undefined の) ときは null を返すので、
 * 呼び出し側は OSM の `opening_hours` タグへフォールバックできる。
 */
export function openingHoursFromOpenNow(openNow: boolean | undefined): OpeningHoursInfo | null {
  if (openNow === true) return { status: 'open', label: '営業中' };
  if (openNow === false) return { status: 'closed', label: '営業時間外' };
  return null;
}
