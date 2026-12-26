/**
 * Web 版 maplibre-gl のための環境ポリフィル。
 *
 * このモジュールは `index.web.tsx` の **先頭** (maplibre-gl より前) で
 * import する。ES モジュールの import は記述順に評価されるため、
 * maplibre-gl のモジュール本体が動き出す前に確実に適用される。
 *
 * - `crypto.randomUUID`: `http://192.168.x.x` のように非 HTTPS (安全でない
 *   コンテキスト) で開いたブラウザでは提供されない。maplibre-gl は内部で
 *   UUID を生成するため、未定義のままでは `TypeError: n is not a function`
 *   が発生する。Math.random + Date.now を使った UUID v4 生成をフォールバック
 *   として定義する (用途は ID の一意性であり、暗号強度は要求されない)。
 */

if (
  typeof globalThis.crypto !== 'undefined' &&
  typeof globalThis.crypto.randomUUID !== 'function'
) {
  /** 乱数ビットを混ぜるための呼び出しカウンタ。 */
  let callCount = 0;

  /** 16 進数の乱数列を作る。 */
  const randomHex = (length: number): string => {
    let out = '';
    for (let i = 0; i < length; i += 1) {
      // Math.random に Date.now() の下位ビットと呼び出し回数を混ぜ、
      // 同一ミリ秒内の連続呼び出しでも偏りが出ないようにする。
      const noise = (Date.now() % 65521) + (callCount += 1);
      out += '0123456789abcdef'[Math.floor((Math.random() * 16 + noise) % 16)];
    }
    return out;
  };

  /** RFC 4122 version 4 形式の UUID。 */
  const randomUUID = (): string =>
    `${randomHex(8)}-${randomHex(4)}-4${randomHex(3)}-${randomHex(4)}-${randomHex(12)}`;

  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    value: randomUUID,
    configurable: true,
    writable: true,
  });
}
