import { useMemo } from 'react';
import { useSelectedRoute } from './useActiveRoute';
import { useAppStore } from '../store/useAppStore';
import { nextSteepClimbAhead, routeElevationProfile, type SteepClimb } from '../utils/elevation';

/**
 * ナビ中に警告すべき「この先の激坂」を返す。
 *
 * 自転車ナビ中に限り、現在地から前方 150〜300m 以内に始まる
 * 平均斜度 6% 以上の上り坂を探す (仕様どおりの距離帯)。
 * 該当がなければ null (車・徒歩のナビでも常に null)。
 *
 * `useNavProgress` がストアへ書き込む `navProgress` (位置 1Hz) を
 * 購読するので、このフックを置いたコンポーネントはその頻度でだけ
 * 再レンダリングする。プロファイル計算自体はルートごとに
 * キャッシュされるため走査は軽い。
 */
export function useClimbWarning(): SteepClimb | null {
  const mode = useAppStore((state) => state.mode);
  const travelMode = useAppStore((state) => state.travelMode);
  const navProgress = useAppStore((state) => state.navProgress);
  const route = useSelectedRoute();

  // 自転車ナビ中の選択ルートだけが対象。
  const profile = useMemo(
    () => (mode === 'navigating' && travelMode === 'cycling' && route ? routeElevationProfile(route) : null),
    [mode, travelMode, route],
  );

  if (!profile || !navProgress || navProgress.arrived) return null;
  return nextSteepClimbAhead(profile, navProgress.distanceAlong);
}
