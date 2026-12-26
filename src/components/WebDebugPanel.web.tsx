import { Ionicons } from '@expo/vector-icons';
import React, { memo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppTheme } from '../hooks/useAppTheme';
import { AnimatedPressable, AnimatedSwitch, SpringIn } from './AnimatedPrimitives';
import { buildKochiSampleCourse } from '../services/debugSamples';
import { RAIN_PREVIEW_MESSAGE, RainBadge } from './RainIndicator';
import { SIGNAL_PREVIEW_TEXT, SignalPill } from './SignalPill';
import { useAppStore } from '../store/useAppStore';
import { useDebugPreviewStore } from '../store/useDebugPreviewStore';
import { useToastStore } from '../store/useToastStore';
import { glassBlur, shadow, spacing } from '../theme';

/**
 * **Web 限定**「🧪 機能テスト・プレビュー」パネル。
 *
 * Web ブラウザ上で v1.7.0 までの全機能を見た目と動作を
 * 机上で即座にプレビュー・検証するための軽量デバッグ
 * シミュレーター。`Platform.OS === 'web'` のときだけ
 * 何かを描画し、**Android ネイティブには一切表示されない**
 * (MapScreen はこのコンポーネントを常にマウントするが、
 * ネイティブでは null を返す)。
 *
 * 画面左下 (検索バーの少し上・地図操作の邪魔にならない位置) に
 * 半透明チップ `🧪 テスト` を置き、タップで展開する:
 *
 * - ① 信号予告プレビュー : 🚦 信号ピルを強制表示
 * - ② 雨雲接近バッジプレビュー : ☔ 降雨タイムリミット警告を強制表示
 * - ③ 軌跡逆再生サンプル起動 : 高知駅〜鏡川沿いのサンプル往路で逆再生ナビを開始
 * - ④ 走行HUDプレビュー : サイコンに 24.8km/h / +5.4% / 路面ガタガタ を強制再現
 *
 * ①②④はトグル (もう一度タップで OFF)、③はワンショット実行。
 * プレビューは実コンポーネント (`SignalPill` / `RainBadge` /
 * `SpeedMeter` / `GradientPill` / `SurfacePill`) を強制表示する
 * だけなので、見た目・挙動が本番と完全に一致する。
 */
