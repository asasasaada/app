import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AnimatedSwitch } from '../components/AnimatedPrimitives';
import { ExperimentalGlassSection } from '../components/ExperimentalGlassSection';
import { SubScreen } from '../components/SubScreen';
import { DEMO_SPEEDS } from '../config';
import { useAppTheme, useThemeName } from '../hooks/useAppTheme';
import {
  ensurePersonalEtaProfileLoaded,
  resetPersonalEtaProfile,
} from '../services/personalEtaEngine';
import {
  personalEtaProfileSync,
  type PersonalEtaProfile,
} from '../utils/personalEta';
import { loadYahooClientId, saveYahooClientId } from '../services/yahooLocalSearch';
import {
  getRidePermissionStateAsync,
  requestNotificationPermissionAsync,
  requestRideBackgroundPermissionAsync,
  requestRideForegroundPermissionAsync,
} from '../services/rideRecording';
import { useSettingsStore } from '../store/useSettingsStore';
import { radius, shadow, spacing } from '../theme';
import type { AppSettings, CyclingPace, ThemePreference, TravelMode } from '../types';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
  icon?: IoniconName;
}

/**
 * 設定画面。
 *
 * 配色・既定の移動手段・デモ走行の速度・音声案内・画面スリープ防止を
 * ここで変更する。変更はすぐに端末へ保存され、アプリ全体へ反映される。
 */
