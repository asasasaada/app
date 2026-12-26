import { useEffect, useRef } from 'react';
import { fetchRoute } from '../services/routing';
import { fetchRouteSignalDistances } from '../services/trafficSignals';
import { routeOptionsOf } from '../utils/routes';
import { useAppStore } from '../store/useAppStore';
import { getLastSeenCoordinate, useLocationStore } from '../store/useLocationStore';
import { usePlacesStore } from '../store/usePlacesStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useToastStore } from '../store/useToastStore';
import type { Coordinate, RoutePlan, RoutePolicy, SearchResult, TravelMode } from '../types';

/**
 * タブに所要時間を出したいので、3 つの移動手段をすべて計算する。
 *
 * 並び順はタブの並び順に揃える。
 */
const TRAVEL_MODES: TravelMode[] = ['driving', 'cycling', 'walking'];

/** 1 回のルート取得 (プロバイダ フォールバック込み) に課す上限時間 (ms)。 */
const ROUTE_FETCH_TIMEOUT_MS = 4000;

/**
 * タイムアウト・失敗したときの自動リトライ回数。
 *
 * v2.1.3 で **0 にした** (リトライ廃止)。8 秒 × 3 試行だと最悪 20 秒以上
 * 「ルートを計算しています...」で止まって見えたため。タイムアウトは
 * 4 秒で 1 回きりとし、失敗したら `fetchRoute` 内部の
 * OSRM → 直線補正フォールバックへ即座に確定させる。
 */
const ROUTE_FETCH_RETRIES = 0;

/** `AbortError` を作る (Hermes には DOMException がない環境もあるため)。 */
function makeAbortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

/** 中断 (`AbortError`) による失敗かどうか。 */
function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * ルート取得を **4 秒タイムアウト・リトライなし** で行う (v2.1.3)。
 *
 * `fetchRoute` 内部は Valhalla → ORS → OSRM とフォールバックし、
 * それも全部失敗したら直線補正フォールバックが返る。このフック側では
 * 1 試行あたり {@link ROUTE_FETCH_TIMEOUT_MS} (4 秒) で打ち切るだけ。
 * 旧実装 (8 秒 × 3 試行) は最悪 20 秒以上ルート線が出ず、
 * 「ルートを計算しています...」でフリーズしたように見えるのが原因だった。
 *
 * @throws 外部 `signal` が中断された場合は `AbortError` を投げる。
 */
async function fetchRouteWithRetry(
  origin: Coordinate,
  destination: Coordinate,
  travelMode: TravelMode,
  signal: AbortSignal | undefined,
  waypoints: Coordinate[],
  routePolicy: RoutePolicy,
  /** 出発点の移動方位 (degrees, 0 = 北)。リルート時に生の GPS 方位を渡す。 */
  originHeading?: number,
): Promise<RoutePlan> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= ROUTE_FETCH_RETRIES; attempt++) {
    // 外部で打ち切られていたら即中断 (リトライしない)。
    if (signal?.aborted) throw makeAbortError();

    // 各試行に独立したコントローラを用意し、親の中断とタイムアウトの両方で止める。
    const attemptController = new AbortController();
    let timedOut = false;
    const onParentAbort = (): void => attemptController.abort();
    signal?.addEventListener('abort', onParentAbort);
    const timer = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, ROUTE_FETCH_TIMEOUT_MS);

    try {
      return await fetchRoute(
        origin,
        destination,
        travelMode,
        attemptController.signal,
        waypoints,
        routePolicy,
        originHeading,
      );
    } catch (error) {
      // 画面を戻すなど外からの中断はリトライせず伝播する。
      if (signal?.aborted) throw makeAbortError();
      // タイムアウトによる中断は「失敗 1 回」として扱い、残り回数リトライする。
      if (!timedOut && isAbortError(error)) throw error;
      lastError = error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('ルートを取得できませんでした。');
}

