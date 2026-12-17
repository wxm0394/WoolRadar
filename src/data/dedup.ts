/**
 * 跨源中英双语并查集去重器与来源熔断器：
 * 1. TitleDeduper / clusterWoolItems（移植自 wxm0394/freebie-radar/src/server/enrich/dedup.ts）
 *    - 同时抽取《》内中英文实体与纯英文/中文主干词
 *    - 通过并查集（Union-Find）将跨源重复报道聚合为连通分量
 * 2. resilientSource（移植自 wxm0394/PerkRadar/src/lib/source-resilience.ts）
 *    - 尊重 Retry-After 响应头，连续失败 3 次触发 10 分钟熔断退避
 */

import type { WoolItem } from './woolData';

const MERGE_STOP = new Set([
  'epic', 'steam', 'gog', 'games', 'game', 'store', 'mobile', 'android', 'ios', 'pc', 'multi',
  'free', 'freebie', 'freebies', 'giveaway', 'giveaways', 'offer', 'deal', 'deals', 'sale',
  'dlc', 'key', 'keys', 'cdkey', 'license', 'lifetime', 'edition', 'bundle', 'titles', 'title',
  'the', 'for', 'and', 'with', 'via', 'new', 'now', 'week', 'weekly', 'today', 'this', 'next',
  'is', 'are', 'was', 'will', 'be', 'on', 'to', 'of', 'in', 'at', 'from', 'you', 'your', 'get', 'grab', 'claim',
  'available', 'live', 'out', 'here', 'more', 'than', 'just', 'but', 'see', 'below',
  'official', 'percent', 'off', 'keep', 'forever', 'redeem', 'discount', 'coupon', 'promo',
  'ai', 'app', 'apps', 'api', 'web', 'www', 'http', 'https', 'com', 'net', 'org',
  'pro', 'max', 'plus', 'lite', 'beta', 'alpha', 'test', 'demo', 'trial', 'vip',
  'usd', 'eur', 'gbp', 'cny', 'rmb', 'per', 'month', 'months', 'year', 'years', 'day', 'days', 'hour', 'hours',
]);

const BOOK_NOISE = new Set([
  'aff', 'noaff', '无aff', '福利', '羊毛', '限免', '限时免费', '免费', '免费领', '免费领取',
  '喜加一', '白嫖', '活动', '教程', '攻略', '推荐', '公告', '置顶', '转载', '首发', '原创',
  '求助', '讨论', '抽奖', '优惠', 'epic', 'steam', 'gog',
]);

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
const BRACKET_TAG_RE = /【[^】]*】|\[[^\]]*\]/g;
const PAREN_TAG_RE = /（[^）]*）|\([^)]*\)/g;
const CN_FILLER_RE =
  /(?:额度变化|价格变化|厂商新闻|其他变化|免费领取|免费领|免费送|限时免费|限免|免费层|免费额度|免费|白嫖|喜加一|无aff|攻略|教程|活动|本周|本月|今日|今天|新增|上线|的)/gi;

function utf8ByteLength(s: string): number {
  let bytes = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else bytes += 3;
  }
  return bytes;
}

function isValidKey(key: string): boolean {
  return Boolean(key) && utf8ByteLength(key) >= 4;
}

