import { create } from 'zustand';
import { MAX_HISTORY, loadHistory, loadPlaces, saveHistory, savePlaces } from '../services/storage';
import type { HistoryEntry, PlaceInput, SavedPlace, SavedPlaceCategory } from '../types';

interface PlacesStore {
  /** 保存済みの地点 (自宅 / 職場 / お気に入り)。 */
  places: SavedPlace[];
  /** 目的地の履歴 (新しい順)。 */
  history: HistoryEntry[];
  /** 保存済みデータの読み込みが終わったか。 */
  hydrated: boolean;

  /** 保存済みのデータを読み込む。 */
  hydrate: () => Promise<void>;

  /** お気に入りを登録・解除する。 */
  toggleFavorite: (place: PlaceInput) => void;
  /** 「自宅」を登録する (null で解除)。 */
  setHomePlace: (place: PlaceInput | null) => void;
  /** 「職場」を登録する (null で解除)。 */
  setWorkPlace: (place: PlaceInput | null) => void;
  /** 保存済みの地点を削除する。 */
  removePlace: (category: SavedPlaceCategory, id: string) => void;

  /** 目的地の履歴に追加する (同じ場所は先頭へ移動)。 */
  pushHistory: (place: PlaceInput) => void;
  /** 履歴を 1 件削除する。 */
  removeHistory: (id: string) => void;
  /** 履歴をすべて削除する。 */
  clearHistory: () => void;
}

/** 地点を保存用データへ変換する。 */
function toSavedPlace(place: PlaceInput, category: SavedPlaceCategory): SavedPlace {
  return {
    id: place.id,
    name: place.name,
    address: place.address,
    lat: place.latitude,
    lon: place.longitude,
    category,
  };
}

/**
 * 保存する地点 (自宅・職場・お気に入り) と目的地履歴のストア。
 *
 * データは `AsyncStorage` へ JSON で保存する。
 * ネイティブモジュールの追加を伴わないので、ビルドし直さなくても
 * いまの APK のまま動く。
 */
export const usePlacesStore = create<PlacesStore>((set, get) => ({
  places: [],
  history: [],
  hydrated: false,

  hydrate: async () => {
    const [places, history] = await Promise.all([loadPlaces(), loadHistory()]);
    set({ places, history, hydrated: true });
  },

  toggleFavorite: (place) => {
    const { places } = get();
    const exists = places.some(
      (item) => item.category === 'favorite' && item.id === place.id,
    );

    const next = exists
      ? places.filter((item) => !(item.category === 'favorite' && item.id === place.id))
      : [...places, toSavedPlace(place, 'favorite')];

    set({ places: next });
    void savePlaces(next);
  },

  setHomePlace: (place) => {
    const { places } = get();
    const next = [
      ...places.filter((item) => item.category !== 'home'),
      ...(place ? [toSavedPlace(place, 'home')] : []),
    ];
    set({ places: next });
    void savePlaces(next);
  },

  setWorkPlace: (place) => {
    const { places } = get();
    const next = [
      ...places.filter((item) => item.category !== 'work'),
      ...(place ? [toSavedPlace(place, 'work')] : []),
    ];
    set({ places: next });
    void savePlaces(next);
  },

  removePlace: (category, id) => {
    const { places } = get();
    const next = places.filter((item) => !(item.category === category && item.id === id));
    if (next.length === places.length) return;
    set({ places: next });
    void savePlaces(next);
  },

  pushHistory: (place) => {
    const { history } = get();
    const entry: HistoryEntry = {
      id: place.id,
      name: place.name,
      address: place.address,
      lat: place.latitude,
      lon: place.longitude,
      visitedAt: Date.now(),
    };

    // 同じ場所は先頭へ移動し、上限を超えた分は捨てる。
    const next = [entry, ...history.filter((item) => item.id !== place.id)].slice(
      0,
      MAX_HISTORY,
    );
    set({ history: next });
    void saveHistory(next);
  },

  removeHistory: (id) => {
    const { history } = get();
    const next = history.filter((item) => item.id !== id);
    if (next.length === history.length) return;
    set({ history: next });
    void saveHistory(next);
  },

  clearHistory: () => {
    set({ history: [] });
    void saveHistory([]);
  },
}));