export function SettingsScreen(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);

  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    update({ [key]: value } as Partial<AppSettings>);
  };

  /**
   * 自動走行レコーディングを ON / OFF にする。
   *
   * ON にするときは必要な権限を順に取る。
   * Android 11 以降ではバックグラウンド権限の要求で
   * 「位置情報の設定画面」が開くので、先に利用者へ案内する。
   */
  const handleAutoRideRecording = async (value: boolean) => {
    if (!value) {
      set('autoRideRecording', false);
      return;
    }

    const foregroundGranted = await requestRideForegroundPermissionAsync();
    if (!foregroundGranted) {
      Alert.alert(
        '位置情報が使えません',
        '自動走行レコーディングには位置情報の許可が必要です。\n設定アプリから許可してください。',
      );
      return;
    }

    // 記録中にお知らせを出すため、通知の許可も取る (Android 13 以降で必要)。
    await requestNotificationPermissionAsync();

    // 監視は ON にしておく。権限が足りていなければ、あとでアプリが
    // 前面に戻ったときの権限確認で停止する。
    set('autoRideRecording', true);

    const permission = await getRidePermissionStateAsync();
    if (permission === 'background') return;

    const proceed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        '位置情報の「常に許可」が必要です',
        '次の画面で位置情報のアクセスを「常に許可」にしてください。\n' +
          '許可するまで、バックグラウンドでの走行記録はできません。',
        [
          { text: 'キャンセル', style: 'cancel', onPress: () => resolve(false) },
          { text: '設定へ移動', onPress: () => resolve(true) },
        ],
      );
    });

    if (!proceed) {
      set('autoRideRecording', false);
      return;
    }

    await requestRideBackgroundPermissionAsync();
  };

  return (
    <SubScreen title="設定">
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        showsVerticalScrollIndicator={false}
      >
        {/* --- 外観 --- */}
        <Section title="外観" icon="color-palette-outline">
          <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
            配色はアプリ全体に反映されます。
          </Text>
          <SegmentRow<ThemePreference>
            options={[
              { value: 'system', label: 'システム', icon: 'phone-portrait-outline' },
              { value: 'light', label: 'ライト', icon: 'sunny-outline' },
              { value: 'dark', label: 'ダーク', icon: 'moon-outline' },
            ]}
            value={settings.theme}
            onChange={(value) => set('theme', value)}
          />
        </Section>

        {/* --- 試験的機能 (Liquid Glass) --- */}
        <ExperimentalGlassSection
          liquidGlassDesign={settings.liquidGlassDesign}
          onChangeLiquidGlassDesign={(value) =>
            set('liquidGlassDesign', value)
          }
        />

        {/* --- ルート --- */}
        <Section title="ルート" icon="map-outline">
          <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
            目的地を選んだとき、最初に選ぶ移動手段です。
          </Text>
          <SegmentRow<TravelMode>
            options={[
              { value: 'cycling', label: '自転車', icon: 'bicycle' },
              { value: 'walking', label: '徒歩', icon: 'walk' },
              { value: 'driving', label: '車', icon: 'car' },
            ]}
            value={settings.defaultTravelMode}
            onChange={(value) => set('defaultTravelMode', value)}
          />

          <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
            自転車ルートの所要時間計算に使う巡航ペース (km/h) です。
            坂道・曲がり角・信号待ちの補正と合わせて反映されます。
          </Text>
          <SegmentRow<CyclingPace>
            options={[
              { value: 'slow', label: 'ゆっくり 9', icon: 'speedometer-outline' as IoniconName },
              { value: 'normal', label: 'ふつう 10', icon: 'speedometer-outline' as IoniconName },
              { value: 'fast', label: '速め 14', icon: 'speedometer-outline' as IoniconName },
            ]}
            value={settings.cyclingPace}
            onChange={(value) => set('cyclingPace', value)}
          />
        </Section>

        {/* --- 地図 --- */}
        <Section title="地図" icon="layers-outline">
          <ToggleRow
            title="3D建物表示 (立体マップ)"
            description={
              settings.showBuildings3D
                ? '建物を立体的に表示し、2本指で上下にドラッグすると地図を傾けられます'
                : 'オフ (軽量な平面マップ・チルト操作は無効)'
            }
            value={settings.showBuildings3D}
            onChange={(value) => set('showBuildings3D', value)}
          />
          <ToggleRow
            title="3D地形起伏・太陽影 (テレイン)"
            description={
              settings.showTerrain3D
                ? '山や谷に起伏の陰影を描き、時間帯で光の色が変わります (朝夕は暖色・夜は月明かり風)'
                : 'オフ (陰影なしのフラットな地図)'
            }
            value={settings.showTerrain3D}
            onChange={(value) => set('showTerrain3D', value)}
          />
          <Text style={[styles.footnote, { color: palette.textMuted }]}>
            3D 表示は建物の多い区域でGPU負荷が上がります。{'\n'}
            傾きは最大 60° まで、地図を 2 本指で上下にドラッグして調整します。{'\n'}
            地形の立体隆起は Web 版のみで、Android 版では陰影で立体感を出します。
            重いときは「3D地形起伏・太陽影」をオフにすると軽くなります。
          </Text>
        </Section>

        {/* --- デモ走行 --- */}
        <Section title="デモ走行" icon="flask-outline">
          <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
            GPS が効かない室内で擬似的に走行する速さです。
          </Text>
          <SegmentRow<number>
            options={DEMO_SPEEDS.map((speed) => ({
              value: speed,
              label: `${speed}倍`,
              icon: 'speedometer-outline' as IoniconName,
            }))}
            value={settings.demoSpeed}
            onChange={(value) => set('demoSpeed', value as AppSettings['demoSpeed'])}
          />
        </Section>

        {/* --- 音声案内 --- */}
        <Section title="音声案内" icon="volume-high-outline">
          <ToggleRow
            title="音声ガイド"
            description={
              settings.voiceMuted
                ? 'ミュート中 (音声ガイドを再生しません)'
                : '音声ガイドを再生します'
            }
            value={!settings.voiceMuted}
            onChange={(value) => set('voiceMuted', !value)}
          />
          <ToggleRow
            title="メディアコントローラー表示"
            description="再生中のアプリ (YouTube Music / Spotify など) を操作するバーを表示します"
            value={settings.showMediaControls}
            onChange={(value) => set('showMediaControls', value)}
          />
        </Section>

        {/* --- 走行記録 --- */}
        <Section title="走行記録" icon="bicycle-outline">
          <Text style={[styles.sectionHint, { color: palette.textMuted }]}>
            時速 6.5km/h 以上が 10 秒続くと自動記録を開始し、6km/h 未満が 90 秒続くと記録を
            終了して保存します。時速 38km/h 以上が 15 秒続くと「車・電車移動」と判定して、
            自動停止して履歴から除外します。
          </Text>
          <ToggleRow
            title="自動走行レコーディング"
            description={
              settings.autoRideRecording
                ? '移動すると自動で走行を記録します'
                : 'オフ (記録しません)'
            }
            value={settings.autoRideRecording}
            onChange={(value) => {
              void handleAutoRideRecording(value);
            }}
          />
          <Text style={[styles.footnote, { color: palette.textMuted }]}>
            バックグラウンドで記録するには、位置情報のアクセスを「常に許可」にする必要があります。
            {'\n'}記録した走行はメニューの「走行記録」から確認・共有できます。
          </Text>
        </Section>

        {/* --- 画面 --- */}
        <Section title="画面" icon="phone-portrait-outline">
          <ToggleRow
            title="画面スリープ防止"
            description="ナビ中に画面を消灯させません"
            value={settings.preventScreenSleep}
            onChange={(value) => set('preventScreenSleep', value)}
          />
          <ToggleRow
            title="ナビ中のPiPボタン表示"
            description="小窓 (ピクチャーインピクチャー) へ切り替えるボタンを表示します"
            value={settings.showPipButton}
            onChange={(value) => set('showPipButton', value)}
          />
          <ToggleRow
            title="ナビ中の画面輝度自動調整"
            description="ナビ中は画面を明るくし、終了すると元の明るさへ戻します"
            value={settings.autoBrightness}
            onChange={(value) => set('autoBrightness', value)}
          />
          <Text style={[styles.footnote, { color: palette.textMuted }]}>
            PiP は Android 12 以降の端末でのみ使えます。{'\n'}
            小窓の中は「地図 ＋ 次の曲がり角と距離」だけの表示になります。{'\n'}
            バッテリー残量が 20% 以下になると、自動で画面輝度を抑えて省電力モードへ切り替えます。
          </Text>
        </Section>

        {/* --- パーソナル到着予想 (脚力学習) --- */}
        <Section title="パーソナル到着予想（脚力学習）" icon="speedometer-outline">
          <PersonalEtaProfileRow />
        </Section>

        {/* --- Yahoo! ローカルサーチ (通常の場所・店舗検索用) --- */}
        <Section title="Yahoo! ローカルサーチ" icon="business-outline">
          <YahooClientIdRow />
        </Section>
      </ScrollView>
    </SubScreen>
  );
}

