import type { RideLog } from '../types';
import { buildGpx, rideFileBaseName } from '../utils/gpx';

/**
 * 走行記録を `.gpx` ファイルとして書き出す (Web 版)。
 *
 * ネイティブ版 (`rideExport.ts`) と同じ関数名で公開し、
 * Metro のプラットフォーム解決 (`rideExport.web.ts`) で差し替える。
 *
 * - GPX 文字列を Blob にして、隠し `<a download>` で即ダウンロードする
 * - `URL.createObjectURL` は不要になったら解放する
 *
 * ダウンロードが開始できたときは true を返す (呼び出し側でトーストを出す)。
 */
export async function shareRideAsGpx(ride: RideLog): Promise<boolean> {
  try {
    const gpx = buildGpx(ride);
    const blob = new Blob([gpx], { type: 'application/gpx+xml' });
    const url = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${rideFileBaseName(ride)}.gpx`;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    // 解放は次のタスクでよい (クリック処理が終わってから)。
    setTimeout(() => URL.revokeObjectURL(url), 0);

    return true;
  } catch (error) {
    console.warn('[RideExport] GPX のダウンロードに失敗しました', error);
    return false;
  }
}
