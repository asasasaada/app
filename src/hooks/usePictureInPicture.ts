import { useEffect, useState } from 'react';
import { AppState, Dimensions, Platform, useWindowDimensions } from 'react-native';
import { PIP_MAX_HEIGHT } from '../config';
import {
  isPictureInPictureModeActive,
  isPictureInPictureSupported,
  subscribePictureInPictureMode,
} from '../services/pictureInPicture';

/**
 * PiP (小窓) 対応端末かどうか。
 *
 * Android 12 (API 31) 以降で使えるため、対応していない端末では
 * PiP ボタンを出さない。
 */
export function usePictureInPictureSupported(): boolean {
  // 対応可否は端末ごとに決まるので一度だけ調べる。
  const [supported] = useState(isPictureInPictureSupported);
  return supported;
}

/**
 * いま PiP (小窓) 表示中かどうか — **ネイティブ検知 + 寸法フォールバックの多重判定**。
 *
 * 検知は 4 重。どれか 1 つでも PiP を示したら即座に `true` (小窓専用 HUD へ切替)。
 *
 * 1. **ネイティブイベント** (最優先): Android 12 以降の実機では
 *    `onPipModeChanged` イベント (`ComponentActivity` の
 *    `onPictureInPictureModeChanged` リスナー経由) が届く。
 * 2. **AppState 変化 + 300ms ポーリング**: イベントの取りこぼしに備え、
 *    アプリのフォア/バックグラウンド復帰時と 300ms ごとに
 *    `activity.isInPictureInPictureMode` を直接読み直して同期する。
 * 3. **寸法フォールバック**: `useWindowDimensions()` の幅または高さが
 *    320dp 未満、もしくは高さが {@link PIP_MAX_HEIGHT} (350dp) 未満。
 * 4. **画面比フォールバック**: ウィンドウの高さが
 *    `Dimensions.get('screen').height * 0.45` を下回ったら無条件で PiP 中。
 *
 * `MainActivity` には画面系の `configChanges` を指定してあるので、
 * 小窓へ移行しても Activity は作り直さず、寸法だけが変わる。
 * (全画面へ戻ると寸法もイベントも自動的に元へ戻る)
 */
export function useIsPipWindow(): boolean {
  const { width, height } = useWindowDimensions();
  // ネイティブの現在状態で初期化し、以降はイベントとポーリングで追従する。
  const [nativePip, setNativePip] = useState(isPictureInPictureModeActive);

  useEffect(() => {
    // 実機 (Android 12+) ではイベントが正。解除関数を返して確実に購読停止。
    return subscribePictureInPictureMode(setNativePip);
  }, []);

  useEffect(() => {
    // Android でのみポーリング / AppState 同期が必要 (Web は寸法判定だけで十分)。
    if (Platform.OS !== 'android') return undefined;

    /** ネイティブの現在状態を読み直して同期する。 */
    const sync = (): void => {
      setNativePip(isPictureInPictureModeActive());
    };

    // フォアグラウンド復帰時 (OS ボタンで PiP から戻った直後など) にも即同期。
    const appStateSub = AppState.addEventListener('change', sync);
    // 300ms ごとのポーリングでイベント取りこぼしを吸収。
    const timer = setInterval(sync, 300);

    return () => {
      appStateSub.remove();
      clearInterval(timer);
    };
  }, []);

  // `Dimensions.get('screen')` は端末の物理画面 (PiP でも変わらない)。
  // ウィンドウ高さがその 45% を下回ったら小窓とみなす。
  const screenHeight = Dimensions.get('screen').height;

  return (
    nativePip ||
    width < 320 ||
    height < 320 ||
    height < PIP_MAX_HEIGHT ||
    height < screenHeight * 0.45
  );
}