/**
 * ルートの出発座標を確定させる (v2.1.3: フリーズ対策)。
 *
 * 優先順位:
 * 1. ユーザーが指定した出発地 (`origin`)
 * 2. デモ走行の疑似位置
 * 3. ストアの現在地 (`position`)
 * 4. 起動後に 1 回でも観測した座標のキャッシュ
 *    ({@link getLastSeenCoordinate} — 測位が切れても最後の座標で即開始)
 *
 * すべて null のとき (起動直後で一度も測位していない) は null を返す。
 * 呼び出し側は null でも UI を止めず、エラー表示へ切り替える。
 */
function resolveOriginCoordinate(origin: Coordinate | null): Coordinate | null {
  if (origin) {
    return { latitude: origin.latitude, longitude: origin.longitude };
  }
  const locationState = useLocationStore.getState();
  return (
    locationState.demoPosition ??
    locationState.position ??
    getLastSeenCoordinate()
  );
}

/**
 * 出発地・目的地が変わったときに自動でルートを取り直す。
 *
 * 出発地が `null` のときは現在地を使用する。現在地は「ルート取得を開始した時点」の
 * 位置で固定し、ナビ中の連続した位置更新では再取得しない
 * (いちいち通信するとアプリとして重すぎるため)。
 *
 * 移動手段を変えただけでは取り直さない。3 つとも保持しているので、
 * タブの切り替えは待ち時間なく済む。
 *
 * 通信のあいだに画面を戻したら、進行中のリクエストを `abort()` する。
 * (遅れて完了した結果が地図に青い線として描かれるのを防ぐため)
 */
