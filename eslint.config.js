// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // アプリのコード以外（生成物・別プロジェクト）は lint の対象外にする。
    // - dist/                : ビルド生成物
    // - android/ ios/        : prebuild で生成されるネイティブコード
    // - yigitzra1n/          : 同居している別プロジェクト（Python venv を含む）
    // - 2077751921/          : 音声パックの元データ（.sii）
    ignores: ['dist/*', 'android/*', 'ios/*', 'yigitzra1n/*', '2077751921/*'],
  },
  {
    // scripts/ には Node.js で動く補助スクリプトを置いている。
    // アプリのコードではないので、Node 側のグローバルを宣言する。
    files: ['scripts/**/*.{js,mjs,cjs,ts,tsx}'],
    languageOptions: {
      globals: {
        Buffer: 'readonly',
        console: 'readonly',
        process: 'readonly',
      },
    },
  },
]);