function extractLatinKey(text: string): string {
  const words = (text.match(/[A-Za-z][A-Za-z0-9:'!.-]{1,}/g) ?? [])
    .map((w) => w.replace(/[.'!-]+$/, '').toLowerCase())
    .filter((w) => w.length > 1 && !MERGE_STOP.has(w));
  if (!words.length) return '';
  return [...new Set(words)].slice(0, 4).join(' ');
}

// 标题模板里的通用中文词：剥掉英文实体后只剩这类词时，CJK 键没有区分度，
// 会把不同条目误合并（如 12 条「新增免费模型 X」剥完同为「模型」）。
const GENERIC_CJK_RE =
  /(?:模型|额度|变化|新增|上线|厂商|新闻|上下文|免费|领取|活动|优惠|折扣|价格|套餐|订阅|会员|用户|服务|平台|工具|应用|版本|更新|发布|推出|支持|功能|积分|奖励|礼包|福利|羊毛|限时|限免|白嫖|喜加一|教程|攻略|公告|推荐)/g;

function extractCjkKey(text: string, strict = false): string {
  const withoutLatin = text.replace(/[A-Za-z][A-Za-z0-9:'!.-]*/g, ' ');
  let cleaned = withoutLatin.replace(/[^\u4e00-\u9fff\u3400-\u4dbf0-9]+/g, '').trim();
  if (strict) {
    // 非《》标题：先去掉通用词，剩余汉字不足 4 个则不用 CJK 键，
    // 避免模板化标题靠通用词误合并；《》内与别名中文名是具体实体，不走 strict。
    cleaned = cleaned.replace(GENERIC_CJK_RE, '');
    const cjkCount = (cleaned.match(CJK_RE) ?? []).length;
    return cjkCount >= 4 ? cleaned.slice(0, 32) : '';
  }
  const cjkCount = (cleaned.match(CJK_RE) ?? []).length;
  return cjkCount >= 2 ? cleaned.slice(0, 32) : '';
}

/**
 * 从标题中抽取 1～2 个跨源去重指纹键（支持中英双语《》桥接）。
 */

export function normalizeDedupSynonyms(title: string): string {
  return title
    .replace(/(?:哔哩哔哩|bilibili|小破站)/gi, 'b站')
    .replace(/免费赠送|赠送/g, '送')
    .replace(/七天/g, '7天')
    .replace(/三天/g, '3天')
    .replace(/五天/g, '5天')
    .replace(/一个月/g, '1个月')
    .replace(/一年/g, '1年')
    .replace(/(?:原价|(?<!剩余)价值|总价值|售价|定价|官方价|市价)\s*[¥￥$]?\s*\d+(?:\.\d+)?/g, ' ');
}

const ALIAS_LATIN = "(?:[A-Za-z][A-Za-z0-9&'’\\-]*|&)";
const ALIAS_LATIN_NAME = `${ALIAS_LATIN}(?:\\s*${ALIAS_LATIN}){0,4}`;
const ALIAS_CN_KEY = '(?:中文名(?!字)|中文名称|官方译名|官方中文名|中文译名|中译名|译名|又名|中文叫)';
const ALIAS_EN_KEY = '(?:英文名(?!字)|英文名称|英文名字|外文名|原名)';
const ALIAS_LATIN_FIRST_RE = new RegExp(
  `(${ALIAS_LATIN_NAME})[\\s，,（(、:：》]*${ALIAS_CN_KEY}\\s*[:：]?\\s*([\\u4e00-\\u9fff·]{2,12}?)(?=[\\s，,。；;、！!？?)）》]|$)`,
  'g'
);
const ALIAS_CJK_FIRST_RE = new RegExp(
  `([\\u4e00-\\u9fff·]{2,12}?)[》》）)]?\\s*[，,（(、:：]\\s*${ALIAS_EN_KEY}\\s*[:：]?\\s*[（(]?(${ALIAS_LATIN_NAME})`,
  'g'
);

/**
 * 从标题/正文里学习「英文名 + 中文名」双语对照（移植自 freebie-radar v1.3.0 dedup.ts Commit 6f0c131）。
 */
export function extractAliasPairs(text: string): Array<{ latin: string; cjk: string }> {
  const out: Array<{ latin: string; cjk: string }> = [];
  if (!text) return out;
  const push = (latin: string, cjk: string) => {
    const l = latin.replace(/\s+/g, ' ').trim();
    const c = cjk.trim();
    if (!l || !c) return;
    if (out.some((p) => p.latin === l && p.cjk === c)) return;
    out.push({ latin: l, cjk: c });
  };
  for (const m of text.matchAll(ALIAS_LATIN_FIRST_RE)) push(m[1] ?? '', m[2] ?? '');
  for (const m of text.matchAll(ALIAS_CJK_FIRST_RE)) push(m[2] ?? '', m[1] ?? '');
  return out;
}

export function extractMergeKeys(rawTitle: string): string[] {
  const title = normalizeDedupSynonyms(rawTitle);
  const keys: string[] = [];
  const addKey = (k: string) => {
    if (isValidKey(k) && !keys.includes(k)) keys.push(k);
  };

  for (const m of title.matchAll(/《([^》]{1,40})》/g)) {
    const inner = m[1].trim();
    const norm = inner.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '');
    if (BOOK_NOISE.has(norm)) continue;
    addKey(extractLatinKey(inner));
    addKey(extractCjkKey(inner));
  }
  if (keys.length > 0) return keys;

  const stripped = title
    .replace(BRACKET_TAG_RE, ' ')
    .replace(PAREN_TAG_RE, ' ')
    .replace(CN_FILLER_RE, ' ');

  addKey(extractLatinKey(stripped));
  addKey(extractCjkKey(stripped, true));
  return keys;
}

/**
 * 使用并查集（Union-Find）对跨源 WoolItem 列表做连通分量去重：
 * 只要存在双语桥接条目（如“《斗阵骑士 Knightica》限免”连接“《斗阵骑士》免费领”与“Knightica Free”），
 * 同组条目即合并为单张主卡片，并在 dupCount / duplicateSources 中保留跨源统计。
 */
export function clusterWoolItems(items: WoolItem[]): WoolItem[] {
  if (items.length <= 1) return items;

  const parent = items.map((_, i) => i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    let curr = x;
    while (curr !== root) {
      const nxt = parent[curr];
      parent[curr] = root;
      curr = nxt;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    }
  };

  // 第一轮：从所有条目的标题与描述/条件中学习中英双语别名映射（cjkKey -> latinKey）
  const aliasMap = new Map<string, string>();
  for (const item of items) {
    const text = `${item.title} ${item.reward || ''} ${item.condition || ''}`;
    for (const { latin, cjk } of extractAliasPairs(text)) {
      const lKey = extractLatinKey(latin);
      const cKey = extractCjkKey(cjk);
      if (isValidKey(lKey) && isValidKey(cKey) && lKey !== cKey) {
        aliasMap.set(cKey, lKey);
      }
    }
  }

  const keyOwner = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const keys = extractMergeKeys(item.title);
    for (const rawKey of keys) {
      const k = aliasMap.get(rawKey) ?? rawKey;
      const scopedKey = `${item.category}::${k}`;
      const prev = keyOwner.get(scopedKey);
      if (prev !== undefined) {
        union(prev, i);
      } else {
        keyOwner.set(scopedKey, i);
      }
    }
  }

  const groups = new Map<number, WoolItem[]>();
  for (let i = 0; i < items.length; i++) {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(items[i]);
    else groups.set(root, [items[i]]);
  }

  const merged: WoolItem[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    // 优先选核验状态更高、其次有官方直达链接的条目作为主卡片
    const verifyRank = (item: WoolItem): number =>
      item.verificationStatus === '官方已核验'
        ? 2
        : item.verificationStatus === '社区线索'
          ? 1
          : 0;
    const sorted = [...group].sort((a, b) => {
      if (verifyRank(b) !== verifyRank(a)) {
        return verifyRank(b) - verifyRank(a);
      }
      if (Boolean(b.hasOfficialLink) !== Boolean(a.hasOfficialLink)) {
        return b.hasOfficialLink ? 1 : -1;
      }
      return (b.publishedAt || '').localeCompare(a.publishedAt || '');
    });
    const primary = sorted[0];
    const sourceNames = [...new Set(group.map((g) => g.sourceName).filter(Boolean))];
    merged.push({
      ...primary,
      dupCount: group.length,
      duplicateSources: sourceNames,
    });
  }
  return merged;
}

// ── 来源熔断与 Retry-After 退避（移植自 PerkRadar/src/lib/source-resilience.ts） ──
export class SourceHttpError extends Error {
  status: number;
  retryAfterMs: number;
  constructor(message: string, status: number, retryAfterMs = 0) {
    super(message);
    this.name = 'SourceHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

interface CircuitState {
  failures: number;
  openUntil: number;
}

const circuits = new Map<string, CircuitState>();

export function resetCircuitsForTests(): void {
  circuits.clear();
}

export async function resilientSource<T>(
  id: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
  options: {
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {}
): Promise<T> {
  const now = options.now ?? Date.now;
  const wait =
    options.wait ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const state = circuits.get(id) ?? { failures: 0, openUntil: 0 };
  if (state.openUntil > now()) {
    throw new Error(`circuit_open 来源 ${id} 暂停，等待退避窗口结束`);
  }

  try {
    for (let attempt = 0; ; attempt++) {
      try {
        signal?.throwIfAborted();
        const result = await run();
        circuits.delete(id);
        return result;
      } catch (error) {
        const retryable =
          error instanceof SourceHttpError &&
          (error.status === 429 || error.status === 503);
        if (error instanceof SourceHttpError && error.retryAfterMs > 0) {
          state.openUntil = now() + error.retryAfterMs;
        }
        if (!retryable || attempt >= 2) throw error;
        const ms = Math.max(500 * 2 ** attempt, error.retryAfterMs);
        if (ms > 5000) throw error;
        await wait(ms);
      }
    }
  } catch (error) {
    state.failures += 1;
    if (state.failures >= 3) {
      state.openUntil = Math.max(state.openUntil, now() + 10 * 60_000);
    }
    circuits.set(id, state);
    throw error;
  }
}
