import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import type { TurnDirection } from '../types';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

/**
 * 幾何学的に判定した曲がり方向 (`TurnDirection`) を
 * Ionicons のアイコン名に変換する。
 *
 * 案内バナーの矢印アイコンに使用する。OSRM の maneuver 情報ではなく
 * ルートのジオメトリから判定した方向をそのまま描画する。
 */
export function directionIcon(direction: TurnDirection): IoniconName {
  switch (direction) {
    case 'left':
      return 'arrow-back';
    case 'right':
      return 'arrow-forward';
    case 'slight-left':
      return 'return-down-back';
    case 'slight-right':
      return 'return-down-forward';
    case 'sharp-left':
      return 'return-up-back';
    case 'sharp-right':
      return 'return-up-forward';
    case 'uturn':
      return 'arrow-undo';
  }
}

/**
 * OSRM の maneuver.type / modifier を Ionicons のアイコン名に変換する。
 * 案内バナーの矢印アイコンに使用する。
 */
export function maneuverIcon(
  maneuverType: string,
  maneuverModifier?: string,
): IoniconName {
  switch (maneuverType) {
    case 'depart':
      return 'navigate';
    case 'arrive':
      return 'location';
    case 'u-turn':
      return 'arrow-undo';
    case 'merge':
      return 'git-merge';
    case 'fork':
      return 'git-branch';
    case 'roundabout':
    case 'roundabout turn':
    case 'rotary':
    case 'exit roundabout':
    case 'exit rotary':
      return 'refresh';
    case 'on ramp':
      return 'arrow-up-circle-outline';
    case 'off ramp':
      return 'arrow-down-circle-outline';
    case 'end of road':
      return 'remove-circle-outline';
    case 'new name':
    case 'continue':
    case 'use lane':
    case 'use lanes':
      return 'arrow-up';
    case 'turn':
    default:
      switch (maneuverModifier) {
        case 'left':
          return 'arrow-back';
        case 'right':
          return 'arrow-forward';
        case 'slight left':
          return 'return-down-back';
        case 'slight right':
          return 'return-down-forward';
        case 'sharp left':
          return 'arrow-undo';
        case 'sharp right':
          return 'arrow-redo';
        case 'straight':
          return 'arrow-up';
        default:
          return 'arrow-up';
      }
  }
}

