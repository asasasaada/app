/**
 * maplibre-gl の CSS を import するための型宣言。
 *
 * `index.web.tsx` で `import 'maplibre-gl/dist/maplibre-gl.css'` して
 * 地図コントロールのスタイルを読み込む (Metro の Web ビルドは CSS を
 * バンドルできる)。TypeScript の型としては存在しないので宣言だけ置く。
 */
declare module 'maplibre-gl/dist/maplibre-gl.css';
