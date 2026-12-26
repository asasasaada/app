/**
 * ルート所要時間バッジの画像 (PNG) を生成する。
 *
 * MapLibre の SymbolLayer は `icon-text-fit` でアイコンを文字幅に合わせて
 * 伸縮する。そのため画像は「幅を持つピル型の土台」として作り、
 * 文字は地図側に描画させる (アイコンには文字を焼き込まない)。
 *
 * 色はテーマ (ライト / ダーク) と選択状態ごとに 4 種類。
 * SDF ではない通常の RGBA 画像なので `icon-color` では色付けできず、
 * 色ごとにファイルを分けている。
 *
 *   node scripts/generate-badge-assets.mjs
 */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, '..', 'assets');

/** 画像の大きさ (px)。`icon-text-fit` で実際の表示サイズに伸縮される。 */
const WIDTH = 44;
const HEIGHT = 28;

/** ピル型形状の角丸半径 (px)。 */
const RADIUS = 8;

/** 1 ピクセルあたりのサブサンプル数 (アンチエイリアス用)。 */
const SAMPLES = 4;

/**
 * 生成する画像の一覧。
 *
 * 文字は地図側に描画させるため、画像は色と枠線だけの土台にする。
 * バッジはルート線の上に浮かせて描くため、地図の線やラベルに
 * 埋もれないよう枠線はすべて 2px の強い色に統一する。
 *
 * - ライト : 白地 + 青の枠 / 選択中は淡い青地 + 青の枠
 * - ダーク : 濃紺地 + 水色の枠 / 選択中は強い青地 + 水色の枠
 */
const VARIANTS = [
  {
    file: 'route-badge-light.png',
    fill: [255, 255, 255],
    border: [37, 99, 235],
    borderWidth: 2,
  },
  {
    file: 'route-badge-light-active.png',
    fill: [219, 234, 254],
    border: [37, 99, 235],
    borderWidth: 2,
  },
  {
    file: 'route-badge-dark.png',
    fill: [30, 41, 59],
    border: [96, 165, 250],
    borderWidth: 2,
  },
  {
    file: 'route-badge-dark-active.png',
    fill: [29, 78, 216],
    border: [96, 165, 250],
    borderWidth: 2,
  },
];

/**
 * 角丸長方形の符号付き距離。
 *
 * 内部なら負、外部なら正になる。
 */
function signedDistanceToRoundedRect(px, py, cx, cy, halfWidth, halfHeight, radius) {
  const qx = Math.abs(px - cx) - (halfWidth - radius);
  const qy = Math.abs(py - cy) - (halfHeight - radius);
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius
  );
}

/**
 * PNG を書き出す。
 *
 * 外部ライブラリを使わず、zlib と CRC32 だけで RGBA 画像を組み立てる。
 */
function encodePng(width, height, rgba) {
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[n] = c;
    }
    return table;
  })();

  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndData), 0);
    return Buffer.concat([length, typeAndData, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 6; // カラータイプ (RGBA)
  ihdr[10] = 0; // 圧縮方式
  ihdr[11] = 0; // フィルタ方式
  ihdr[12] = 0; // インターレース

  // 各走査線の先頭にフィルタ指定 (0 = None) を付ける。
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 1 つのバッジ画像を作る。 */
function renderBadge(fill, border, borderWidth) {
  const rgba = Buffer.alloc(WIDTH * HEIGHT * 4);

  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  // 画像端に 1px の余白を空けて、枠線が切れないようにする。
  const halfWidth = WIDTH / 2 - 1;
  const halfHeight = HEIGHT / 2 - 1;
  const innerHalfWidth = halfWidth - borderWidth;
  const innerHalfHeight = halfHeight - borderWidth;
  const innerRadius = Math.max(1, RADIUS - borderWidth);

  const step = 1 / SAMPLES;
  const offset = step / 2;

  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      let outerHits = 0;
      let innerHits = 0;

      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const px = x + offset + sx * step;
          const py = y + offset + sy * step;

          const outer = signedDistanceToRoundedRect(
            px,
            py,
            cx,
            cy,
            halfWidth,
            halfHeight,
            RADIUS,
          );
          if (outer > 0) continue;
          outerHits += 1;

          const inner = signedDistanceToRoundedRect(
            px,
            py,
            cx,
            cy,
            innerHalfWidth,
            innerHalfHeight,
            innerRadius,
          );
          if (inner <= 0) innerHits += 1;
        }
      }

      const total = SAMPLES * SAMPLES;
      const outerCoverage = outerHits / total;
      const innerCoverage = innerHits / total;
      const borderCoverage = outerCoverage - innerCoverage;

      const offset4 = (y * WIDTH + x) * 4;
      if (outerCoverage === 0) {
        // 透明なまま。
        rgba[offset4 + 3] = 0;
        continue;
      }

      // 枠線と塗り分け。境界付近は面積の大きい方を採用する。
      const useFill = innerCoverage >= borderCoverage;
      const color = useFill ? fill : border;

      rgba[offset4] = color[0];
      rgba[offset4 + 1] = color[1];
      rgba[offset4 + 2] = color[2];
      rgba[offset4 + 3] = Math.round(outerCoverage * 255);
    }
  }

  return rgba;
}

mkdirSync(OUT_DIR, { recursive: true });

for (const variant of VARIANTS) {
  const rgba = renderBadge(variant.fill, variant.border, variant.borderWidth);
  const png = encodePng(WIDTH, HEIGHT, rgba);
  const path = join(OUT_DIR, variant.file);
  writeFileSync(path, png);
  console.log(
    `生成しました: ${variant.file} (${WIDTH}x${HEIGHT}, 枠線 ${variant.borderWidth}px, ${png.length} bytes)`,
  );
}
