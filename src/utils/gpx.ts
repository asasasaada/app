import type { RideLog } from '../types';

/**
 * GPX 1.1 の XML を組み立てる。
 *
 * 外部アプリへ共有できる標準フォーマット。
 * 多くのサイクリングアプリが `.gpx` を取り込めるので、書き出し先として使う。
 */

/**
 * XML の特殊文字と、そのエスケープ後の表記。
 *
 * `&` などを直接書くとツールの変換で崩れるため、
 * エンティティの末尾だけ文字列として連結する。
 */
const XML_ENTITIES: Record<string, string> = {
  '&': `&${'amp'};`,
  '<': `&${'lt'};`,
  '>': `&${'gt'};`,
  '"': `&${'quot'};`,
  "'": `&${'apos'};`,
};

/** XML の特殊文字をエスケープする。 */
function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ENTITIES[char] ?? char);
}

/** epoch ms を ISO8601 (UTC) の形式にする。 */
function toIso8601(epochMs: number): string {
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return '1970-01-01T00:00:00.000Z';
  return date.toISOString();
}

/** 走行記録のタイトル (「2026/12/10 14:35 走行」)。 */
export function rideTitle(ride: Pick<RideLog, 'startedAt'>): string {
  const date = new Date(ride.startedAt);
  if (Number.isNaN(date.getTime())) return 'VeloMap 走行';

  const yyyy = date.getFullYear();
  const mm = `${date.getMonth() + 1}`.padStart(2, '0');
  const dd = `${date.getDate()}`.padStart(2, '0');
  const hh = `${date.getHours()}`.padStart(2, '0');
  const mi = `${date.getMinutes()}`.padStart(2, '0');

  return `${yyyy}/${mm}/${dd} ${hh}:${mi} 走行`;
}

/** ファイル名に使う文字列 (記号や空白を除く)。 */
export function rideFileBaseName(ride: Pick<RideLog, 'id' | 'startedAt'>): string {
  const date = new Date(ride.startedAt);
  const stamp = Number.isNaN(date.getTime())
    ? 'ride'
    : [
        date.getFullYear(),
        `${date.getMonth() + 1}`.padStart(2, '0'),
        `${date.getDate()}`.padStart(2, '0'),
        '-',
        `${date.getHours()}`.padStart(2, '0'),
        `${date.getMinutes()}`.padStart(2, '0'),
      ].join('');

  return `personalnav-${stamp}-${ride.id}`.replace(/[^a-zA-Z0-9._-]/g, '-');
}

/**
 * GPX 1.1 の XML 文字列を返す。
 *
 * 1 走行を 1 つの `<trk>` (トラック) として書き出す。
 */
export function buildGpx(ride: RideLog): string {
  const lines: string[] = [];

  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    '<gpx version="1.1" creator="PersonalNav" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
  );

  lines.push('  <metadata>');
  lines.push(`    <name>${escapeXml(rideTitle(ride))}</name>`);
  lines.push(`    <desc>PersonalNav 走行記録 (${escapeXml(ride.id)})</desc>`);
  lines.push(`    <time>${toIso8601(ride.startedAt)}</time>`);
  lines.push('  </metadata>');

  lines.push('  <trk>');
  lines.push(`    <name>${escapeXml(rideTitle(ride))}</name>`);
  lines.push('    <type>cycling</type>');
  lines.push('    <trkseg>');

  for (const point of ride.track) {
    lines.push(
      `      <trkpt lat="${point.latitude.toFixed(6)}" lon="${point.longitude.toFixed(6)}">`,
    );
    if (point.elevation != null && Number.isFinite(point.elevation)) {
      lines.push(`        <ele>${point.elevation.toFixed(1)}</ele>`);
    }
    lines.push(`        <time>${toIso8601(point.timestamp)}</time>`);
    lines.push('      </trkpt>');
  }

  lines.push('    </trkseg>');
  lines.push('  </trk>');
  lines.push('</gpx>');

  return `${lines.join('\n')}\n`;
}
