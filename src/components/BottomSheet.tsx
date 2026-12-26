import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  type KeyboardEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../hooks/useAppTheme';
import { LiquidGlassOverlay } from './LiquidGlassOverlay';
import { absoluteFill, glassBlur, radius, shadow } from '../theme';

interface BottomSheetProps {
  visible: boolean;
  /**
   * シートが画面の高さを占める割合 (0〜1)。
   * **未指定のときはコンテンツの実高さに合わせる** (余白ゼロの
   * コンテンツフィットモード)。背後の地図を最大限に見せる。
   */
  heightRatio?: number;
  onClose: () => void;
  children: React.ReactNode;
  /** 上部のドラッグハンドル。 */
  showHandle?: boolean;
  /**
   * 背面に暗幕 (バックドロップ) を敷くか。
   *
   * **false にすると完全透明** — 背後の地図が本来の明るさで見え、
   * 地図のスクロール・ズーム・ピンのタップもすべて生きたままになる
   * (検索シートで使用。閉じるのはハンドルの下ドラッグ)。
   * 既定は true (メニューシートなど従来どおり暗幕 + タップで閉じる)。
   */
  dimBackdrop?: boolean;
  /**
   * キーボード表示中にシートをキーボードの上へ持ち上げるか。
   * **テキスト入力を含むシート (検索シート) だけ true にする。**
   * 入力を持たないシートで有効にすると、キーボードイベントの
   * 固着によってシートが画面の外へ押し出される恐れがあるため、
   * 既定は false。
   */
  liftForKeyboard?: boolean;
}

/** ハンドル領域の高さ (コンテンツフィット計算に使う)。 */
const HANDLE_AREA_HEIGHT = 24;

interface SheetState {
  /** 0 = 完全に隠れている, 1 = 完全に表示されている。 */
  progress: Animated.Value;
}

/**
 * 下からせり上がるボトムシート。
 *
 * 追加のネイティブ依存 (reanimated / gesture-handler) を使わず、
 * React Native の Animated + PanResponder だけで実装している。
 */
