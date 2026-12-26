#!/usr/bin/env node
/**
 * app.json と package.json のバージョン番号を patch だけ 1 増やす。
 *
 * 修正・機能追加のたびに `npm run version:bump` を実行し、
 * 画面下部のバージョン表示を自動で更新する。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const appJsonPath = join(root, 'app.json');
const pkgJsonPath = join(root, 'package.json');

const appJsonText = readFileSync(appJsonPath, 'utf8');
const pkgJsonText = readFileSync(pkgJsonPath, 'utf8');

const match = /"version"\s*:\s*"(\d+)\.(\d+)\.(\d+)"/.exec(appJsonText);
if (!match) {
  console.error('app.json の version が見つからないか、形式が不正です。');
  process.exit(1);
}

const [, major, minor, patch] = match;
const next = `${major}.${minor}.${Number(patch) + 1}`;

/** バージョン表記だけを書き換える (ほかの整形は変えない)。 */
function replaceVersion(text) {
  return text.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/, `$1${next}$2`);
}

writeFileSync(appJsonPath, replaceVersion(appJsonText));
writeFileSync(pkgJsonPath, replaceVersion(pkgJsonText));

console.log(`バージョンを ${match[0].match(/[\d.]+/)[0]} → ${next} に更新しました。`);
