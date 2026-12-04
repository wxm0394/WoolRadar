/**
 * 个人“已领取 (claimed)”与“收藏 (favorites)”本地持久化管理
 * 移植自 wxm0394/PerkRadar/src/lib/personal-storage.ts，并兼容 WoolRadar 现有收藏键。
 */

export interface PersonalWoolState {
  claimed: string[];
  favorites: string[];
}

export const PERSONAL_STORAGE_KEY = 'woolradar-personal-v1';
export const LEGACY_BOOKMARKS_KEY = 'woolradar_bookmarks';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function sanitizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .slice(0, 10_000);
}

export function loadPersonalState(
  store: StorageLike,
  fallback: PersonalWoolState = { claimed: [], favorites: [] }
): PersonalWoolState {
  try {
    const current = store.getItem(PERSONAL_STORAGE_KEY);
    if (current) {
      const parsed = JSON.parse(current);
      if (parsed && typeof parsed === 'object') {
        return {
          claimed: sanitizeStringArray((parsed as Record<string, unknown>).claimed),
          favorites: sanitizeStringArray((parsed as Record<string, unknown>).favorites),
        };
      }
    }
    const legacyBookmarks = store.getItem(LEGACY_BOOKMARKS_KEY);
    if (legacyBookmarks) {
      const favs = sanitizeStringArray(JSON.parse(legacyBookmarks));
      const migrated: PersonalWoolState = { claimed: fallback.claimed, favorites: favs };
      try {
        store.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(migrated));
      } catch {
        // ignore quota errors
      }
      return migrated;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function savePersonalState(store: StorageLike, state: PersonalWoolState): void {
  try {
    store.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function toggleClaimedId(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [id, ...list];
}
