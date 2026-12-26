import { memo } from 'react';

/**
 * ネイティブ (Android / iOS) 用のスタブ。
 *
 * 「🧪 機能テスト・プレビュー」パネルは Web 環境限定のため、
 * 実体は `WebDebugPanel.web.tsx` に置き、ネイティブ側は
 * このスタブが解決される (メトロのプラットフォーム拡張子解決)。
 * ネイティブバンドルにはパネル本体のコードが入らず、
 * 画面にも何も表示されない。
 */
export const WebDebugPanel = memo(function WebDebugPanel(): null {
  return null;
});
