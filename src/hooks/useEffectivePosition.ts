import { useEffect, useState } from 'react';
import {
  getFusionSnapshot,
  subscribeFusion,
} from '../services/sensorFusion';
import { useLocationStore } from '../store/useLocationStore';
import type { Coordinate } from '../types';

/**
 * センサー融合の「GPS 途切れ中のデッドレコニング座標」だけを購読する。
 *
 * 外挿が動いているあいだだけ座標オブジェクトが替わり、
 * GPS が正常なあいだは常に同じ null を返す (再描画なし)。
 * デッドレコニングは最大 15 秒、外挿ループは 4Hz なので
 * 購読側の再描画もその頻度に収まる。
 */
export function useExtrapolatedPosition(): Coordinate | null {
  const [extrapolated, setExtrapolated] = useState<Coordinate | null>(null);

  useEffect(() => {
    // スナップショットの参照が替わったときだけ state を更新する
    // (融合エンジンは変化時しか publish しない)。
    const sync = (): void => {
      const next = getFusionSnapshot().extrapolated;
      setExtrapolated((current) =>
        current === next ||
        (current != null && next != null && current.latitude === next.latitude && current.longitude === next.longitude)
          ? current
          : next,
      );
    };
    sync();
    return subscribeFusion(sync);
  }, []);

  return extrapolated;
}

/**
 * 画面が使う「いまの現在地」。
 *
 * - デモ走行中は疑似位置 (`demoPosition`)
 * - GPS が途切れた (2.5 秒以上未更新 / 精度 35m 以上悪化) ときは
 *   センサー融合エンジンのデッドレコニング座標 (最大 15 秒の外挿)
 * - それ以外は実測の GPS 位置を返す。
 *   実測位置はデモ中も取得し続けるので、解除すればそのまま現在地へ戻れる。
 */
export function useEffectivePosition(): Coordinate | null {
  const demoPosition = useLocationStore((state) => state.demoPosition);
  const position = useLocationStore((state) => state.position);
  const extrapolated = useExtrapolatedPosition();
  return demoPosition ?? extrapolated ?? position;
}
