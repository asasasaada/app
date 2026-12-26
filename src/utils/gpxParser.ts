import { calculateRealisticCyclingDuration } from './cyclingDuration';
import type { Coordinate } from '../types';

/**
 * GPX (XML) ファイルを解析してサイクリングコースに変換するユーティリティ。
 *
 * - `<trkpt>` (トラックポイント) / `<rtept>` (ルートポイント) / `<wpt>`
 *   (ウェイポイント) をこの順で探し、最初に見つかった列をコース本体にする。
 * - 標高 (`<ele>`) とコース名 (`<name>`) も抽出する。
 * - 数千点あるファイルでも地図描画・案内が重くならないよう
 *   Douglas-Peucker 法で間引きする。
 * - 累積距離・獲得標高・所要時間 (リアル自転車モデル) を自動計算する。
 */

/** 解析結果のコース 1 本。 */
export interface GpxCourse {
  /** コース名 (`<name>`。無いときは "GPXコース")。 */
  name: string;
  /** 間引き後の座標列 (地図描画・ナビ進捗の両方に使う)。 */
  points: Coordinate[];
  /** points と同じ長さの標高 (m)。GPX に標高が無いときは null。 */
  elevations: number[] | null;
  /** 総距離 (m)。 */
  totalDistanceMeters: number;
  /** 獲得標高 (m)。標高データが無いときは 0。 */
  elevationGainMeters: number;
  /** 所要時間 (秒・自転車モデル)。 */
  estimatedDurationS: number;
}

/** Douglas-Peucker の許容誤差 (m)。 */
const SIMPLIFY_TOLERANCE_M = 4;
/** 間引き後の最大点数 (描画・案内の負荷上限)。 */
const MAX_POINTS = 2000;
/** 標高の累積で無視する微細な上下動 (m) — GPS 標高ノイズ対策。 */
const ELE_NOISE_M = 1.5;

