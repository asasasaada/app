import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  AppSettings,
  HistoryEntry,
  PlaceInput,
  SavedPlace,
  SavedPlaceCategory,
  SearchResult,
} from '../types';

/* --- 現在のキー --- */
const PLACES_KEY = 'personalnav.places.v1';
const HISTORY_KEY = 'personalnav.history.v2';
const SETTINGS_KEY = 'personalnav.settings.v1';

/* --- 旧バージョンのキー (移行元) --- */
const LEGACY_FAVORITES_KEY = 'personalnav.favorites.v1';
const LEGACY_HOME_KEY = 'personalnav.home.v1';
const LEGACY_WORK_KEY = 'personalnav.work.v1';
const LEGACY_HISTORY_KEY = 'personalnav.history.v1';

/** 履歴の保存上限。 */
export const MAX_HISTORY = 20;

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 保存に失敗してもアプリは動き続ける。
  }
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

/** 履歴の保存上限で切り詰める。 */
function trimHistory(history: HistoryEntry[]): HistoryEntry[] {
  return history.slice(0, MAX_HISTORY);
}

/**
 * 保存済み地点の一覧を読み込む。
 *
 * 新しい形式が無いときは旧形式 (お気に入り / 自宅 / 職場) から移行する。
 */
export async function loadPlaces(): Promise<SavedPlace[]> {
  const stored = await readJson<SavedPlace[]>(PLACES_KEY);
  if (stored) return stored.filter(isValidSavedPlace);

  const [legacyFavorites, legacyHome, legacyWork] = await Promise.all([
    readJson<SearchResult[]>(LEGACY_FAVORITES_KEY),
    readJson<SearchResult>(LEGACY_HOME_KEY),
    readJson<SearchResult>(LEGACY_WORK_KEY),
  ]);

  const migrated: SavedPlace[] = [];
  if (legacyHome) migrated.push(toSavedPlace(legacyHome, 'home'));
  if (legacyWork) migrated.push(toSavedPlace(legacyWork, 'work'));
  for (const item of legacyFavorites ?? []) {
    migrated.push(toSavedPlace(item, 'favorite'));
  }

  if (migrated.length > 0) await savePlaces(migrated);
  return migrated;
}

/** 保存済み地点の一覧を保存する。 */
export async function savePlaces(places: SavedPlace[]): Promise<void> {
  await writeJson(PLACES_KEY, places);
}

/** 履歴を読み込む (新しい順)。 */
export async function loadHistory(): Promise<HistoryEntry[]> {
  const stored = await readJson<HistoryEntry[]>(HISTORY_KEY);
  if (stored) return trimHistory(stored.filter(isValidHistoryEntry));

  // 旧履歴には日時が無いので、移行した時刻から逆算して並べる。
  const legacy = await readJson<SearchResult[]>(LEGACY_HISTORY_KEY);
  const now = Date.now();
  const migrated: HistoryEntry[] = (legacy ?? []).map((item, index) => ({
    id: item.id,
    name: item.name,
    address: item.address,
    lat: item.latitude,
    lon: item.longitude,
    visitedAt: now - index * 60_000,
  }));

  if (migrated.length > 0) await saveHistory(migrated);
  return trimHistory(migrated);
}

/** 履歴を保存する (最大 MAX_HISTORY 件)。 */
export async function saveHistory(history: HistoryEntry[]): Promise<void> {
  await writeJson(HISTORY_KEY, trimHistory(history));
}

/** 設定を読み込む。保存されていなければ null。 */
export async function loadSettings(): Promise<AppSettings | null> {
  return readJson<AppSettings>(SETTINGS_KEY);
}

/** 設定を保存する。 */
export async function saveSettings(settings: AppSettings): Promise<void> {
  await writeJson(SETTINGS_KEY, settings);
}

/** 保存済み地点の型チェック。壊れたデータは読み飛ばす。 */
function isValidSavedPlace(value: unknown): value is SavedPlace {
  if (typeof value !== 'object' || value === null) return false;
  const place = value as Partial<SavedPlace>;
  if (typeof place.id !== 'string' || typeof place.name !== 'string') return false;
  if (typeof place.lat !== 'number' || typeof place.lon !== 'number') return false;
  return place.category === 'home' || place.category === 'work' || place.category === 'favorite';
}

/** 履歴の型チェック。壊れたデータは読み飛ばす。 */
function isValidHistoryEntry(value: unknown): value is HistoryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<HistoryEntry>;
  if (typeof entry.id !== 'string' || typeof entry.name !== 'string') return false;
  if (typeof entry.lat !== 'number' || typeof entry.lon !== 'number') return false;
  return typeof entry.visitedAt === 'number';
}