export function BottomSheet({
  visible,
  heightRatio,
  onClose,
  children,
  showHandle = true,
  dimBackdrop = true,
  liftForKeyboard = false,
}: BottomSheetProps): React.JSX.Element | null {
  const { height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const palette = useAppTheme();

  // --- シートの高さ ---
  // 比率指定モード: 画面高 × heightRatio。
  // コンテンツフィットモード (heightRatio 未指定): 中身の実高さ + ハンドル +
  // 安全余白。内容が変わると (検索結果が出るなど) 高さも追従する。
  //
  // **height は Animated.Value で動かさない** (plain な値)。
  // RN 標準 Animated のネイティブドライバは height を扱えず、さらに
  // 同じ Animated.View に JS 駆動 (height) とネイティブ駆動 (translateY)
  // のノードが混在すると
  // 「Style property 'height' is not supported by native animated module」/
  //  「moved to "native" earlier」エラーが発生するため。
  // 高さの変化は即時適用、開閉の滑らかさは translateY / opacity の
  // ネイティブ駆動アニメーションが担う。
  const [contentHeight, setContentHeight] = useState(220);
  const sheetHeight = useMemo(() => {
    if (heightRatio != null) return screenHeight * heightRatio;
    const fit = contentHeight + HANDLE_AREA_HEIGHT + insets.bottom;
    return Math.min(Math.max(fit, 160), screenHeight * 0.72);
  }, [heightRatio, contentHeight, insets.bottom, screenHeight]);

  // 描画ごとに新しい Animated.Value を作らず、保持したいので state の初期値にする。
  const [sheet] = useState<SheetState>(() => ({
    progress: new Animated.Value(0),
  }));

  // 閉じアニメーション (180ms のスライドアウト) が終わってから
  // 中身をアンマウントする。「ブツッと突然消える」違和感をなくし、
  // 閉じ切ったあとは木ごと下ろしてメモリを解放する。
  const [contentRendered, setContentRendered] = useState(visible);

  // --- キーボード追従 ---
  // キーボードが開いたら、シート全体をキーボードの高さ分だけ持ち上げる。
  // (エッジ・トゥ・エッジの Android ではウィンドウが縮まないため、
  //  何もしないとシートがキーボードの裏に隠れる)
  // iOS は willShow / WillHide で先回りし、Android は DidShow / DidHide を受ける。
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    const show = (event: KeyboardEvent) => {
      const height = event.endCoordinates.height;
      // 異常な高さ (画面の大半を占める値など) は無視する。
      if (height > 0 && height < screenHeight * 0.9) setKeyboardHeight(height);
    };
    const hide = () => setKeyboardHeight(0);
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', show),
      Keyboard.addListener('keyboardDidShow', show),
      Keyboard.addListener('keyboardWillHide', hide),
      Keyboard.addListener('keyboardDidHide', hide),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [screenHeight]);

  // 持ち上げは「キーボード連動を明示したシート (liftForKeyboard)」かつ
  // 表示中だけ効かせる。メニューシートなど入力を持たないシートは、
  // 過去のキーボードイベントが固着しても一切持ち上がらない。
  // 加えて「シート全体が画面内に収まる上限」でクランプするため、
  // 固着・異常値が起きてもシートの下端だけが画面外に出て
  // 中身が見えなくなることはない。
  const keyboardLift =
    liftForKeyboard && visible
      ? Math.min(keyboardHeight, Math.max(0, screenHeight - sheetHeight))
      : 0;

  // ドラッグ開始時の progress。イベントハンドラ内でのみ読み書きする。
  const dragStart = useRef(0);

  // アニメーションは **ネイティブドライバ** (useNativeDriver: true) で動かす。
  // opacity と translateY (transform) だけを動かすため GPU だけ完結し、
  // JS スレッドが塞いでいても開閉が滑らかに続く。
  // ネイティブ側で動いている値の現在値は JS から直接読めないため、
  // リスナーで毎フレーム受け取り、ドラッグ開始位置 (grant) に使う。
  useEffect(() => {
    const id = sheet.progress.addListener(({ value }) => {
      dragStart.current = value;
    });
    return () => sheet.progress.removeListener(id);
  }, [sheet]);

  useEffect(() => {
    if (visible) {
      // 開く: 下部から 240ms の減速カーブで滑り上がる (translateY + opacity)。
      // スプリングではなく時間指定の timing に統一し、開始から終了までの
      // 挙動を常に同じにする (環境によって開きが瞬間表示になる問題の防止)。
      // 完全に閉じきった状態 (contentRendered=false) からのオープンでは
      // 念のため 0 に戻してから上げ直す。
      if (!contentRendered) {
        sheet.progress.setValue(0);
      }
      Animated.timing(sheet.progress, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else {
      // 閉じる: 180ms で下方向へ素早く滑り落ち、完了後にアンマウント。
      Animated.timing(sheet.progress, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setContentRendered(false);
      });
    }
    // contentRendered は「完全に閉じきったか」の判定だけに使う
    // (true → false の一方向なので古い値でも安全)。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, sheet]);

  const panResponder = useMemo(
    () =>
      // dragStart はジェスチャーのコールバック内 (描画外) でのみ参照するため、
      // この lint ルールは誤検知。
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          // 実行中のアニメーションを止める。
          // 掴んだ瞬間の値はリスナー (dragStart) が常に最新を保っているので、
          // アニメーション途中からでもドラッグを引き継げる。
          sheet.progress.stopAnimation();
        },
        onPanResponderMove: (_, gesture) => {
          const next = Math.max(0, Math.min(1, dragStart.current - gesture.dy / sheetHeight));
          sheet.progress.setValue(next);
        },
        onPanResponderRelease: (_, gesture) => {
          // gesture.dy は掴んだ瞬間からの累積量なので、離した時点の進捗を復元できる。
          const current = Math.max(
            0,
            Math.min(1, dragStart.current - gesture.dy / sheetHeight),
          );
          if (current < 0.62 || gesture.vy > 0.7) {
            onClose();
          } else {
            Animated.spring(sheet.progress, {
              toValue: 1,
              useNativeDriver: true,
              damping: 20,
              stiffness: 190,
            }).start();
          }
        },
      }),
    [sheet, sheetHeight, onClose, dragStart],
  );

  const translateY = sheet.progress.interpolate({
    inputRange: [0, 1],
    outputRange: [sheetHeight, 0],
  });
  // 開閉に合わせた淡いフェード (opacity も native driver)。
  const sheetOpacity = sheet.progress.interpolate({
    inputRange: [0, 0.55, 1],
    outputRange: [0, 0.9, 1],
  });
  const backdropOpacity = sheet.progress.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 0.15, 1],
  });

  // 閉じアニメーションが完了したあとは丸ごと描画しない (中身をアンマウント)。
  if (!visible && !contentRendered) {
    return null;
  }

  return (
    <View style={absoluteFill} pointerEvents={visible ? 'box-none' : 'none'}>
      {/* 暗幕。dimBackdrop=false のときは一切描かず、地図を本来の明るさのまま出す。 */}
      {dimBackdrop && (
        <>
          <Animated.View
            style={[
              styles.backdrop,
              { opacity: backdropOpacity, backgroundColor: palette.overlay },
            ]}
            pointerEvents="none"
          />

          {/* 背面タップで閉じる (暗幕があるときだけ)。 */}
          <Pressable style={absoluteFill} onPress={onClose} accessibilityLabel="閉じる" />
        </>
      )}

      <Animated.View
        style={[
          styles.sheet,
          glassBlur,
          {
            // height は plain 値 (ネイティブ駆動ノードは transform のみ)。
            height: sheetHeight,
            // キーボードが開いている間はキーボードの真上に浮かせる。
            bottom: keyboardLift,
            paddingBottom: insets.bottom,
            backgroundColor: palette.sheet,
            opacity: sheetOpacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <LiquidGlassOverlay />
        {showHandle && (
          <View style={styles.handleArea} {...panResponder.panHandlers}>
            <View style={[styles.handle, { backgroundColor: '#CBD5E1' }]} />
          </View>
        )}
        {/* コンテンツフィットのために実高さを測る。
            (Android でレイアウト最適化に潰されないよう collapsable={false})
            比率指定モードのときは中身をシートいっぱいに広げる —
            こうしないと Yoga が自動高さの親の中で flex:1 の
            ScrollView を 0 高さに潰すことがある (メニューの項目が
            消えて見える症状の原因)。 */}
        <View
          collapsable={false}
          style={heightRatio != null ? styles.contentFlex : undefined}
          onLayout={(event) => {
            if (heightRatio != null) return;
            const h = Math.ceil(event.nativeEvent.layout.height);
            setContentHeight((previous) =>
              Math.abs(previous - h) > 0.5 ? h : previous,
            );
          }}
        >
          {children}
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...absoluteFill,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden',
    ...shadow(3),
  },
  handleArea: {
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
  },
  contentFlex: {
    flex: 1,
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
});
