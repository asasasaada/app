/**
 * `expo-battery` の Web 版スタブ。
 *
 * expo-battery は Web 非対応のため、そのまま読み込むと
 * `addBatteryLevelListener()` が呼ばれた時点で例外になり
 * effect ごと落ちてしまう。Web では「残量不明」を返し、
 * 購読は即座に解除できるダミーを返すだけでよい
 * (省電力モードの自動切り替えは Web では動かさない)。
 *
 * Metro の Web ビルドでは `metro.config.js` の resolveRequest が
 * このファイルへ差し替える。Android のビルドには影響しない。
 */

/** 残量レベルの購読を解除する関数。 */
type BatterySubscription = { remove: () => void };

/** バッテリー残量が変化したときのイベント。 */
interface BatteryLevelEvent {
  batteryLevel: number;
}

/**
 * 端末のバッテリー残量 (0.0〜1.0) を返す。
 *
 * Web では取得できないので -1 (不明) を返す。
 * 呼び出し側 (`useScreenBrightness`) は `isLowBattery(-1)` が
 * false になるため、省電力モードには入らない。
 */
export async function getBatteryLevelAsync(): Promise<number> {
  return -1;
}

/** 残量変化の購読 (Web では何も通知しない)。 */
export function addBatteryLevelListener(
  _listener: (event: BatteryLevelEvent) => void,
): BatterySubscription {
  return { remove: () => undefined };
}
