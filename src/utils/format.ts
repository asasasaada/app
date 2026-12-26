/** 距離を「850m」「12.4km」の形式に整形する。 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return '--';
  const abs = Math.abs(meters);
  if (abs < 1000) {
    // 10m 未満も 1m 単位でリアルタイムに表示する (9m → 6m → 3m → 0m)。
    return `${Math.max(0, Math.round(abs))}m`;
  }
  return `${(abs / 1000).toFixed(abs < 10000 ? 1 : 0)}km`;
}

/** 距離を「1.2 km」の形式に整形する (カード表示用)。 */
export function formatDistanceKm(meters: number): string {
  if (!Number.isFinite(meters)) return '--';
  return `${(meters / 1000).toFixed(1)} km`;
}

/** 距離を「120 m」「1.1 km」の形式に整形する (ナビ表示用・単位との間に空白)。 */
export function formatDistanceWithUnit(meters: number): string {
  if (!Number.isFinite(meters)) return '--';
  const abs = Math.abs(meters);
  if (abs < 1000) {
    // 10m 未満も 1m 単位でリアルタイムに表示する (9 m → 6 m → 3 m → 0 m)。
    // 不等号 (< / >) は使わない。交差点までの実際の残り距離を減らし続ける。
    return `${Math.max(0, Math.round(abs))} m`;
  }
  return `${(abs / 1000).toFixed(abs < 10000 ? 1 : 0)} km`;
}

/** 秒を「15分」「1時間10分」の形式に整形する。 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}分`;

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}時間` : `${hours}時間${minutes}分`;
}

/**
 * ルートの所要時間 (秒) を「18分」「1時間15分」の形式に整形する。
 *
 * ルート表示 (地図の吹き出しバッジ・横スクロール候補カード・
 * 経路確認シート) はすべてこの関数に統一し、表示箇所ごとの
 * 計算ズレをなくす。所要時間の値自体はルーティングエンジンの
 * 実測 (distance / 移動モード別の基準速度) を用いる。
 *
 * - 1 分未満  → 「1分」 (「0分」表示を避ける)
 * - 60 分未満 → 「24分」
 * - 60 分以上 → 「1時間15分」 (0 分のとき「1時間」)
 */
export function formatRouteDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${totalMinutes}分`;
  return minutes === 0 ? `${hours}時間` : `${hours}時間${minutes}分`;
}

/**
 * 選択中ルートとの所要時間差 (秒) を「+4分」「-3分」の形式に整形する。
 *
 * 代替ルートのバッジで使う。差が 1 分未満のときも符号付き「1分」
 * として扱い、「+0分」にはしない。
 */
export function formatRouteDurationDiff(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds === 0) return '±0分';
  const sign = seconds > 0 ? '+' : '-';
  const minutes = Math.max(1, Math.round(Math.abs(seconds) / 60));
  return `${sign}${minutes}分`;
}

/** 秒を「15分」の形式に整形する (バッジ表示用・1時間以上は「1時間5分」)。 */
export function formatDurationShort(seconds: number): string {
  return formatDuration(seconds);
}

/** epoch ms を「14:35」の形式に整形する。 */
export function formatClock(epochMs: number): string {
  const date = new Date(epochMs);
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mm = `${date.getMinutes()}`.padStart(2, '0');
  return `${hh}:${mm}`;
}

/** epoch ms を「12/6 14:35」の形式に整形する (履歴の日時表示用)。 */
export function formatDateTime(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '--';
  const date = new Date(epochMs);
  const mm = `${date.getMonth() + 1}`.padStart(2, '0');
  const dd = `${date.getDate()}`.padStart(2, '0');
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mi = `${date.getMinutes()}`.padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}

/** epoch ms を「12/6」の形式に整形する。 */
export function formatDate(epochMs: number): string {
  if (!Number.isFinite(epochMs)) return '--';
  const date = new Date(epochMs);
  const mm = `${date.getMonth() + 1}`.padStart(2, '0');
  const dd = `${date.getDate()}`.padStart(2, '0');
  return `${mm}/${dd}`;
}

/** バイト数を「12.4 MB」の形式に整形する。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 住所の各要素を 1 つの文字列にまとめる。
 *
 * 空文字と重複は除き、数字だけ ("1" "2" など) の要素は住所として
 * 意味がないため落とす。
 */
export function joinAddressParts(parts: (string | undefined | null)[]): string {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const part of parts) {
    if (!part) continue;
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    if (/^[0-9\-/]+$/.test(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }

  return out.join(' ');
}

/**
 * 住所を「市区町村・町名・番地」の短い形に整形する。
 *
 * 検索結果カードのサブテキスト用。都道府県と国名は列挙が
 * 長くなるだけなので落とし、残りをそのままつなぐ。
 * (例: 「神奈川県 横浜市 磯子区 磯子 2-15-3」→「横浜市 磯子区 磯子 2-15-3」)
 */
export function conciseAddress(address: string): string {
  const trimmed = address.trim();
  if (!trimmed) return '';

  // 国名が混ざっていれば落とす (Photon / Nominatim 形式対策)。
  const withoutCountry = trimmed.replace(/^日本[,\s、]*/, '');

  // 先頭の都道府県を落とす (空白区切り / 直結どちらの形式にも対応)。
  const PREFECTURE =
    /^(北海道|東京都|京都府|大阪府|青森県|岩手県|宮城県|秋田県|山形県|福島県|茨城県|栃木県|群馬県|埼玉県|千葉県|神奈川県|新潟県|富山県|石川県|福井県|山梨県|長野県|岐阜県|静岡県|愛知県|三重県|滋賀県|兵庫県|奈良県|和歌山県|鳥取県|島根県|岡山県|広島県|山口県|徳島県|香川県|愛媛県|高知県|福岡県|佐賀県|長崎県|熊本県|大分県|宮崎県|鹿児島県|沖縄県)[\s、]?/;
  const concise = withoutCountry.replace(PREFECTURE, '');

  return concise.length > 0 ? concise : withoutCountry;
}
