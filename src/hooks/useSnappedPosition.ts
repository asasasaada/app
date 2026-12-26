import { useMemo } from 'react';
import { useLocationStore } from '../store/useLocationStore';
import type { Coordinate } from '../types';
import { haversine } from '../utils/geo';
import { useEffectivePosition } from './useEffectivePosition';

/** 現在位置の表示用の結果。 */
export interface SnappedPosition {
  /** 表示に使う座標。 */
  position: Coordinate;
  /** 進行方向 (degrees, 0 = 北)。 */
  bearing: number;
  /** 互換用 (旧: ルートまでの最短距離)。スナップ廃止により常に Infinity。 */
  distanceToLine: number;
  /** 互換用 (旧: ルートへ吸着できているか)。スナップ廃止により常に false。 */
  snapped: boolean;
}

/**
 * 進行方向の推定に使う「前回の生座標」のモジュール内メモ。
 *
 * コンパス (`heading`) が取れない端末では、前回の生座標との移動差分から
 * 進行方向を推定する。屋内で止まっているときは前回値をそのまま保ち、
 * マーカーが 0 度 (北) に突然向き直るのを防ぐ。
 */
const lastRawForBearing: { coordinate: Coordinate | null; bearing: number } = {
  coordinate: null,
  bearing: 0,
};

/**
 * 表示に使う進行方向を決める (v2.1.3: 車道スナップ廃止)。
 *
 * - コンパスがあればその値を使う。
 * - 無いときは前回の生座標との差分 (3m 以上動いたとき) から移動方位を推定する。
 * - それもできない (起動直後・止まっている) ときは前回値を保つ。
 *
 * かつてはここでルート線上の最寄り点 (車道中心線) へ位置と方位を
 * 吸着させていたが、**車道中心への強制吸着は廃止した**。
 * GPS の生座標を平滑化フィルタ (`smoothPosition` の 60fps 補間) だけで
 * 滑らかに追従表示し、自車マーカーが実際の走行位置を素直に示す。
 */
function resolveDisplayBearing(raw: Coordinate, heading: number | null): number {
  if (heading != null) {
    lastRawForBearing.coordinate = raw;
    lastRawForBearing.bearing = heading;
    return heading;
  }

  const previous = lastRawForBearing.coordinate;
  if (previous != null && haversine(previous, raw) >= 3) {
    // 移動差分から方位を推定 (degrees, 0 = 北)。
    const dLng = raw.longitude - previous.longitude;
    const y = Math.sin((dLng * Math.PI) / 180) * Math.cos((raw.latitude * Math.PI) / 180);
    const x =
      Math.cos((previous.latitude * Math.PI) / 180) * Math.sin((raw.latitude * Math.PI) / 180) -
      Math.sin((previous.latitude * Math.PI) / 180) *
        Math.cos((raw.latitude * Math.PI) / 180) *
        Math.cos((dLng * Math.PI) / 180);
    const bearing = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    lastRawForBearing.coordinate = raw;
    lastRawForBearing.bearing = bearing;
    return bearing;
  }

  lastRawForBearing.coordinate = raw;
  return lastRawForBearing.bearing;
}

/**
 * 画面が使う「いまの現在地」を返す。
 *
 * v2.1.2 まではナビ中にルート線 (車道中心) へ 12m 以内の座標を
 * 強制吸着させていたが、**車道と歩道の間をアイコンが頻繁に行き来する**
 * 原因になったため廃止した。以後は生の GPS 座標をそのまま返し、
 * 滑らかさは `smoothPosition` (60fps リニア補間) だけに任せる。
 *
 * - `bearing` はコンパス値。無いときは移動差分から推定する。
 * - 逸脱判定 (オフルート検出・リルート) は `useAutoReroute` 側が
 *   生の GPS + 方位で別途行うため、このフックの役割は表示のみ。
 */
export function useSnappedPosition(): SnappedPosition {
  // デモ走行中は疑似位置で進める。
  const raw = useEffectivePosition();
  const heading = useLocationStore((state) => state.heading);

  return useMemo(() => {
    if (!raw) {
      // 位置がまだ取れないときは原点 (地図はカメラ側で現在地を待つ)。
      return {
        position: { longitude: 0, latitude: 0 },
        bearing: lastRawForBearing.bearing,
        distanceToLine: Infinity,
        snapped: false,
      };
    }
    const bearing = resolveDisplayBearing(raw, heading);
    return {
      position: raw,
      bearing,
      distanceToLine: Infinity,
      snapped: false,
    };
  }, [raw, heading]);
}

/**
 * 表示位置 **だけ** を購読する軽量フック。
 *
 * `useSnappedPosition` は進行方向 (bearing) も返すため、コンパス
 * (`heading`) の更新のたびに戻り値の同一性が変わり、購読した
 * コンポーネントが最大 10fps で再レンダリングされてしまう。
 * 一方 **座標はコンパスに依存しない** ので、このフックでは bearing を
 * 計算せず `heading` を購読から外す。全画面地図のような重いコンポーネントは
 * こちらを使い、コンパス更新の再レンダリングを遮断する。
 *
 * 戻り値の形状は `useSnappedPosition().position` と同じ
 * (位置が取れないときは原点 `{0, 0}` を返す点も含めて)。
 */
export function useSnappedCoordinate(): Coordinate {
  const raw = useEffectivePosition();

  return useMemo(() => {
    if (!raw) {
      return { longitude: 0, latitude: 0 };
    }
    // 車道スナップ廃止により、生座標をそのまま返す (v2.1.3)。
    return raw;
  }, [raw]);
}
