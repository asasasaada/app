/**
 * ルート案内の指示文を日本語にする共通処理。
 *
 * OSRM と OpenRouteService (ORS) のどちらから来たルートでも、
 * 同じ「maneuver (操作) + 通り名」を日本語の指示文に変換する。
 */

/**
 * maneuver.type / modifier を日本語の指示文に変換する。
 *
 * OSRM が返す英語の instruction はそのままでは使わず、表示用に日本語へ整形する。
 * ORS の maneuver 種別も OSRM と同じ形式に寄せてから変換する。
 */
export function buildJapaneseInstruction(
  maneuverType: string,
  maneuverModifier: string | undefined,
  roadName: string | undefined,
): string {
  const modifier = maneuverModifier ?? '';

  switch (maneuverType) {
    case 'depart':
      return '出発';
    case 'arrive':
      return '目的地に到着';
    case 'turn':
      switch (modifier) {
        case 'left':
          return '左に曲がる';
        case 'right':
          return '右に曲がる';
        case 'slight left':
          return '斜め左に曲がる';
        case 'slight right':
          return '斜め右に曲がる';
        case 'sharp left':
          return 'きつく左に曲がる';
        case 'sharp right':
          return 'きつく右に曲がる';
        case 'straight':
          return 'そのまま直進';
        default:
          return '曲がる';
      }
    case 'new name':
      return roadName ? `「${roadName}」へ進む` : '道名が変わる';
    case 'continue':
      return 'そのまま直進';
    case 'merge':
      return '合流';
    case 'on ramp':
      return 'ランプへ入る';
    case 'off ramp':
      return 'ランプから降りる';
    case 'fork':
      return '分岐';
    case 'end of road':
      return '行き止まりを右折';
    case 'roundabout':
      return 'ラウンドアバウトに入る';
    case 'roundabout turn':
      return 'ラウンドアバウトを出る';
    case 'rotary':
      return 'ロータリーに入る';
    case 'exit rotary':
      return 'ロータリーを出る';
    case 'exit roundabout':
      return 'ラウンドアバウトを出る';
    case 'u-turn':
      return 'Uターン';
    case 'use lane':
    case 'use lanes':
      return roadName ? `「${roadName}」を進む` : '直進';
    default:
      return roadName ? `「${roadName}」へ進む` : '直進';
  }
}
