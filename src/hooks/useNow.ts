import { useEffect, useState } from 'react';

/**
 * 現在の時刻を一定間隔で返すフック。
 *
 * 営業時間の判定 (`opening_hours`) には現在時刻が必要だが、
 * 描画のなかで `Date.now()` や `new Date()` を呼ぶと
 * React の purity ルールに抵触する。
 * そこでタイマーで更新した値を state に保持して参照する。
 *
 * 最初の描画では `null` を返す (時刻がまだ求まっていないため)。
 *
 * @param intervalMs 更新間隔 (ms)。営業時間の判定は 1 分単位で十分。
 */
export function useNow(intervalMs = 60_000): Date | null {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const update = () => setNow(new Date());

    // 初回は次のイベントループで更新する
    // (描画のなかで setState をしないため)。
    const timer = setTimeout(update, 0);
    const interval = setInterval(update, intervalMs);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [intervalMs]);

  return now;
}
