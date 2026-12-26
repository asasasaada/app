import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import type { AppPalette } from '../theme';
import { useAppStore } from '../store/useAppStore';
import { useDebugPreviewStore } from '../store/useDebugPreviewStore';
import { useLocationStore } from '../store/useLocationStore';
import { useSelectedRoute } from '../hooks/useActiveRoute';
import { fetchRainAlert, type RainAlert } from '../services/rainForecast';

/** Web プレビューで強制表示する雨予報のメッセージ。 */
export const RAIN_PREVIEW_MESSAGE =
  '☔ あと15分で雨予報（今出発なら到着までセーフ）';

/**
 * 雨予報バッジの見た目 (リーフ)。
 *
 * 絶対配置を含まないプレーンな行要素なので、地図上の
 * RainIndicator でも Web デバッグパネルのインライン
 * プレビューでも同じ見た目で使える。
 */
export function RainBadge({ message, palette }: { message: string; palette: AppPalette }): React.JSX.Element {
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: palette.glass,
          borderColor: palette.border,
        },
      ]}
    >
      <Ionicons name="rainy" size={14} color={palette.accent} />
      <Text style={[styles.text, { color: palette.text }]} numberOfLines={1}>
        {message}
      </Text>
    </View>
  );
}

/**
 * 「☔ 雨雲接近 ＆ 濡れずに到着タイムリミット」インジケーター。
 *
 * Open-Meteo の 15 分刻み降水予報で現在地と目的地の今後
 * {@link RAIN_LOOKAHEAD_MIN} 分をチェックし、降雨 (> 0.2mm) が
 * 予測されるときだけ上部に警告バッジを出す:
 *
 * - `☔ あと15分で雨予報 (今出発なら到着までセーフ)`
 * - `☔ 到着前に雨の可能性あり`
 *
 * 晴れ・曇天 (60 分以内に雨なし) のときは **非表示** — UI を
 * すっきり保つ。10 分間隔で再取得する (API キー不要・無料)。
 *
 * 表示場所: ルート確認画面 (route_select) とナビ走行中 (navigating)。
 * 位置は WindIndicator と同じ右揃えの浮遊バッジ。
 *
 * **Web プレビュー**: Web 限定の「② 雨雲接近バッジプレビュー」
 * トグル ON 中は取得結果に関係なくサンプル文面を強制表示する。
 */
export const RainIndicator = memo(function RainIndicator(): React.JSX.Element | null {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const route = useSelectedRoute();
  const destination = useAppStore((state) => state.destination);
  const position = useLocationStore((state) => state.position);
  // Web 限定プレビュー (Android ネイティブでは常に false として扱う)。
  const rainPreview = useDebugPreviewStore((state) => state.rainPreview);

  /** 判定結果 (警告が要るときだけ非 null)。 */
  const [alert, setAlert] = useState<RainAlert | null>(null);

  // 現在地・目的地・ルートが変わったら判定し直す。以後 10 分間隔で更新。
  useEffect(() => {
    if (!position) {
      // 同期 setState は effect 本体で禁止されているためマイクロタスクへ逃がす。
      void Promise.resolve().then(() => setAlert(null));
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const judge = () => {
      void (async () => {
        // 到着までの推定時間 (分)。ルートが無いときは 30 分と仮定する。
        const etaMinutes = route ? Math.max(1, Math.round(route.duration / 60)) : 30;
        const result = await fetchRainAlert(
          { latitude: position.latitude, longitude: position.longitude },
          destination
            ? { latitude: destination.latitude, longitude: destination.longitude }
            : null,
          etaMinutes,
        );
        if (!cancelled) setAlert(result);
      })();
    };

    judge();
    const timer = setInterval(judge, 10 * 60 * 1000);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [position, destination, route]);

  // Web 限定プレビュー: トグル ON 中は取得結果に関係なく強制表示。
  const isForced = Platform.OS === 'web' && rainPreview;

  if (!alert && !isForced) return null;

  return (
    <View
      style={[styles.wrapper, { top: insets.top + 62 }]}
      pointerEvents="none"
      accessibilityLabel={isForced ? RAIN_PREVIEW_MESSAGE : alert!.message}
    >
      <RainBadge message={isForced ? RAIN_PREVIEW_MESSAGE : alert!.message} palette={palette} />
    </View>
  );
});

const styles = StyleSheet.create({
  /** WindIndicator と同じ: 左右いっぱいのラッパーで右端を揃える。 */
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'flex-end',
    paddingRight: 12,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '88%',
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    borderWidth: 1,
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
