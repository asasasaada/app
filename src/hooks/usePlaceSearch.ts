import { useEffect, useRef } from 'react';
import { MIN_QUERY_LENGTH, SEARCH_DEBOUNCE_MS, SEARCH_TIMEOUT_MS } from '../config';
import { searchHybridFreeText } from '../services/localSearchEngine';
import { sortByDistance } from '../utils/geo';
import { useAppStore } from '../store/useAppStore';
import { useLocationStore } from '../store/useLocationStore';

/**
 * 検索ボックスの入力に対してデバウンス付きで検索を実行する (**唯一の検索トリガー**)。
 *
 * 検索の発火系統はこのフック (デバウンス後のテキスト入力) と
 * SearchSheet のクイックカテゴリタップの 2 つだけ。
 * effect の連鎖で検索が多重に走る構造にはしていない。
 *
 * - 検索本体は `searchHybridFreeText()` (v2.1.0 ハイブリッド超ローカル
 *   エンジン: Photon + GSI + Yahoo! ローカルサーチ (ID 設定時) の統合)。
 * - 検索を実行するたびに一意の `requestId` (世代番号) を発行し、
 *   新しい検索が始まったら古い検索は `AbortController` で即座に打ち切り、
 *   遅れて返ってきた結果も破棄する。
 * - 結果は**単一チャネル** (`spotResults`) に入るため、
 *   地図の番号ピン + 横スクロールミニカードにそのまま出る。
 * - 応答が返らないサーバーでも固まらないよう SEARCH_TIMEOUT_MS で打ち切る。
 * - 結果が 1 件以上あるときはエラーを絶対に表示しない (状態を単純統一)。
 */
export function usePlaceSearch(): void {
  const query = useAppStore((state) => state.query);
  const mode = useAppStore((state) => state.mode);
  const requestIdRef = useRef(0);

  useEffect(() => {
    // 検索画面を離れたら、待っている要求を止め、
    // ローディング表示を残さない。
    if (mode !== 'searching') {
      useAppStore.getState().setSearchLoading(false);
      return;
    }

    const trimmed = query.trim();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      // クイックカテゴリ検索の結果は `setQuery` が入力開始時に
      // すでに消しているため、ここではローディングとエラーだけ整える。
      useAppStore.getState().setSearchLoading(false);
      useAppStore.getState().setSearchError(null);
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    // 検索全体を制御する。タイムアウトや入力変更で強制終了できるようにする。
    const controller = new AbortController();
    let timedOut = false;

    const timer = setTimeout(async () => {
      // 入力が変わってこの検索が古くなっていたら何もしない。
      if (requestIdRef.current !== requestId) return;

      useAppStore.getState().setSearchLoading(true);
      useAppStore.getState().setSearchError(null);

      const timeoutTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, SEARCH_TIMEOUT_MS);

      try {
        // 現在地は購読せず、リクエスト開始時点の値を読む。
        // 「🔄 このエリアで再検索」のときは地図中心を優先する (1 度使ったら消す)。
        const appStore = useAppStore.getState();
        const override = appStore.reSearchCenter;
        if (override != null) {
          appStore.setReSearchCenter(null);
        }
        const center = override ?? useLocationStore.getState().position;
        const results = await searchHybridFreeText(trimmed, center, controller.signal);
        // 古いリクエストの結果で上書きしない。
        if (requestIdRef.current !== requestId) return;

        const store = useAppStore.getState();
        store.setSpotResults(results);
        store.setSearchLoading(false);
        // 結果が 1 件以上ある場合はエラーバナーを絶対に出さない。
        if (results.length > 0) store.setSearchError(null);
      } catch (error) {
        if (requestIdRef.current !== requestId) return;

        if (controller.signal.aborted) {
          // タイムアウトで打ち切られた場合は、理由を伝えて結果待ちにしない。
          if (timedOut) {
            const store = useAppStore.getState();
            store.setSearchError('検索がタイムアウトしました。別のキーワードでお試しください。');
            store.setSpotResults([]);
            store.setSearchLoading(false);
          }
          return;
        }

        const store = useAppStore.getState();
        store.setSearchError(error instanceof Error ? error.message : '検索に失敗しました。');
        store.setSpotResults([]);
        store.setSearchLoading(false);
      } finally {
        clearTimeout(timeoutTimer);
        // どの経路で終わってもローディングは必ず解除する。
        if (requestIdRef.current === requestId) {
          useAppStore.getState().setSearchLoading(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      // 入力を変えたときや画面を離れたときに、前の検索を打ち切る。
      controller.abort();
      requestIdRef.current += 1;
    };
  }, [query, mode]);

  // 現在地が動いたときは、検索し直さず並び順だけ更新する
  // (リクエストは一切出さない。選択中のスポットは id で追跡して維持)。
  useEffect(() => {
    if (mode !== 'searching') return;

    const unsubscribe = useLocationStore.subscribe((state, previous) => {
      const position = state.position;
      if (!position || position === previous.position) return;

      const store = useAppStore.getState();
      const results = store.spotResults;
      if (results.length === 0) return;

      const sorted = sortByDistance(results, position);
      // 順序が変わらないなら再描画しない。
      const unchanged = sorted.every((item, index) => item.id === results[index]?.id);
      if (unchanged) return;

      store.resortSpotResults(sorted);
    });

    return unsubscribe;
  }, [mode]);
}
