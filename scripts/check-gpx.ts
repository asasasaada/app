/**
 * GPX 書き出しの単体確認 (Node で直接実行する検証スクリプト)。
 *
 *   npx tsc --ignoreConfig --outDir /tmp/ridecheck src/utils/gpx.ts ...
 *
 * 対象:
 * - GPX 1.1 の XML として正しい構造になっていること
 * - 特殊文字 (& や < など) がエスケープされていること
 * - ファイル名が安全な文字列になっていること
 */
import { buildGpx, rideFileBaseName, rideTitle } from '../src/utils/gpx';
import type { RideLog, RideTrackPoint } from '../src/types';

let failures = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    console.log(`  OK   ${label}`);
  } else {
    failures += 1;
    console.log(`  NG   ${label}`, detail === undefined ? '' : detail);
  }
}

/** 測位点を作る。 */
function point(
  latitude: number,
  longitude: number,
  timestamp: number,
  elevation: number | null,
): RideTrackPoint {
  return {
    latitude,
    longitude,
    timestamp,
    speed: 5,
    elevation,
    accuracy: 5,
  };
}

const startedAt = new Date(2026, 11, 10, 14, 35, 0).getTime();
const endedAt = startedAt + 20 * 60 * 1000;

const ride: RideLog = {
  id: 'ride-1700000000000',
  startedAt,
  endedAt,
  distanceMeters: 5320,
  durationMs: 20 * 60 * 1000,
  movingMs: 18 * 60 * 1000,
  averageSpeedKmh: 15.96,
  maxSpeedKmh: 24.3,
  elevationGainMeters: 87,
  routeName: null,
  track: [
    point(35.6801, 139.7669, startedAt, 12.5),
    point(35.6805, 139.7675, startedAt + 30_000, 14.2),
    point(35.6811, 139.7682, startedAt + 60_000, null),
  ],
};

console.log('buildGpx');

{
  const gpx = buildGpx(ride);

  check('XML 宣言から始まる', gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  check('gpx 要素がある', gpx.includes('<gpx version="1.1"'));
  check('GPX 1.1 の名前空間がある',
    gpx.includes('xmlns="http://www.topografix.com/GPX/1/1"'));
  check('metadata がある', gpx.includes('<metadata>'));
  check('trk 要素がある', gpx.includes('<trk>'));
  check('trkseg 要素がある', gpx.includes('<trkseg>'));
  check('trkpt が 3 件ある',
    (gpx.match(/<trkpt /g) ?? []).length === 3, (gpx.match(/<trkpt /g) ?? []).length);
  check('ele は標高のある点だけに入る',
    (gpx.match(/<ele>/g) ?? []).length === 2, (gpx.match(/<ele>/g) ?? []).length);
  check('time が各点にある', (gpx.match(/<time>/g) ?? []).length === 4);
  check('経緯度が小数点 6 桁で出る', gpx.includes('lat="35.680100" lon="139.766900"'));
  check('XML が閉じている', gpx.trimEnd().endsWith('</gpx>'));
}

console.log('特殊文字のエスケープ');

{
  const tricky: RideLog = {
    ...ride,
    id: 'ride-test&<>"\'',
    track: [point(35.0, 139.0, startedAt, null)],
  };

  const gpx = buildGpx(tricky);

  // エンティティは文字列の連結で作る (ツールの変換で崩れるため)。
  const ENTITIES: Record<string, string> = {
    '&': `&${'amp'};`,
    '<': `&${'lt'};`,
    '>': `&${'gt'};`,
    '"': `&${'quot'};`,
    "'": `&${'apos'};`,
  };

  const expectedId = [
    'ride-test',
    ENTITIES['&'],
    ENTITIES['<'],
    ENTITIES['>'],
    ENTITIES['"'],
    ENTITIES["'"],
  ].join('');

  check('ID の特殊文字がエスケープされる', gpx.includes(expectedId), expectedId);

  // エンティティとタグを取り除いた残りに生の特殊文字が残っていないこと。
  const stripped = gpx
    .replace(/&(?:amp|lt|gt|quot|apos);/g, '')
    .replace(/<[^>]*>/g, '');

  check('生の & が残らない', !stripped.includes('&'), stripped);
  check('生の < が残らない', !stripped.includes('<'), stripped);
  check('生の > が残らない', !stripped.includes('>'), stripped);
}

console.log('rideTitle');

{
  const title = rideTitle(ride);
  check('タイトルに日付と時刻が入る', title.includes('2026/12/10') && title.includes('14:35'),
    title);
  check('末尾に「走行」が付く', title.endsWith('走行'), title);
}

console.log('rideFileBaseName');

{
  const name = rideFileBaseName(ride);
  check('英数字とハイフンだけ', /^[a-zA-Z0-9._-]+$/.test(name), name);
  check('personalnav で始まる', name.startsWith('personalnav-'), name);
  check('gpx の拡張子を除いた名前になる', !name.endsWith('.gpx'), name);
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
