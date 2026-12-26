import * as Location from 'expo-location';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import {
  CURRENT_POSITION_TIMEOUT_MS,
  LAST_KNOWN_MAX_AGE_MS,
  WATCH_POSITION_DISTANCE_M,
  WATCH_POSITION_INTERVAL_MS,
} from '../config';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';
import { observeForSignalStops } from '../services/signalSpots';

/**
 * コンパス更新を State へ反映するときの最小角度差 (度)。
 *
 * これ未満の揺れは間引く (ビームの見た目はほぼ変わらない)。
 */
const HEADING_MIN_DELTA_DEG = 3;

/** コンパス更新を State へ反映するときの最小間隔 (ms)。10fps 相当。 */
const HEADING_MIN_INTERVAL_MS = 100;

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return String(error);
}

// --- Web 版の静かなフォールバック -------------------------------------------
//
// ブラウザ (特に localhost 以外の http:// でのリモート閲覧や GPS 非搭載の
// デスクトップ PC) では、セキュリティ制限・権限拒否・タイムアウトで
// 位置情報の取得に失敗する。ネイティブと違って「設定アプリから許可」
// で解決できるとは限らないため、**エラーを出さずに静かにフォールバック
// 座標へ落ちる**。学校の PC やリモートブラウザでも周辺検索・ルート検索・
// デモ走行をすぐ試せるようにするための仕組み。

/** Web 版フォールバックの既定座標 (高知市周辺)。 */
const WEB_FALLBACK_COORDINATE = { latitude: 33.5597, longitude: 133.5311 };

/** 「前回取得した位置」を保存する localStorage のキー。 */
const WEB_LAST_POSITION_KEY = 'personalnav.web.lastPosition';

