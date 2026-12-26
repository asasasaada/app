import { useEffect, useMemo, useState } from 'react';
import { loadRide, loadRideIndex } from '../services/rideStorage';
import { useAppStore } from '../store/useAppStore';
import { useRideStore } from '../store/useRideStore';
import type { RideLog } from '../types';

/**
 * 走破マップ (過去のライドログ軌跡) のオーバーレイ用 GeoJSON。
 *
 * - トグルが ON のあいだだけ走行記録ファイルを読み込む
 *   (OFF のときはメモリからも捨てる)。
 * - ライド一覧が変わった・記録が終わった ときは読み直す。
 * - 軌跡は 1 つの `MultiLineString` にまとめる
 *   (GeoJSON ソース 1 つ・レイヤー 2 枚で描ける)。
 */

/** 描画する軌跡点の総数の上限 (それ以上はライドごとに等間隔に間引く)。 */
const MAX_TOTAL_POINTS = 15000;

/** オーバーレイの GeoJSON (MultiLineString 1 個の Feature)。 */
interface RideTracksGeoJson {
  type: 'Feature';
  properties: Record<string, never>;
  geometry: {
    type: 'MultiLineString';
    coordinates: [number, number][][];
  };
}

/**
 * 走破マップのオーバーレイデータを返す。
 *
 * 返り値は `useMemo` で保持されるため、位置更新 (1Hz) などで
 * 再レンダリングしても GeoJSON は作り直されない。
 * トグル OFF のときは null (ソースごと取り除く)。
 */
export function useRideTracksOverlay(): RideTracksGeoJson | null {
  const showRideTracks = useAppStore((state) => state.showRideTracks);
  // ライド一覧が変わった = 新しいライドが保存された (更新検知)。
  const rides = useRideStore((state) => state.rides);
  // 記録が終わったタイミングでも読み直す (一覧より先に切り替わることがあるため)。
  const recording = useRideStore((state) => state.progress.recording);

  /** 読み込んだライド本体 (トラック付き)。 */
  const [logs, setLogs] = useState<RideLog[]>([]);

  useEffect(() => {
    if (!showRideTracks) {
      // トグル OFF になったらメモリを解放する (同期 setState は
      // cascading render になるため非同期に一度だけ流す)。
      const timer = setTimeout(() => setLogs([]), 0);
      return () => clearTimeout(timer);
    }

    let cancelled = false;
    void (async () => {
      try {
        const index = await loadRideIndex();
        const loaded = await Promise.all(index.map((item) => loadRide(item.id)));
        if (cancelled) return;
        setLogs(
          loaded.filter((log): log is RideLog => log != null && log.track.length >= 2),
        );
      } catch {
        // 読めなくても地図は生かす (オーバーレイだけ出ない)。
        if (!cancelled) setLogs([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showRideTracks, rides, recording]);

  return useMemo<RideTracksGeoJson | null>(() => {
    if (!showRideTracks || logs.length === 0) return null;

    const totalPoints = logs.reduce((sum, log) => sum + log.track.length, 0);
    // 総点数が上限を超えるときはライドごとに等間隔に間引く。
    const needsDecimation = totalPoints > MAX_TOTAL_POINTS;
    const budgetPerRide = Math.max(2, Math.floor(MAX_TOTAL_POINTS / logs.length));

    const lines = logs.map((log) => {
      if (!needsDecimation) {
        return log.track.map((point) => [point.longitude, point.latitude] as [number, number]);
      }
      const stride = Math.ceil(log.track.length / budgetPerRide);
      const line: [number, number][] = [];
      for (let i = 0; i < log.track.length; i += stride) {
        const point = log.track[i];
        line.push([point.longitude, point.latitude]);
      }
      const last = log.track[log.track.length - 1];
      if (last) line.push([last.longitude, last.latitude]);
      return line;
    });

    return {
      type: 'Feature',
      properties: {},
      geometry: { type: 'MultiLineString', coordinates: lines },
    };
  }, [showRideTracks, logs]);
}