export const WebDebugPanel = memo(function WebDebugPanel(): React.JSX.Element | null {
  const palette = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  // フックはプラットフォームに関係なく同じ順序で呼ぶ (rules-of-hooks)。
  // 値の「使用」だけを描画時にプラットフォームで判定する。
  const signalPreview = useDebugPreviewStore((state) => state.signalPreview);
  const rainPreview = useDebugPreviewStore((state) => state.rainPreview);
  const hudPreview = useDebugPreviewStore((state) => state.hudPreview);
  const toggle = useDebugPreviewStore((state) => state.toggle);

  // ネイティブでは何も出さない (二重ガード — MapScreen 側でも判定済み)。
  // フックはプラットフォームに関係なく同じ順序で呼ぶ (rules-of-hooks)。
  if (Platform.OS !== 'web') return null;

  /**
   * ③ 軌跡逆再生サンプル起動。
   *
   * 高知駅〜鏡川沿いのサンプル往路を生成して逆再生ナビを開始する。
   * デスクトップでは実 GPS が高知に無いので **デモ走行** として
   * 開始し、サンプルコース上を疑似現在地が動いて案内が進む様子を
   * その場で確認できる。
   */
  const startSampleReverseCourse = () => {
    const course = buildKochiSampleCourse();
    const store = useAppStore.getState();
    store.startReverseCourseNavigation(course);
    store.setDemoMode(true);
    useToastStore.getState().show('サンプル軌跡 (高知駅〜鏡川) で逆再生ナビを開始します');
    setExpanded(false);
  };

  return (
    <View style={styles.wrapper} pointerEvents="box-none">
      {expanded ? (
        <SpringIn fromScale={0.9} style={styles.menu}>
          <View style={[styles.menuCard, glassBlur, { backgroundColor: palette.sheet, borderColor: palette.border }, shadow(2)]}>
            <View style={styles.menuHeader}>
              <Text style={[styles.menuTitle, { color: palette.text }]}>🧪 機能テスト・プレビュー</Text>
              <Pressable
                onPress={() => setExpanded(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="テストパネルを閉じる"
              >
                <Ionicons name="close" size={18} color={palette.textMuted} />
              </Pressable>
            </View>

            {/* ① 信号予告プレビュー */}
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: palette.text }]}>① 信号予告プレビュー</Text>
                <Text style={[styles.rowNote, { color: palette.textMuted }]}>学習済み信号ピルを強制表示</Text>
              </View>
              <AnimatedSwitch
                value={signalPreview}
                onValueChange={() => toggle('signalPreview')}
                accessibilityLabel="信号予告プレビューを切り替える"
              />
            </View>
            {signalPreview ? (
              <View style={styles.previewBox}>
                <SignalPill forcedText={SIGNAL_PREVIEW_TEXT} />
              </View>
            ) : null}

            {/* ② 雨雲接近バッジプレビュー */}
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: palette.text }]}>② 雨雲接近バッジプレビュー</Text>
                <Text style={[styles.rowNote, { color: palette.textMuted }]}>降雨タイムリミット警告を強制表示</Text>
              </View>
              <AnimatedSwitch
                value={rainPreview}
                onValueChange={() => toggle('rainPreview')}
                accessibilityLabel="雨雲接近バッジプレビューを切り替える"
              />
            </View>
            {rainPreview ? (
              <View style={styles.previewBox}>
                <RainBadge message={RAIN_PREVIEW_MESSAGE} palette={palette} />
              </View>
            ) : null}

            {/* ③ 軌跡逆再生サンプル起動 (ワンショット) */}
            <AnimatedPressable
              style={({ pressed }) => [
                styles.actionRow,
                { backgroundColor: palette.accentSoft },
                pressed && { backgroundColor: palette.chip },
              ]}
              onPress={startSampleReverseCourse}
              accessibilityRole="button"
              accessibilityLabel="軌跡逆再生サンプルを起動する。高知駅から鏡川沿いのサンプル往路で逆再生ナビを開始する"
            >
              <Ionicons name="return-up-back" size={16} color={palette.accent} />
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: palette.text }]}>③ 軌跡逆再生サンプル起動</Text>
                <Text style={[styles.rowNote, { color: palette.textMuted }]}>
                  高知駅〜鏡川のサンプル往路で逆再生ナビ (デモ走行)
                </Text>
              </View>
              <Ionicons name="play" size={15} color={palette.accent} />
            </AnimatedPressable>

            {/* ④ 走行HUDプレビュー */}
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowLabel, { color: palette.text }]}>④ 走行HUDプレビュー</Text>
                <Text style={[styles.rowNote, { color: palette.textMuted }]}>
                  24.8km/h ・勾配 +5.4% ・路面ガタガタ
                </Text>
              </View>
              <AnimatedSwitch
                value={hudPreview}
                onValueChange={() => toggle('hudPreview')}
                accessibilityLabel="走行HUDプレビューを切り替える"
              />
            </View>
            {hudPreview ? (
              <Text style={[styles.hudNote, { color: palette.textMuted }]}>
                左上のサイコンに強制表示中 (バッジの下に勾配・路面ピル)
              </Text>
            ) : null}

          </View>
        </SpringIn>
      ) : null}

      {/* 展開チップ (常に最前面・半透明)。 */}
      <Pressable
        style={[styles.chip, glassBlur, { backgroundColor: palette.glass, borderColor: palette.border }, shadow(1)]}
        onPress={() => setExpanded((current) => !current)}
        accessibilityRole="button"
        accessibilityLabel={expanded ? '機能テスト・プレビューを閉じる' : '機能テスト・プレビューを開く'}
        accessibilityState={{ expanded }}
      >
        <Text style={[styles.chipText, { color: palette.text }]}>🧪 テスト</Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  /** 画面左下 (検索バーの少し上・地図操作の邪魔にならない位置)。 */
  wrapper: {
    position: 'absolute',
    left: 12,
    bottom: 28,
    zIndex: 30,
  },
  chip: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    alignSelf: 'flex-start',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  menu: {
    marginBottom: 8,
    width: 268,
  },
  menuCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: spacing.md,
  },
  menuHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  menuTitle: {
    fontSize: 13,
    fontWeight: '800',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
  },
  rowText: {
    flex: 1,
    gap: 1,
  },
  rowLabel: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  rowNote: {
    fontSize: 11,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    marginVertical: 4,
  },
  previewBox: {
    alignItems: 'flex-start',
    paddingBottom: 6,
  },
  hudNote: {
    fontSize: 10.5,
    paddingBottom: 4,
  },
});
