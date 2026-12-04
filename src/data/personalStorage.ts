/**
 * 个人状态持久化与 VPS 跨设备云同步管理（收藏夹 + 已领取状态 + 推送规则 + Telegram 状态）
 *
 * 1. 在纯静态环境（如 GitHub Pages）下，读写浏览器 localStorage (`woolradar-personal-v1`)；
 * 2. 在 VPS 全栈环境（如 http://fr2.switched.cloud:26777）下，自动与 `/api/state` 双向合并同步，
 *    实现手机端与电脑端标记“已领取 / 收藏 / 推送规则”实时互通。
 */

import type { PushSettingsConfig } from './woolData';

export const PERSONAL_STORAGE_KEY = 'woolradar-personal-v1';
export const LEGACY_BOOKMARKS_KEY = 'woolradar_bookmarks';

export interface PersonalState {
  claimed: string[];
  favorites: string[];
  pushSettings?: PushSettingsConfig;
  updatedAt?: string;
}

export interface VpsTelegramMeta {
  enabled: boolean;
  chatId: string;
  hasBotToken: boolean;
  botTokenMasked: string;
  autoPushNew: boolean;
  siteUrl?: string;
}

export interface VpsRemoteStatePayload extends PersonalState {
  telegram?: VpsTelegramMeta;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function dedupeStrings(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item === 'string' && item.trim()) {
      const s = item.trim();
      if (!seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
  }
  return out;
}

export function loadPersonalState(storage?: StorageLike | null): PersonalState {
  if (!storage) return { claimed: [], favorites: [] };
  try {
    const raw = storage.getItem(PERSONAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersonalState>;
      return {
        claimed: dedupeStrings(parsed.claimed),
        favorites: dedupeStrings(parsed.favorites),
        ...(parsed.pushSettings ? { pushSettings: parsed.pushSettings } : {}),
        ...(typeof parsed.updatedAt === 'string' ? { updatedAt: parsed.updatedAt } : {}),
      };
    }

    // 兼容旧版 woolradar_bookmarks
    const legacyRaw = storage.getItem(LEGACY_BOOKMARKS_KEY);
    if (legacyRaw) {
      const legacyBookmarks = dedupeStrings(JSON.parse(legacyRaw));
      const migrated: PersonalState = { claimed: [], favorites: legacyBookmarks };
      savePersonalState(storage, migrated);
      return migrated;
    }
  } catch {
    // ignore storage errors
  }
  return { claimed: [], favorites: [] };
}

export function savePersonalState(
  storage: StorageLike | null | undefined,
  state: PersonalState
): void {
  if (!storage) return;
  try {
    const clean: PersonalState = {
      claimed: dedupeStrings(state.claimed),
      favorites: dedupeStrings(state.favorites),
      ...(state.pushSettings ? { pushSettings: state.pushSettings } : {}),
      updatedAt: state.updatedAt || new Date().toISOString(),
    };
    storage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore quota errors
  }
}

export function toggleClaimedId(claimed: string[], id: string): string[] {
  return claimed.includes(id)
    ? claimed.filter((item) => item !== id)
    : [id, ...claimed];
}

/**
 * 合并本地状态与服务端状态：
 * - `claimed` 与 `favorites` 取并集（保留顺序，最新在前），确保任何一端标记的已领/收藏不会丢失；
 * - `pushSettings` 以 incoming（若提供）优先，否则保留 existing。
 */
export function mergePersonalState(
  base: PersonalState,
  incoming: Partial<PersonalState>
): PersonalState {
  return {
    claimed: dedupeStrings([...(incoming.claimed ?? []), ...(base.claimed ?? [])]),
    favorites: dedupeStrings([...(incoming.favorites ?? []), ...(base.favorites ?? [])]),
    pushSettings: incoming.pushSettings ?? base.pushSettings,
    updatedAt: new Date().toISOString(),
  };
}

/** 从 VPS `/api/state` 拉取跨设备状态；在纯静态 GitHub Pages 上静默返回 null。 */
export async function fetchRemotePersonalState(
  apiUrl = './api/state'
): Promise<VpsRemoteStatePayload | null> {
  try {
    const res = await fetch(apiUrl, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as VpsRemoteStatePayload;
    if (!data || typeof data !== 'object') return null;
    return {
      claimed: dedupeStrings(data.claimed),
      favorites: dedupeStrings(data.favorites),
      pushSettings: data.pushSettings,
      updatedAt: data.updatedAt,
      telegram: data.telegram,
    };
  } catch {
    return null;
  }
}

/** 将最新个人状态同步推送到 VPS `/api/state`；在纯静态环境下静默忽略。 */
export async function pushRemotePersonalState(
  state: Partial<PersonalState> & {
    telegram?: {
      enabled?: boolean;
      botToken?: string;
      chatId?: string;
      autoPushNew?: boolean;
      siteUrl?: string;
    };
  },
  apiUrl = './api/state'
): Promise<VpsRemoteStatePayload | null> {
  try {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(state),
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return (await res.json()) as VpsRemoteStatePayload;
  } catch {
    return null;
  }
}
