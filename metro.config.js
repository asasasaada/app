// Learn more: https://docs.expo.dev/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

/**
 * 音声ファイル (.ogg) を `require()` で読み込めるようにする。
 *
 * Metro の既定の `assetExts` には 'ogg' が含まれていないため、
 * ここに追加しないと `require('./x.ogg')` が解決できません。
 */
if (!config.resolver.assetExts.includes('ogg')) {
  config.resolver.assetExts.push('ogg');
}

// ※ Web 用の maplibre-gl worker は `public/` において静的に配信する
//   (metro.config.js でのアセット登録は不要)。

/**
 * Web ビルド専用のモジュール差し替え (ネイティブ専用モジュールのフォールバック)。
 *
 * - `@maplibre/maplibre-react-native` : Android/iOS は本物の MapLibre RN。
 *   Web ではブラウザ版 maplibre-gl で同じ API を再現した shim へ差し替える。
 * - `expo-battery` : Web 非対応のため、例外にならないスタブへ差し替える。
 *
 * `platform === 'web'` のときだけ効くので、Android のビルドには
 * 何の影響もない。shim 自体は `.web.tsx` / `.web.ts` という
 * Web 専用拡張子のファイルに置いてある。
 */
// 注意: 相対パスを返すと「呼び出し元ファイルからの相対」として解決されるため、
// プロジェクトルートからの絶対パスにしておく。
const WEB_MODULE_SHIMS = {
  '@maplibre/maplibre-react-native': path.resolve(
    __dirname,
    'src/shims/maplibre-web/index.web.tsx',
  ),
  'expo-battery': path.resolve(__dirname, 'src/shims/expo-battery/index.web.ts'),
  'expo-location': path.resolve(__dirname, 'src/shims/expo-location/index.web.ts'),
};

/** shim 自身の置き場所用 (shim から本物のモジュールを読むための例外)。 */
const SHIMS_ROOT = path.resolve(__dirname, 'src/shims');

const defaultResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web') {
    const shim = WEB_MODULE_SHIMS[moduleName];
    // shim の中からの import は本物へ解決する (無限ループ防止)。
    if (shim && !context.originatingPath?.startsWith(`${SHIMS_ROOT}/`)) {
      return context.resolveRequest(context, shim, platform);
    }
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
