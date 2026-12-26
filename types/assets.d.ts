/**
 * 画像アセットの型宣言。
 *
 * Metro が PNG を数値 (`require` の戻り値) として解決するため、
 * `import xxx from './xxx.png'` の型をここで宣言する。
 */
declare module '*.png' {
  import type { ImageRequireSource } from 'react-native';

  const content: ImageRequireSource;
  export default content;
}

/**
 * 音声アセットの型宣言。
 *
 * 音声も画像と同じく Metro が数値 (`require` の戻り値) として解決する。
 * `metro.config.js` で 'ogg' を `assetExts` へ追加している。
 */
declare module '*.ogg' {
  const content: number;
  export default content;
}