/**
 * パーソナル到着予想 (脚力学習) の確認＆リセット行。
 *
 * 過去の走行ログから自動学習した **平坦 / 上り / 下りの平均巡航速度**
 * と学習データの件数 (ライド数・信号待ちデータ数) を表示し、
 * ワンタップで初期値へリセットできる。
 */
function PersonalEtaProfileRow(): React.JSX.Element {
  const palette = useAppTheme();
  const [profile, setProfile] = useState<PersonalEtaProfile>(() =>
    personalEtaProfileSync(),
  );
  const [justReset, setJustReset] = useState(false);

  // 表示時に最新の学習状態を読み込む (未学習ならバックフィルが走る)。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const loaded = await ensurePersonalEtaProfileLoaded();
      if (!cancelled) setProfile(loaded);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const speedRows: { label: string; value: string; icon: IoniconName }[] = [
    { label: '平坦', value: profile.flatSpeedKmh.toFixed(1), icon: 'remove' },
    { label: '上り', value: profile.uphillSpeedKmh.toFixed(1), icon: 'arrow-up' },
    { label: '下り', value: profile.downhillSpeedKmh.toFixed(1), icon: 'arrow-down' },
  ];

  return (
    <View>
      <View style={styles.etaSpeedRow}>
        {speedRows.map((row) => (
          <View
            key={row.label}
            style={[styles.etaSpeedCell, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}
          >
            <Ionicons name={row.icon} size={12} color={palette.accent} />
            <Text style={[styles.etaSpeedLabel, { color: palette.textMuted }]}>
              {row.label}
            </Text>
            <Text style={[styles.etaSpeedValue, { color: palette.text }]}>
              {row.value}
              <Text style={[styles.etaSpeedUnit, { color: palette.textMuted }]}> km/h</Text>
            </Text>
          </View>
        ))}
      </View>
      <Text style={[styles.footnote, { color: palette.textMuted }]}>
        {profile.learned
          ? `学習済みライド ${profile.learnedRideCount} 件・信号データ ${profile.signalSampleCount} 件 (平均待ち ${profile.averageSignalWaitSeconds} 秒)。走行記録を重ねるほど到着予想があなたの脚力に寄っていきます。`
          : 'まだ学習データがありません。走行記録を保存すると、平坦・上り・下りの平均速度を自動学習して到着予想に反映します。'}
      </Text>
      {profile.learned || profile.signalSampleCount > 0 ? (
        <Pressable
          style={({ pressed }) => [
            styles.etaResetButton,
            { backgroundColor: palette.surfaceAlt, borderColor: palette.border },
            pressed && styles.pressFeedback,
          ]}
          onPress={() => {
            Alert.alert(
              '学習データをリセット',
              '学習した速度・信号データを消して初期値に戻しますか？\n(走行記録そのものは消えません)',
              [
                { text: 'キャンセル', style: 'cancel' },
                {
                  text: 'リセット',
                  style: 'destructive',
                  onPress: () => {
                    void (async () => {
                      const fresh = await resetPersonalEtaProfile();
                      setProfile(fresh);
                      setJustReset(true);
                    })();
                  },
                },
              ],
            );
          }}
          accessibilityRole="button"
          accessibilityLabel="学習データを初期値へリセットする"
        >
          <Ionicons name="refresh-outline" size={13} color={palette.textMuted} />
          <Text style={[styles.etaResetText, { color: palette.textMuted }]}>
            学習データをリセット
          </Text>
        </Pressable>
      ) : null}
      {justReset ? (
        <Text style={[styles.footnote, { color: palette.textMuted }]}>
          リセットしました。次の走行記録から再び学習します。
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Yahoo! ローカルサーチ (YOLP) の Client ID 入力行。
 *
 * 通常の場所・店舗検索 (Yahoo! ローカルサーチ API) に使う
 * Yahoo! JAPAN のアプリケーション ID を保存する。マスク表示の
 * 切り替えつき。未入力でもエラーにはならず、OSM 検索で
 * 通常どおり動作する。
 */
function YahooClientIdRow(): React.JSX.Element {
  const palette = useAppTheme();
  const [clientId, setClientId] = useState('');
  const [visible, setVisible] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  // 起動時に保存済みの Client ID を読み込む。
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await loadYahooClientId();
      if (!cancelled) setClientId(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasValue = clientId.trim().length > 0;

  return (
    <View>
      <View style={[styles.clientIdField, { backgroundColor: palette.surfaceAlt, borderColor: palette.border }]}>
        <TextInput
          style={[styles.clientIdInput, { color: palette.text }]}
          value={clientId}
          onChangeText={(text) => {
            setClientId(text);
            setSavedAt(null);
          }}
          placeholder="Yahoo! JAPAN の Client ID"
          placeholderTextColor={palette.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!visible}
          accessibilityLabel="Yahoo! ローカルサーチの Client ID"
        />
        <Pressable
          onPress={() => setVisible((current) => !current)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={visible ? 'Client ID を隠す' : 'Client ID を表示する'}
        >
          <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={17} color={palette.textMuted} />
        </Pressable>
      </View>
      <Pressable
        style={({ pressed }) => [
          styles.clientIdSave,
          { backgroundColor: hasValue ? palette.accent : palette.surfaceAlt },
          pressed && styles.pressFeedback,
        ]}
        onPress={() => {
          void (async () => {
            await saveYahooClientId(clientId);
            setSavedAt(Date.now());
          })();
        }}
        accessibilityRole="button"
        accessibilityLabel="Yahoo! Client ID を保存する"
      >
        <Ionicons
          name="save-outline"
          size={13}
          color={hasValue ? palette.onAccent : palette.textMuted}
        />
        <Text
          style={[
            styles.clientIdSaveText,
            { color: hasValue ? palette.onAccent : palette.textMuted },
          ]}
        >
          Client ID を保存
        </Text>
      </Pressable>
      <Text style={[styles.footnote, { color: palette.textMuted }]}>
        {savedAt != null
          ? '保存しました。通常の場所・店舗検索に使われます。'
          : hasValue
            ? '保存すると、Yahoo! ローカルサーチでの店舗検索精度が上がります。'
            : '未入力でもエラーになりません。OSM 検索で動作します。'}
      </Text>
    </View>
  );
}

/** 設定の区分。 */
function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: IoniconName;
  children: React.ReactNode;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Ionicons name={icon} size={15} color={palette.accent} />
        <Text style={[styles.sectionTitle, { color: palette.text }]}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

/** いくつかの選択肢から 1 つを選ぶ行。 */
function SegmentRow<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
}): React.JSX.Element {
  const palette = useAppTheme();
  const themeName = useThemeName();
  // iOS 風セグメントの選択ピルの背景 (ライト: 白 / ダーク: やや明るいスレート)。
  const selectedPillBackground = themeName === 'dark' ? '#475569' : '#FFFFFF';

  return (
    <View style={[styles.segmentRow, { backgroundColor: palette.surfaceAlt }]}>
      {options.map((option) => {
        const selected = option.value === value;

        return (
          <Pressable
            key={String(option.value)}
            style={({ pressed }) => [
              styles.segment,
              selected
                ? { backgroundColor: selectedPillBackground, ...shadow(1) }
                : { backgroundColor: 'transparent' },
              pressed && !selected && styles.segmentPressed,
            ]}
            onPress={() => onChange(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
          >
            {option.icon ? (
              <Ionicons
                name={option.icon}
                size={14}
                color={selected ? palette.accent : palette.textMuted}
              />
            ) : null}
            <Text
              style={[
                styles.segmentText,
                { color: selected ? palette.text : palette.textSecondary },
                selected && styles.segmentTextSelected,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** ON / OFF を切り替える行。 */
function ToggleRow({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}): React.JSX.Element {
  const palette = useAppTheme();

  return (
    <View
      style={[
        styles.toggleRow,
        { backgroundColor: palette.surface, borderColor: palette.border },
        shadow(1),
      ]}
    >
      <View style={styles.toggleBody}>
        <Text style={[styles.toggleTitle, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.toggleDescription, { color: palette.textMuted }]}>
          {description}
        </Text>
      </View>

      {/* ノブがスプリングで滑り、トラック色がふんわり切替わる共通スイッチ。 */}
      <AnimatedSwitch value={value} onValueChange={onChange} accessibilityLabel={title} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.lg,
    gap: spacing.xl,
  },
  section: {
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.xs,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  sectionHint: {
    fontSize: 12,
    paddingHorizontal: spacing.xs,
  },
  segmentRow: {
    flexDirection: 'row',
    gap: 0,
    padding: 3,
    borderRadius: radius.pill,
  },
  segment: {
    flex: 1,
    height: 34,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segmentPressed: {
    opacity: 0.6,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
  },
  segmentTextSelected: {
    fontWeight: '800',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  toggleBody: {
    flex: 1,
    gap: 2,
  },
  toggleTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  toggleDescription: {
    fontSize: 12,
    lineHeight: 17,
  },
  footnote: {
    fontSize: 11,
    lineHeight: 16,
    paddingHorizontal: spacing.xs,
  },
  /** Yahoo! Client ID の入力欄。 */
  clientIdField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  clientIdInput: {
    flex: 1,
    fontSize: 12.5,
    paddingVertical: 0,
  },
  clientIdSave: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 32,
    borderRadius: 10,
    marginTop: 8,
  },
  pressFeedback: {
    opacity: 0.8,
  },
  clientIdSaveText: {
    fontSize: 12,
    fontWeight: '700',
  },
  /** 脚力学習の 3 帯速度 (平坦 / 上り / 下り) のセル並び。 */
  etaSpeedRow: {
    flexDirection: 'row',
    gap: 6,
  },
  etaSpeedCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  etaSpeedLabel: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  etaSpeedValue: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  etaSpeedUnit: {
    fontSize: 9.5,
    fontWeight: '600',
  },
  etaResetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 30,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 8,
  },
  etaResetText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