export function useRoutePlanner(): void {
  const origin = useAppStore((state) => state.origin);
  const destination = useAppStore((state) => state.destination);
  const hasPosition = useLocationStore((state) => state.position != null);
  const waypoints = useAppStore((state) => state.waypoints);
  // ルート方針 (「安心 (歩道優先)」 / 「標準」)。
  // 変わったらルートを取り直す (セグメントタブの切り替え)。
  const routePolicy = useAppStore((state) => state.routePolicy);
  const travelMode = useAppStore((state) => state.travelMode);
  const routePlans = useAppStore((state) => state.routePlans);
  const routeLoading = useAppStore((state) => state.routeLoading);

  const requestIdRef = useRef(0);
  /** タブ再取得の進行中リクエスト (アンマウント時にまとめて打ち切る)。 */
  const retryControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    if (!destination) {
      useAppStore.getState().clearRoute();
      useAppStore.getState().setRouteError(null);
      return;
    }

    // GPX コース読み込み中はサーバールートを取らない
    // (GPX の軌跡そのものをルート案として使う)。
    // 手動リルート・出発地変更・目的地リセットで gpxCourse は解除される。
    if (useAppStore.getState().gpxCourse) {
      return;
    }

    // 出発地はリクエスト開始時点の値で確定させる。
    // 現在地が未取得でも最後に観測した座標のキャッシュで即開始する
    // (v2.1.3: 経路選択後のフリーズ対策)。
    const originCoordinate = resolveOriginCoordinate(origin);

    if (!originCoordinate) {
      // 起動後一度も測位できていないとき。GPS の確定を待って
      // 再実行される (`hasPosition` が依存に入っている) が、
      // 権限拒否などで来ない場合は無限ロードではなく明示する。
      const phase = useLocationStore.getState().phase;
      if (phase === 'denied' || phase === 'error') {
        useAppStore.getState().clearRoute();
        useAppStore
          .getState()
          .setRouteError('現在地を取得できないため、ルートを計算できません');
        useAppStore.getState().setRouteLoading(false);
      }
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    /**
     * 進行中の通信を打ち切るためのコントローラ。
     *
     * 画面を戻したとき・目的地の変更・アンマウントのときに中断する。
     */
    const controller = new AbortController();

    /**
     * 画面モードの監視。
     *
     * ルート選択画面 (`route_select`) と目的地詳細画面 (`place_detail`) を
     * 離れた瞬間に通信を打ち切る。
     */
    let lastMode = useAppStore.getState().mode;
    const unsubscribeMode = useAppStore.subscribe((state) => {
      const wasPlanning = lastMode === 'route_select' || lastMode === 'place_detail';
      const isPlanning = state.mode === 'route_select' || state.mode === 'place_detail';
      if (wasPlanning && !isPlanning) {
        controller.abort();
      }
      lastMode = state.mode;
    });

    const run = async () => {
      // 前の目的地のルートが残らないようにする。
      useAppStore.getState().clearRoute();
      useAppStore.getState().setRouteLoading(true);

      try {
        // 3 つの移動手段を並列で計算する。
        // 1 つが失敗しても他のは生きたまま使えるように Promise.allSettled を使う。
        const results = await Promise.allSettled(
          TRAVEL_MODES.map((mode) =>
            fetchRouteWithRetry(
              originCoordinate,
              { latitude: destination.latitude, longitude: destination.longitude },
              mode,
              controller.signal,
              waypoints.map((item) => ({
                latitude: item.latitude,
                longitude: item.longitude,
              })),
              // 「安心 (歩道優先)」は ORS の緑道・静かな道の重み付けで検索する。
              // 車では効かないため ORS 側で標準検索に落ちる。
              routePolicy,
            ),
          ),
        );

        // 画面を戻して通信を打ち切った場合は何もしない。
        if (controller.signal.aborted) return;
        if (requestIdRef.current !== requestId) return;

        // ルート選択画面・目的地詳細画面にいるときだけ反映する。
        const store = useAppStore.getState();
        if (store.mode !== 'route_select' && store.mode !== 'place_detail') return;
        // 選ばれている目的地が変わっていたら破棄する。
        if (store.destination?.id !== destination.id) return;

        const plans: Partial<Record<TravelMode, RoutePlan>> = {};
        const failures: string[] = [];

        results.forEach((result, index) => {
          const mode = TRAVEL_MODES[index];
          if (result.status === 'fulfilled') {
            plans[mode] = result.value;
          } else {
            const reason =
              result.reason instanceof Error ? result.reason.message : '取得失敗';
            failures.push(`${mode}: ${reason}`);
          }
        });

        if (Object.keys(plans).length === 0) {
          throw new Error(failures.join(' / ') || 'ルートを取得できませんでした。');
        }

        useAppStore.getState().setRoutePlans(plans);

        // ルート沿いの信号機を裏で取得しておく (Overpass・キャッシュ付き)。
        // ナビ中の「🚦 次の信号まで 180m」ピルがすぐ出せるようにするため。
        // 失敗してもナビには影響しない (ピルが出ないだけ)。
        const selectedPlan = plans[useAppStore.getState().travelMode];
        if (selectedPlan) {
          const selectedOption =
            routeOptionsOf(selectedPlan)[
              useAppStore.getState().selectedRouteIndexes[
                useAppStore.getState().travelMode
              ] ?? 0
            ] ?? routeOptionsOf(selectedPlan)[0];
          if (selectedOption) {
            void fetchRouteSignalDistances(selectedOption.geometry.coordinates);
          }
        }

        // 「別ルートで帰る」フラグの消費。
        // 入れ替え後のルートが届いたら、メイン (index 0) 以外の候補を
        // 自動選択してからフラグを解除する (行きと違う道で帰る)。
        if (useAppStore.getState().preferDifferentRoute) {
          useAppStore.getState().setPreferDifferentRoute(false);
          const returnPlan = plans[store.travelMode];
          if (returnPlan != null && returnPlan.alternatives.length > 0) {
            useAppStore.getState().selectRoute(1);
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (requestIdRef.current !== requestId) return;
        // 中断エラーはユーザーに見せない (画面を戻しただけなので)。
        if (isAbortError(error)) return;

        // clearRoute は routeError も消すので、エラーを設定する前に呼ぶ。
        useAppStore.getState().clearRoute();
        useAppStore
          .getState()
          .setRouteError(error instanceof Error ? error.message : 'ルートを取得できませんでした。');
      } finally {
        if (requestIdRef.current === requestId) {
          useAppStore.getState().setRouteLoading(false);
        }
      }
    };

    void run();

    return () => {
      // 目的地の変更・アンマウントで進行中の通信を打ち切る。
      controller.abort();
      unsubscribeMode();
    };
  }, [destination, origin, hasPosition, waypoints, routePolicy]);

  // --- 移動手段タブを切り替えたときの 1 手段だけの再取得 ---
  //
  // 3 手段まとめの初回計算で徒歩などが一度失敗した場合、そのままでは
  // タブを切り替えても「取得できませんでした」の文字が出るだけ。
  // タブで選んだ手段のルートが無く、計算中でもないなら、その手段だけを
  // 即座に取り直す (fetchRoute 内部で Valhalla → ORS → OSRM と
  // フォールバックするので、1 手段の再試行で高い確率で表示を回復できる)。
  useEffect(() => {
    if (!destination) return;
    if (routeLoading) return;
    if (routePlans[travelMode] != null) return;
    if (useAppStore.getState().gpxCourse) return;

    const originCoordinate = resolveOriginCoordinate(origin);
    if (!originCoordinate) return;

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const controller = new AbortController();
    retryControllersRef.current.add(controller);

    // クリーンアップ内で使う参照はエフェクト内で固定しておく
    // (ref の実体が変わっても同じ Set を操作できるように)。
    const controllers = retryControllersRef.current;
    controllers.add(controller);

    void (async () => {
      try {
        const plan = await fetchRouteWithRetry(
          originCoordinate,
          { latitude: destination.latitude, longitude: destination.longitude },
          travelMode,
          controller.signal,
          waypoints.map((item) => ({
            latitude: item.latitude,
            longitude: item.longitude,
          })),
          routePolicy,
        );
        // 再試行中に目的地・手段・要求世代が変わっていたら破棄する。
        const store = useAppStore.getState();
        if (controller.signal.aborted) return;
        if (requestIdRef.current !== requestId) return;
        if (store.destination?.id !== destination.id) return;
        if (store.travelMode !== travelMode) return;
        store.setRoutePlan(travelMode, plan);
      } catch {
        // 再試行でも失敗したときは静かに諦める (エラー表示は既にある)。
      } finally {
        controllers.delete(controller);
      }
    })();

    return () => {
      controller.abort();
      controllers.delete(controller);
    };
  }, [destination, origin, travelMode, routePlans, routeLoading, waypoints, routePolicy]);
}

/**
 * 検索結果・お気に入り・履歴から目的地を選んだときの共通処理。
 *
 * - 移動手段は設定画面の「既定の移動手段」(既定は自転車) を使う。
 * - 目的地の履歴へ自動保存する (同じ場所は先頭へ移動)。
 * - ルート選択画面を開く。
 */
export function selectDestination(place: SearchResult): void {
  const store = useAppStore.getState();
  const settings = useSettingsStore.getState().settings;

  // 経由地ピック中 (経路確認シートの「経由地を追加」や、ナビ中の
  // 「立ち寄り」から来たとき) は目的地に設定せず、経由地へ追加する。
  // ルートは waypoints 変化で useRoutePlanner が自動で取り直す
  // (= 即リルート)。戻り先はピックを始めた画面に従う。
  if (store.waypointPickMode) {
    if (store.waypoints.some((item) => item.id === place.id)) {
      useToastStore.getState().show('すでに経由地に登録しています');
      return;
    }
    const returnMode = store.waypointPickReturnMode;
    store.addWaypoint(place);
    store.setWaypointPickMode(false);
    // 経由地ピックに使った検索結果もクリア (地図には経由地ピンだけ残す)。
    store.clearSpotResults();
    store.setMode(returnMode);
    useToastStore
      .getState()
      .show(
        returnMode === 'navigating'
          ? `${place.name} を経由地に追加しました (再ルートします)`
          : `${place.name} を経由地に追加しました`,
      );
    return;
  }

  store.setTravelMode(settings.defaultTravelMode);
  store.setDestination(place);
  // 検索結果 (一覧データ + 地図ピン) はここで確実にクリアする。
  // ルート選択画面には選択した目的地ピンとルート線だけを出す。
  store.clearSpotResults();
  // 目的地を選んだタイミングで履歴へ自動保存する。
  usePlacesStore.getState().pushHistory(place);
  store.setMode('route_select');
}