/** Web の localStorage から前回の位置を取り出す (使えなければ null)。 */
function loadWebLastPosition(): Location.LocationObject | null {
  if (Platform.OS !== 'web') return null;
  try {
    const raw = window.localStorage.getItem(WEB_LAST_POSITION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<{
      latitude: number;
      longitude: number;
      timestamp: number;
    }>;
    if (
      typeof parsed.latitude !== 'number' ||
      typeof parsed.longitude !== 'number' ||
      !Number.isFinite(parsed.latitude) ||
      !Number.isFinite(parsed.longitude)
    ) {
      return null;
    }
    return {
      coords: {
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        accuracy: null,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
    };
  } catch {
    // プライベートモード等で localStorage が使えないときは静かに諦める。
    return null;
  }
}

/** 実測の位置を Web の localStorage へ保存する (次回起動のフォールバック用)。 */
function saveWebLastPosition(coords: Location.LocationObjectCoords): void {
  if (Platform.OS !== 'web') return;
  try {
    window.localStorage.setItem(
      WEB_LAST_POSITION_KEY,
      JSON.stringify({
        latitude: coords.latitude,
        longitude: coords.longitude,
        timestamp: Date.now(),
      }),
    );
  } catch {
    // 保存できなくても動作に影響はない (静かに無視)。
  }
}

/**
 * Web 版で位置取得に失敗したときの静かなフォールバック。
 *
 * localStorage の前回位置があればそれを、なければ高知市周辺の
 * 既定座標を「現在地」としてセットする。エラー状態には**しない**
 * (赤いエラー表示も許可案内カードも出さない)。
 *
 * @returns フォールバックを適用したら true。
 */
function applyWebFallbackLocation(store: () => ReturnType<typeof useLocationStore.getState>, reason: string): boolean {
  if (Platform.OS !== 'web') return false;
  const saved = loadWebLastPosition();
  const fallback: Location.LocationObject =
    saved ??
    {
      coords: {
        latitude: WEB_FALLBACK_COORDINATE.latitude,
        longitude: WEB_FALLBACK_COORDINATE.longitude,
        accuracy: null,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      },
      timestamp: Date.now(),
    };
  const current = store();
  current.setPermission('granted');
  current.setError(null);
  applyLocation(fallback, 'fallback');
  current.setPhase(
    'live',
    `Web 版: ${reason} — ${saved ? '前回の位置' : '既定座標 (高知市周辺)'} を使用しています`,
  );
  return true;
}

/**
 * 待ち時間を制限するヘルパー。
 *
 * `expo-location` の `LocationOptions` には timeout が無いため、自前で実装する。
 * タイムアウトした時点で reject するが、元の Promise は裏で解決しうるので
 * 呼び出し側では「遅れて届いた結果も拾う」ようにしておく。
 */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} が ${ms / 1000} 秒以内に取得できませんでした。`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * 新しい測位結果を採用する。古い結果で上書きしないよう時刻で弾く。
 *
 * モジュール直下に置くのは、Web 版のフォールバック
 * (`applyWebFallbackLocation`) からも呼ぶため。
 */
const applyLocation = (
  location: Location.LocationObject,
  source: 'lastKnown' | 'current' | 'watch' | 'fallback',
): void => {
  const current = useLocationStore.getState();
  const timestamp = location.timestamp ?? Date.now();

  // 既に新しい測位を取得済みなら、古い測位で上書きしない。
  // (測位は 1Hz 以上で届くので、ここでログは出さない = 高頻度ループの
  //  コンソール出力は JS スレッドとバッテリーを無駄に食う)
  if (current.updatedAt != null && timestamp < current.updatedAt) {
    return;
  }

  // 実測の GPS 位置はデモ走行中も取りこぼさない。
  // (表示は疑似位置が優先され、解除後にそのまま実測へ戻れる)
  current.setPosition(
    {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
    },
    location.coords.accuracy,
    location.coords.speed,
    timestamp,
    // 標高 (m)。端末・測位方法によっては undefined/null
    // (サイコンが気圧計・ルート標高プロファイルへフォールバックする)。
    typeof location.coords.altitude === 'number' && Number.isFinite(location.coords.altitude)
      ? location.coords.altitude
      : null,
  );

  // 信号待ちスポットの自動学習 (実測の測位だけを通す。
  // デモ走行の疑似的な停止は observeForSignalStops 内で除外される)。
  void observeForSignalStops({
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    speed: location.coords.speed,
    timestamp,
  });

  // 取得元の表示はデモ走行中は「デモ」のままにする。
  if (!useAppStore.getState().isDemoMode) {
    current.setPositionSource(source);
  }

  // Web では実測の位置を保存しておき、次回起動時にフォールバック
  // として使う (デモ走行の疑似位置・フォールバック自身は保存しない)。
  if (
    Platform.OS === 'web' &&
    (source === 'current' || source === 'watch' || source === 'lastKnown')
  ) {
    saveWebLastPosition(location.coords);
  }
};

/**
 * 位置情報の権限取得・取得・監視・方位取得を一元管理するフック。
 *
 * 取得は 3 段構えで、室内のように GPS が効かない環境でも止まらないようにする。
 *
 * 1. `getLastKnownPositionAsync` … キャッシュがあれば即座に表示する
 * 2. `getCurrentPositionAsync` … 1 回だけ確定させる (Balanced = 基地局 / Wi-Fi 測位)
 * 3. `watchPositionAsync` … 以降は継続監視で追従する
 *
 * 起動時の各段階はストアの `phase` / `detail` に状態を保持して画面上にも
 * 表示する。**監視中の位置更新 (1Hz 以上) やコンパス更新にはコンソール出力を
 * しない** — 高頻度ループでの出力は JS スレッドとバッテリーを無駄に食うため。
 *
 * **Web 版のみ**、取得に失敗した (権限拒否・非 HTTPS ブロック・タイム
 * アウト) 場合はエラーを出さず、localStorage の前回位置 → 既定座標
 * (高知市周辺) の順で静かにフォールバックする。
 */
export function useLocationWatcher(): void {
  // 権限取得 → 位置取得 → 継続監視。画面遷移にかかわらず 1 本だけ維持する。
  useEffect(() => {
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    const store = () => useLocationStore.getState();

    const run = async (): Promise<void> => {
      // Web では、保存済みの前回位置があれば先に塗っておく (権限確認の
      // 待ち時間中も地図や検索がすぐ動けるように)。実測が取れれば
      // あとから実測へ上書きされる。
      if (Platform.OS === 'web') {
        const saved = loadWebLastPosition();
        if (saved && !cancelled) applyLocation(saved, 'fallback');
      }

      // ------------------------------------------------------------------
      // 1. 権限チェック / リクエスト
      // ------------------------------------------------------------------
      store().setPhase('requesting', '位置情報の権限を確認しています…');

      let permissionStatus: Location.PermissionStatus;
      try {
        const response = await Location.requestForegroundPermissionsAsync();
        permissionStatus = response.status;
      } catch (error) {
        if (cancelled) return;
        if (applyWebFallbackLocation(store, describeError(error))) return;
        const message = describeError(error);
        store().setError(message);
        store().setPhase('error', `権限リクエストに失敗しました: ${message}`);
        return;
      }
      if (cancelled) return;
      if (permissionStatus !== Location.PermissionStatus.GRANTED) {
        if (
          applyWebFallbackLocation(store, '位置情報が許可されていません')
        ) {
          return;
        }
        store().setPermission('denied');
        store().setError('位置情報が許可されていません。設定アプリから許可してください。');
        store().setPhase('denied', '位置情報が許可されていません。');
        return;
      }
      store().setPermission('granted');

      // 位置情報サービス (GPS / ネットワーク測位) 自体がオフなら何もできない。
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();
        if (!servicesEnabled) {
          if (
            applyWebFallbackLocation(store, '位置情報サービスが利用できません')
          ) {
            return;
          }
          store().setError('端末の位置情報サービスがオフになっています。');
          store().setPhase('error', '端末の位置情報サービスがオフになっています。');
          return;
        }
      } catch {
        // 判定できなくても取得を試す (致命的ではない)。
      }
      if (cancelled) return;

      // ------------------------------------------------------------------
      // 2. 最後に知っていた位置 (即座に表示できるキャッシュ)
      // ------------------------------------------------------------------
      store().setPhase('acquiring', '現在地を取得しています…');
      try {
        const lastKnown = await Location.getLastKnownPositionAsync({
          maxAge: LAST_KNOWN_MAX_AGE_MS,
        });
        if (cancelled) return;
        if (lastKnown) {
          const ageMs = Math.max(0, Date.now() - (lastKnown.timestamp ?? Date.now()));
          applyLocation(lastKnown, 'lastKnown');
          store().setLastKnownAgeMs(ageMs);
          store().setPhase('acquiring', '現在地を確定しています…');
        }
      } catch {
        // キャッシュが取れなくても次の段階へ進む (続行)。
      }
      if (cancelled) return;

      // ------------------------------------------------------------------
      // 3. 1 回限りの現在地取得 (室内でも止まらないようタイムアウト付き)
      // ------------------------------------------------------------------
      const currentPromise = Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        // 「位置情報を高精度にしてください」というシステムダイアログを出させない。
        // ダイアログを閉じると要求自体が失敗するため、ナビのフローを
        // 止めないよう、無効化してから要求する。
        mayShowUserSettingsDialog: false,
      });
      try {
        const current = await withTimeout(
          currentPromise,
          CURRENT_POSITION_TIMEOUT_MS,
          'getCurrentPositionAsync',
        );
        if (cancelled) return;
        applyLocation(current, 'current');
        store().setPhase('acquiring', '位置情報を監視しています…');
      } catch {
        // 取得に失敗しても監視へ移行する (UI は phase で把握できる)。
        // Web ではここで静かにフォールバックへ落ちる (エラー表示は出さない)。
        applyWebFallbackLocation(store, '現在地を取得できませんでした');

        // タイムアウトしても、遅れて届いた結果は捨てずに反映する。
        void currentPromise
          .then((late) => {
            if (cancelled) return;
            applyLocation(late, 'current');
          })
          .catch(() => {
            // 取得自体が失敗していた場合は何もしない (監視が継続する)。
          });
      }
      if (cancelled) return;

      // ------------------------------------------------------------------
      // 4. 継続監視
      // ------------------------------------------------------------------
      try {
        const sub = await Location.watchPositionAsync(
          {
            // 速度表示とカメラ追従を待たせないため、測位精度を優先する。
            accuracy: Location.Accuracy.BestForNavigation,
            distanceInterval: WATCH_POSITION_DISTANCE_M,
            timeInterval: WATCH_POSITION_INTERVAL_MS,
            // 上の 1 回限定取得と同じく、システムダイアログで待たされないようにする。
            mayShowUserSettingsDialog: false,
          },
          (location) => {
            if (cancelled) return;
            // 位置更新は 1Hz 以上で届く高頻度イベント。ここで console.log を
            // 出すと JS スレッドとバッテリーを無駄に食うため出さない。
            applyLocation(location, 'watch');

            const current = store();
            current.setPhase('live', '位置情報を監視しています');

            // 方位センサーが使えない環境では位置情報の方位角で代用する。
            // デモ走行中は疑似現在地の進行方向を使うので上書きしない。
            if (
              location.coords.heading != null &&
              current.heading == null &&
              !useAppStore.getState().isDemoMode
            ) {
              current.setHeading(location.coords.heading);
            }
          },
          (error) => {
            if (cancelled) return;
            // Web では監視の失敗も静かにフォールバックで続行する。
            if (applyWebFallbackLocation(store, describeError(error))) return;
            const message = describeError(error);
            store().setError(message);
            store().setPhase('error', `位置情報の監視に失敗しました: ${message}`);
          },
        );
        if (cancelled) {
          sub.remove();
          return;
        }
        subscription = sub;
        store().setWatching(true);
        store().setPhase('live', '位置情報を監視しています');
      } catch (error) {
        if (cancelled) return;
        // Web では監視を開始できなくてもフォールバック座標で静かに続ける。
        if (applyWebFallbackLocation(store, '位置情報の監視を開始できませんでした')) {
          return;
        }
        const message = describeError(error);
        store().setError(message);
        store().setPhase('error', `位置情報の監視を開始できませんでした: ${message}`);
      }
    };
    void run();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  // 方位コンパス。ルート案内の有無にかかわらず常時有効にする。
  //
  // 通常時も現在地アイコンの扇形ビーム (user-beam.png) が端末の向きに
  // 追従するには、静止していてもコンパスの値を流し続ける必要がある
  // (以前はナビ中しか監視しないため、通常時にビームが回らなかった)。
  // watchHeadingAsync は磁気センサーの軽い監視なので常時有効でも
  // バッテリーへの影響は小さい。
  useEffect(() => {
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;

    // スロットリング用。この監視 (Effect) の間だけ有効な値。
    let lastAppliedHeading: number | null = null;
    let lastAppliedHeadingAt = 0;
    const start = async (): Promise<void> => {
      try {
        const sub = await Location.watchHeadingAsync(
          (heading) => {
            if (cancelled) return;
            // デモ走行中は疑似現在地の進行方向を使うのでコンパスは無視する。
            if (useAppStore.getState().isDemoMode) return;
            const value = heading.trueHeading >= 0 ? heading.trueHeading : heading.magHeading;
            if (!Number.isFinite(value)) return;

            // 高頻度のセンサー更新をそのまま State に流さない。
            // 「角度差が 3 度以上」または「前回から 100ms (10fps) 以上」
            // 経過したときだけ反映する (スロットリング)。
            // 電子コンパスは毎秒数十回イベントを発火するため、
            // 素通しすると JS スレッドと再レンダリングが追いつかない。
            const now = Date.now();
            const elapsed = now - lastAppliedHeadingAt;
            const rotated =
              lastAppliedHeading == null
                ? Number.POSITIVE_INFINITY
                : Math.abs(((value - lastAppliedHeading + 540) % 360) - 180);
            if (rotated < HEADING_MIN_DELTA_DEG && elapsed < HEADING_MIN_INTERVAL_MS) {
              return;
            }
            lastAppliedHeading = value;
            lastAppliedHeadingAt = now;
            useLocationStore.getState().setHeading(value);
          },
          () => {
            // 方位取得に失敗しても位置情報ベースの案内は継続する。
          },
        );
        if (cancelled) {
          sub.remove();
          return;
        }
        subscription = sub;
      } catch {
        // コンパスが使えない端末 (一部のエミュレータ等) では無視する。
      }
    };
    void start();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
}