/** 度 → ラジアン。 */
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** 2 点間の距離 (m) — haversine。 */
function distanceMeters(a: Coordinate, b: Coordinate): number {
  const r = 6371000;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 文字列から数値を取り出す (属性値 / テキスト共通)。
 * GPX は数値の書式が色々 (前後空白・カンマ) なので寛容に読む。
 */
function toNumber(text: string | undefined): number | null {
  if (text == null) return null;
  const v = Number(text.trim().replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** 属性 lat / lon を読み取る。 */
function parseLatLon(tag: string): { latitude: number; longitude: number } | null {
  const lat = toNumber(/lat\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  const lon = toNumber(/lon\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]);
  if (lat == null || lon == null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { latitude: lat, longitude: lon };
}

/** ある要素名の列 (開始タグ + 中身) をすべて取り出す。 */
function extractElements(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>|<${tag}\\b[^>]*/>`, 'gi');
  return xml.match(re) ?? [];
}

/** 要素内から子要素 `<ele>` の値を取り出す。 */
function extractEle(element: string): number | null {
  const m = /<ele[^>]*>([\s\S]*?)<\/ele>/i.exec(element);
  return m ? toNumber(m[1]) : null;
}

/** GPX 全体からコース名を取り出す (trk > name を優先)。 */
function extractName(xml: string): string | null {
  for (const re of [
    /<trk[\s>][\s\S]*?<name[^>]*>([\s\S]*?)<\/name>/i,
    /<name[^>]*>([\s\S]*?)<\/name>/i,
  ]) {
    const m = re.exec(xml);
    if (m?.[1]) {
      const name = m[1]
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .trim();
      if (name.length > 0) return name;
    }
  }
  return null;
}

/** 座標列をローカル平面 (メートル) に投影する。 */
function project(points: Coordinate[]): { x: number; y: number }[] {
  const lat0 = rad(points[0].latitude);
  const cos0 = Math.cos(lat0);
  return points.map((p) => ({
    x: rad(p.longitude) * 6371000 * cos0,
    y: rad(p.latitude) * 6371000,
  }));
}

/** 点 p の線分 (a, b) への距離 (m)。 */
function perpendicularDistance(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Douglas-Peucker 法で座標列を間引きする。
 * (形を保ったまま、地図描画・案内に不要な点を落とす)
 * 付帯情報 (標高など) を持つ点でも対応関係が崩れないようジェネリックにする。
 */
function douglasPeucker<T extends Coordinate>(points: T[], toleranceM: number): T[] {
  if (points.length <= 2) return [...points];
  const proj = project(points);
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;

  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number];
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = perpendicularDistance(proj[i], proj[first], proj[last]);
      if (d > maxDist) {
        maxDist = d;
        maxIndex = i;
      }
    }
    if (maxDist > toleranceM && maxIndex > 0) {
      keep[maxIndex] = true;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Coordinate 列の累積距離 (m) — 先頭は 0。 */
function cumulativeOfCoords(points: Coordinate[]): number[] {
  const out: number[] = new Array(points.length);
  out[0] = 0;
  for (let i = 1; i < points.length; i += 1) {
    out[i] = out[i - 1] + distanceMeters(points[i - 1], points[i]);
  }
  return out;
}

/** 上限点数を超えたら距離ベースで等間隔に再サンプリングする。 */
function resampleByDistance<T extends Coordinate>(points: T[], maxPoints: number): T[] {
  if (points.length <= maxPoints) return points;
  const cumulative = cumulativeOfCoords(points);
  const total = cumulative[cumulative.length - 1];
  if (!(total > 0)) return points.slice(0, maxPoints);
  const step = total / (maxPoints - 1);
  const out: T[] = [points[0]];
  let cursor = 1;
  for (let i = 1; i < maxPoints - 1; i += 1) {
    const target = i * step;
    while (cursor < points.length - 1 && cumulative[cursor] < target) cursor += 1;
    out.push(points[cursor]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * GPX テキストを解析してコースに変換する。
 *
 * @throws パース結果が 2 点未満のとき Error (呼び出し側でトースト表示)。
 */
export function parseGpx(xml: string): GpxCourse {
  if (xml.length > 8 * 1024 * 1024) {
    throw new Error('ファイルが大きすぎます');
  }

  // trkpt → rtept → wpt の順で最初に使える列を採用。
  // (標高は座標とセットで保持し、間引き後も対応が崩れないようにする)
  interface TaggedPoint extends Coordinate {
    ele: number | null;
  }
  let raw: TaggedPoint[] = [];
  for (const tag of ['trkpt', 'rtept', 'wpt']) {
    const elements = extractElements(xml, tag);
    const pts: TaggedPoint[] = [];
    for (const element of elements) {
      const ll = parseLatLon(element);
      if (!ll) continue;
      pts.push({ ...ll, ele: extractEle(element) });
    }
    if (pts.length >= 2) {
      raw = pts;
      break;
    }
  }
  if (raw.length < 2) {
    throw new Error('GPXの座標を読み取れませんでした');
  }

  // 間引き: 形を保つ DP → 念のため距離ベースの上限サンプリング。
  // (ジェネリックな DP なので標高の対応関係は崩れない)
  const simplified = resampleByDistance(
    douglasPeucker(raw, SIMPLIFY_TOLERANCE_M),
    MAX_POINTS,
  );
  const points: Coordinate[] = simplified.map(({ latitude, longitude }) => ({
    latitude,
    longitude,
  }));

  // 標高: 間引き後の点に対応する値が取れているときだけ採用。
  const eles = simplified.map((p) => p.ele);
  const elevations =
    eles.some((e) => e != null) && eles.every((e) => e != null)
      ? (eles as number[])
      : null;

  // 累積距離。
  const cumulative = cumulativeOfCoords(points);
  const totalDistanceMeters = cumulative[cumulative.length - 1];

  // 獲得標高: ノイズ以下の微細な上下動は無視して「上った分」だけ合計。
  let elevationGainMeters = 0;
  if (elevations) {
    let reference = elevations[0];
    for (const e of elevations.slice(1)) {
      if (e - reference >= ELE_NOISE_M) {
        elevationGainMeters += e - reference;
        reference = e;
      } else if (e < reference) {
        reference = e;
      }
    }
  }

  // 所要時間: リアル自転車モデル (巡航速度は既定値 15km/h 相当で概算)。
  const estimatedDurationS = calculateRealisticCyclingDuration({
    distanceMeters: totalDistanceMeters,
    ascentMeters: elevationGainMeters,
  });

  const name = extractName(xml) ?? 'GPXコース';

  return {
    name,
    points,
    elevations,
    totalDistanceMeters,
    elevationGainMeters,
    estimatedDurationS: Number.isFinite(estimatedDurationS)
      ? estimatedDurationS
      : totalDistanceMeters / (15 * 1000 / 3600),
  };
}

/**
 * 保存された走行記録のトラックから「もう一度走る」用のコースを作る。
 *
 * ライドログの軌跡 (RideTrackPoint[]) を GPX 読み込みと同じ手順で
 * 間引きし、`loadGpxCourse` に渡せる GpxCourse に変換する。
 *
 * - 所要時間: 記録の正味走行時間 (オートポーズ除外) を優先し、
 *   無いときはリアル自転車モデルで概算する
 * - 名前: 記録のルート名、無ければ日時ラベル
 *
 * @param name コース名 (ルート名 or 日時ラベル)。
 * @param track ライドログの座標トラック (速度は使わない)。
 * @param meta 正味走行時間 (秒)・標高ゲインを引き継ぐときの値。
 */
export function courseFromRideTrack(
  name: string,
  track: { latitude: number; longitude: number; elevation: number | null }[],
  meta: { movingDurationS: number | null; elevationGainMeters: number | null },
): GpxCourse {
  interface TaggedPoint extends Coordinate {
    ele: number | null;
  }

  const raw: TaggedPoint[] = track.map((point) => ({
    latitude: point.latitude,
    longitude: point.longitude,
    ele: point.elevation,
  }));

  if (raw.length < 2) {
    throw new Error('この記録には軌跡がありません');
  }

  const simplified = resampleByDistance(
    douglasPeucker(raw, SIMPLIFY_TOLERANCE_M),
    MAX_POINTS,
  );
  const points: Coordinate[] = simplified.map(({ latitude, longitude }) => ({
    latitude,
    longitude,
  }));

  const eles = simplified.map((p) => p.ele);
  const elevations =
    eles.some((e) => e != null) && eles.every((e) => e != null)
      ? (eles as number[])
      : null;

  const cumulative = cumulativeOfCoords(points);
  const totalDistanceMeters = cumulative[cumulative.length - 1];

  // 標高: 記録の値を引き継ぐ。取れないときは概算する。
  let elevationGainMeters = meta.elevationGainMeters ?? 0;
  if (elevations == null || meta.elevationGainMeters == null) {
    elevationGainMeters = 0;
    if (elevations) {
      let reference = elevations[0];
      for (const e of elevations.slice(1)) {
        if (e - reference >= ELE_NOISE_M) {
          elevationGainMeters += e - reference;
          reference = e;
        } else if (e < reference) {
          reference = e;
        }
      }
    }
  }

  // 所要時間: 記録の正味走行時間をそのまま使う (同じコースを同じ強度で)。
  const fallbackS = calculateRealisticCyclingDuration({
    distanceMeters: totalDistanceMeters,
    ascentMeters: elevationGainMeters,
  });
  const estimatedDurationS = meta.movingDurationS ?? fallbackS;

  return {
    name,
    points,
    elevations,
    totalDistanceMeters,
    elevationGainMeters,
    estimatedDurationS: Number.isFinite(estimatedDurationS)
      ? estimatedDurationS
      : totalDistanceMeters / (15 * 1000 / 3600),
  };
}
