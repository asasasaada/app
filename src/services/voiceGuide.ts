import { VOICE_FAR_MAX_M, VOICE_FAR_MIN_M, VOICE_NEAR_MAX_M, VOICE_NEAR_MIN_M } from '../config';
import type { VoiceKey } from '../assets/voiceAssets';
import type { TurnDirection } from '../types';

/**
 * 幾何学的に判定した曲がり方向 (`TurnDirection`) から
 * カーナビ音声のキーを選ぶ変換 (純粋関数)。
 *
 * ルートのジオメトリから抽出した曲がり角だけを入力とし、
 * OSRM の maneuver.type / 指示テキストは使わない。
 *
 * - `directionPrepareVoiceKey()` … 予告「およそ100メートル先、〇〇です」
 * - `directionVoiceKey()`         … 直前「まもなく、〇〇です」
 * - `directionAndThenVoiceKey()`  … 連続カーブ時の「その先、…」
 * - `shouldPlayFarVoice()`        … 予告を鳴らす距離帯の判定
 * - `shouldPlayNearVoice()`       … 直前案内を鳴らす距離帯の判定
 */

/**
 * 直前 (まもなく) の実行指示キー。
 *
 * 音声はプリ録音の 38 種類だけなので、分類は左系 / 右系 / U ターンの
 * 3 系統へ集約する (斜め・鋭角は左右の実行指示を使う)。
 */
export function directionVoiceKey(direction: TurnDirection): VoiceKey {
  switch (direction) {
    case 'left':
    case 'slight-left':
    case 'sharp-left':
      return 'turn_left';
    case 'right':
    case 'slight-right':
    case 'sharp-right':
      return 'turn_right';
    case 'uturn':
      return 'u_turn';
  }
}

/**
 * 予告 (「およそ100メートル先、〇〇です」) のキー。
 *
 * 予告音声は右折・左折にしか無い。U ターンは実行指示 (`u_turn`) を
 * 予告の帯でも鳴らして 2 段階案内を成立させる。
 */
export function directionPrepareVoiceKey(direction: TurnDirection): VoiceKey {
  switch (directionVoiceKey(direction)) {
    case 'turn_left':
      return 'prepare_turn_left';
    case 'turn_right':
      return 'prepare_turn_right';
    default:
      return 'u_turn';
  }
}

/**
 * 連続カーブ時の「その先、…」のキー。
 *
 * U ターンには「その先」の音声が無いので null。
 */
export function directionAndThenVoiceKey(direction: TurnDirection): VoiceKey | null {
  switch (directionVoiceKey(direction)) {
    case 'turn_left':
      return 'and_then_turn_left';
    case 'turn_right':
      return 'and_then_turn_right';
    default:
      return null;
  }
}

/**
 * 予告 (「およそ100メートル先」) を鳴らすべき距離か。
 *
 * - 次の曲がり角までの沿面距離が 100m〜120m の帯に入ったら 1 回だけ鳴す。
 * - 帯を飛び越えた場合 (GPS 更新の間隔など) も、直前案内の帯
 *   (`VOICE_NEAR_MAX_M` = 30m) より手前なら鳴らして補う。
 *
 * @param distance 次の曲がり角までの沿面距離 (m)。
 * @param lastDistance 前回判定したときの沿面距離 (m)。初回は Infinity。
 */
export function shouldPlayFarVoice(distance: number, lastDistance: number): boolean {
  // 通過済み / 直前案内の帯に入っているときは予告しない (二重案内を避ける)。
  if (!Number.isFinite(distance) || distance <= 0) return false;
  if (distance <= VOICE_NEAR_MAX_M) return false;

  // 予告の距離帯 (100m〜120m) に入った。
  if (distance <= VOICE_FAR_MAX_M && distance > VOICE_FAR_MIN_M) return true;

  // 予告の距離帯を飛び越えてしまった場合。
  return lastDistance > VOICE_FAR_MAX_M && distance <= VOICE_FAR_MAX_M;
}

/**
 * 直前 (「まもなく」) の実行指示を鳴らすべき距離か。
 *
 * - 次の曲がり角までの沿面距離が 20m〜30m の帯に入ったら 1 回だけ鳴す。
 * - 帯を飛び越えた場合も鳴らす。ただし **すでに通過した** (距離 0) 場合は
 *   鳴らさない (曲がり角を過ぎてから「まもなく」と言わない)。
 *
 * @param distance 次の曲がり角までの沿面距離 (m)。
 * @param lastDistance 前回判定したときの沿面距離 (m)。初回は Infinity。
 */
export function shouldPlayNearVoice(distance: number, lastDistance: number): boolean {
  if (!Number.isFinite(distance) || distance <= 0) return false;

  // 直前案内の距離帯 (20m〜30m) に入った。
  if (distance <= VOICE_NEAR_MAX_M && distance > VOICE_NEAR_MIN_M) return true;

  // 直前案内の距離帯を飛び越えてしまった場合。
  return lastDistance > VOICE_NEAR_MAX_M && distance <= VOICE_NEAR_MAX_M;
}
