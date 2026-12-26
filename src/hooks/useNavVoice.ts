import { useEffect } from 'react';
import { VOICE_AND_THEN_M } from '../config';
import type { VoiceKey } from '../assets/voiceAssets';
import {
  bindVoiceMuteListener,
  bindVoiceStopListener,
  playVoiceQueue,
} from '../services/voice';
import {
  directionAndThenVoiceKey,
  directionPrepareVoiceKey,
  directionVoiceKey,
  shouldPlayFarVoice,
  shouldPlayNearVoice,
} from '../services/voiceGuide';
import { useAppStore } from '../store/useAppStore';
import type { RouteOption, TurnPoint } from '../types';
import { pickSelectedRoute } from './useActiveRoute';

/**
 * 走行中の音声案内を鳴らす。
 *
 * 鳴らすタイミングは次のとおり。距離はすべて
 * **次の曲がり角までのルートに沿った距離** (`distanceToManeuver`) で判定する。
 *
 * - ナビ開始                     : `start`
 * - およそ100メートル先 (100〜120m): 予告
 *   (`prepare_turn_right` / `prepare_turn_left`。
 *    U ターンは予告音声が無いので `u_turn` を鳴らす)
 * - まもなく (20〜30m)           : 実行指示
 *   (`turn_right` / `turn_left` / `u_turn`。分類が斜め・鋭角のときは
 *    左右の実行指示に集約される)
 * - 連続カーブ (次の曲がり角が 80m 以内) : 実行指示の直後に `and_then_*`
 * - ルート逸脱 (リルート開始)      : `recomputing`
 * - 目的地に到着                  : `finish`
 *
 * 同じ曲がり角で同じ帯を二度鳴らさないよう、フラグ (鳴らし済みの
 * TurnPoint) で管理する。曲がり角の同一性は `TurnPoint` の同一オブジェクト
 * (ルートごとのキャッシュ) で判定し、ルートが差し替わったら
 * (リルートしたら) フラグを初期化する。
 *
 * デモ走行モードでも同じ判定を使うので、疑似位置でも同じタイミングで鳴る。
 */
export function useNavVoice(): void {
  useEffect(() => {
    /** 案内開始の音声を鳴らしたか。 */
    let started = false;
    /** 予告 (およそ100メートル先) を鳴らした曲がり角。 */
    let farAnnounced: TurnPoint | null = null;
    /** まもなく (直前) の音声を鳴らした曲がり角。 */
    let nearAnnounced: TurnPoint | null = null;
    /** フラグを保持しているルート。差し替わったらフラグを初期化する。 */
    let flaggedRoute: RouteOption | null = null;
    /** 前回の判定で見た「次の曲がり角までの距離」。 */
    let lastDistance = Infinity;
    /** 前回リルート中だったか。 */
    let rerouting = false;
    /** 前回到着済みだったか。 */
    let arrived = false;

    const reset = () => {
      started = false;
      farAnnounced = null;
      nearAnnounced = null;
      flaggedRoute = null;
      lastDistance = Infinity;
      rerouting = false;
      arrived = false;
    };

    const evaluate = () => {
      const state = useAppStore.getState();
      const isNavigating = state.mode === 'navigating';

      // ナビを離れた。
      // (音声そのものは `bindVoiceStopListener` が止める。
      //  ここでは案内状態のリセットだけを行う)
      if (!isNavigating) {
        reset();
        return;
      }

      // リルートが始まった (ルートを外れて再検索)。
      if (state.isRerouting && !rerouting) {
        playVoiceQueue(['recomputing']);
      }
      rerouting = state.isRerouting;

      // 目的地に到着した。
      if (state.hasArrived && !arrived) {
        playVoiceQueue(['finish']);
      }
      arrived = state.hasArrived;

      // ナビが始まった。
      if (!started) {
        started = true;
        playVoiceQueue(['start']);
        return;
      }

      const progress = state.navProgress;
      if (!progress) return;

      const route = pickSelectedRoute(
        state.routePlans,
        state.selectedRouteIndexes,
        state.travelMode,
      );
      if (!route) return;

      // ルートが差し替わった (リルートした) ら曲がり角のフラグを初期化する。
      // TurnPoint はルートごとのキャッシュなので別ルートなら別オブジェクト。
      if (flaggedRoute !== route) {
        flaggedRoute = route;
        farAnnounced = null;
        nearAnnounced = null;
        lastDistance = Infinity;
      }

      const turn = progress.nextTurn;
      const distance = progress.distanceToManeuver;

      if (turn) {
        /* --- 予告: 「およそ100メートル先、〇〇です」 (100〜120m) --- */
        if (
          farAnnounced !== turn &&
          shouldPlayFarVoice(distance, lastDistance) &&
          playVoiceQueue([directionPrepareVoiceKey(turn.direction)])
        ) {
          farAnnounced = turn;
        }

        /* --- 直前: 「まもなく、〇〇です」 (20〜30m) --- */
        if (nearAnnounced !== turn && shouldPlayNearVoice(distance, lastDistance)) {
          const keys: VoiceKey[] = [directionVoiceKey(turn.direction)];

          // 連続カーブ: その次の曲がり角が近いときは「その先、…」を添える。
          const after = progress.afterTurn;
          let andThen: VoiceKey | null = null;
          if (after && after.distanceAlong - turn.distanceAlong <= VOICE_AND_THEN_M) {
            andThen = directionAndThenVoiceKey(after.direction);
            if (andThen) keys.push(andThen);
          }

          if (playVoiceQueue(keys)) {
            nearAnnounced = turn;
            // 「その先」で伝えた曲がり角は、予告を省いて直前案内だけにする。
            if (andThen && after) farAnnounced = after;
          }
        }
      }

      lastDistance = distance;
    };

    const unsubscribe = useAppStore.subscribe(() => evaluate());
    const unbindMute = bindVoiceMuteListener();
    // ナビを終了したとき・デモ走行を止めたときに音声を止める。
    const unbindStop = bindVoiceStopListener();

    // ナビ開始を検知し損ねないよう、最初の状態も評価する。
    evaluate();

    return () => {
      unsubscribe();
      unbindMute();
      unbindStop();
    };
  }, []);
}
