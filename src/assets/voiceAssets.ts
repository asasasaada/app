/**
 * カーナビ音声アセットの対応表。
 *
 * `assets/sounds/japanese_panasonic3/` にある 38 個の `.ogg` を
 * すべて `require()` で読み込み、キーの対応表にまとめる。
 *
 * Metro が音声を数値 (アセット ID) として解決するので、
 * `metro.config.js` で `'ogg'` を `assetExts` に追加している。
 */

/* --- 開始・終了・再検索 --- */
import start from '../../assets/sounds/japanese_panasonic3/start.ogg';
import finish from '../../assets/sounds/japanese_panasonic3/finish.ogg';
import recomputing from '../../assets/sounds/japanese_panasonic3/recomputing.ogg';
import exit_now from '../../assets/sounds/japanese_panasonic3/exit_now.ogg';
import speed_signal from '../../assets/sounds/japanese_panasonic3/speed_signal.ogg';
import speed_warning from '../../assets/sounds/japanese_panasonic3/speed_warning.ogg';

/* --- 事前予告 (prepare) --- */
import prepare_turn_right from '../../assets/sounds/japanese_panasonic3/prepare_turn_right.ogg';
import prepare_turn_left from '../../assets/sounds/japanese_panasonic3/prepare_turn_left.ogg';
import prepare_exit_right from '../../assets/sounds/japanese_panasonic3/prepare_exit_right.ogg';
import prepare_exit_left from '../../assets/sounds/japanese_panasonic3/prepare_exit_left.ogg';

/* --- 実行指示 (main) --- */
import turn_right from '../../assets/sounds/japanese_panasonic3/turn_right.ogg';
import turn_left from '../../assets/sounds/japanese_panasonic3/turn_left.ogg';
import keep_right from '../../assets/sounds/japanese_panasonic3/keep_right.ogg';
import keep_left from '../../assets/sounds/japanese_panasonic3/keep_left.ogg';
import go_straight from '../../assets/sounds/japanese_panasonic3/go_straight.ogg';
import u_turn from '../../assets/sounds/japanese_panasonic3/u_turn.ogg';
import exit_right from '../../assets/sounds/japanese_panasonic3/exit_right.ogg';
import exit_left from '../../assets/sounds/japanese_panasonic3/exit_left.ogg';

/* --- 連続案内 (and_then) --- */
import and_then_turn_right from '../../assets/sounds/japanese_panasonic3/and_then_turn_right.ogg';
import and_then_turn_left from '../../assets/sounds/japanese_panasonic3/and_then_turn_left.ogg';
import and_then_keep_right from '../../assets/sounds/japanese_panasonic3/and_then_keep_right.ogg';
import and_then_keep_left from '../../assets/sounds/japanese_panasonic3/and_then_keep_left.ogg';
import and_then_go_straight from '../../assets/sounds/japanese_panasonic3/and_then_go_straight.ogg';
import and_then_exit_right from '../../assets/sounds/japanese_panasonic3/and_then_exit_right.ogg';
import and_then_exit_left from '../../assets/sounds/japanese_panasonic3/and_then_exit_left.ogg';

/* --- 複合・環状交差点 --- */
import compound_turn_right from '../../assets/sounds/japanese_panasonic3/compound_turn_right.ogg';
import compound_turn_left from '../../assets/sounds/japanese_panasonic3/compound_turn_left.ogg';
import compound_keep_right from '../../assets/sounds/japanese_panasonic3/compound_keep_right.ogg';
import compound_keep_left from '../../assets/sounds/japanese_panasonic3/compound_keep_left.ogg';
import compound_go_straight from '../../assets/sounds/japanese_panasonic3/compound_go_straight.ogg';
import compound_exit_right from '../../assets/sounds/japanese_panasonic3/compound_exit_right.ogg';
import compound_exit_left from '../../assets/sounds/japanese_panasonic3/compound_exit_left.ogg';
import roundabout_1 from '../../assets/sounds/japanese_panasonic3/roundabout_1.ogg';
import roundabout_2 from '../../assets/sounds/japanese_panasonic3/roundabout_2.ogg';
import roundabout_3 from '../../assets/sounds/japanese_panasonic3/roundabout_3.ogg';
import roundabout_4 from '../../assets/sounds/japanese_panasonic3/roundabout_4.ogg';
import roundabout_5 from '../../assets/sounds/japanese_panasonic3/roundabout_5.ogg';
import roundabout_6 from '../../assets/sounds/japanese_panasonic3/roundabout_6.ogg';

/**
 * 音声のキーとアセットの対応表。
 *
 * キーの名前がそのまま音声の内容を表すので、
 * トリガーの側で `turn_right` などの文字列だけで分岐できる。
 */
export const VOICE_ASSETS = {
  /* 開始・終了・再検索 */
  start,
  finish,
  recomputing,
  exit_now,
  speed_signal,
  speed_warning,

  /* 事前予告 */
  prepare_turn_right,
  prepare_turn_left,
  prepare_exit_right,
  prepare_exit_left,

  /* 実行指示 */
  turn_right,
  turn_left,
  keep_right,
  keep_left,
  go_straight,
  u_turn,
  exit_right,
  exit_left,

  /* 連続案内 */
  and_then_turn_right,
  and_then_turn_left,
  and_then_keep_right,
  and_then_keep_left,
  and_then_go_straight,
  and_then_exit_right,
  and_then_exit_left,

  /* 複合・環状交差点 */
  compound_turn_right,
  compound_turn_left,
  compound_keep_right,
  compound_keep_left,
  compound_go_straight,
  compound_exit_right,
  compound_exit_left,
  roundabout_1,
  roundabout_2,
  roundabout_3,
  roundabout_4,
  roundabout_5,
  roundabout_6,
} as const;

/** 音声のキー。 */
export type VoiceKey = keyof typeof VOICE_ASSETS;
