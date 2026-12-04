/**
 * 24h 羊毛热词分词与趋势 Delta 计算引擎
 * 移植自 wxm0394/freebie-radar/src/server/hot.ts。
 */

import type { WoolItem } from './woolData';

const CJK_STOP = new Set(
  (
    '的 了 和 与 或 在 是 有 我 你 他 她 它 这 那 我们 你们 他们 自己 一个 一些 什么 怎么 如何 为什么 ' +
    '可以 可能 应该 需要 支持 使用 开始 时候 之后 之前 现在 今天 昨天 明天 已经 还有 就是 不是 没有 ' +
    '这个 那个 一下 以及 因为 所以 但是 如果 然后 而且 不过 大家 目前 直接 一键 详情 地址 原文 ' +
    '介绍 教程 方法 官网 最新 更新 发布 上线 新增 新增至 免费 免费领 领取 分享 福利 白嫖 限时 限量 名额 ' +
    '先到先得 手慢无 速度 来了 好价 只要 超过 以上 以下 左右 更多 全部 部分 各种 一起 另外 同时 注意 ' +
    '建议 推荐 官方 活动 时间 问题 内容 东西 进行 通过 真的 非常 特别 完全 一直 还是 也是 都有 ' +
    '免费获取 免费下载 免费试用 额度变化 价格变化 厂商新闻 其他变化 免费层 免费额度 ' +
    '剩余 价值 一台 到底 现车 入口 直达 秒 元 月 年 个 张 只 份 次 天 小时 分钟'
  ).split(/\s+/)
);

const EN_STOP = new Set(
  (
    'the and for with you your free new get now from this that are was were will can could should would ' +
    'all any out one two three day days today more than about into over just like use using used how what ' +
    'why when where which who not but its has have had been they them their our my his her she he we ' +
    'to of at by is in on or as an it be if so no do up nov dec oct jan feb mar apr may jun jul aug sep ' +
    'http https www com net org html rss feed blog post posts news site page link links edit update ' +
    'updates version release releases available offer offers sale deal deals only also than then ' +
    'after before between during without within under above off model models api tier quota credits'
  )
    .split(/\s+/)
    .filter(Boolean)
);

const JUNK_RE = /^[0-9\p{P}\p{S}\s]+$/u;

const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter('zh-CN', { granularity: 'word' })
    : null;

/** 把标题切分为候选热点词（过滤中英停用词、URL 与纯数字标点）。 */
export function tokenizeTitle(title: string): string[] {
  const cleaned = (title || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(?:ly|to|cc|gg|io|me|co|com|net|org|cn|top)\b/gi, ' ');
  const out: string[] = [];

  if (segmenter) {
    for (const part of segmenter.segment(cleaned)) {
      if (!part.isWordLike) continue;
      const raw = part.segment.trim();
      if (raw.length < 2 || JUNK_RE.test(raw)) continue;
      const word = raw.toLowerCase();
      if (/^[a-z]/.test(word)) {
        if (word.length < 3 || word.includes('.') || EN_STOP.has(word)) continue;
      } else if (CJK_STOP.has(word)) {
        continue;
      }
      out.push(word);
    }
    return out;
  }

  // Fallback tokenizer when Intl.Segmenter is unavailable
  const fallbackTokens = cleaned.match(/[A-Za-z][A-Za-z0-9_-]{2,}|[\u4e00-\u9fff]{2,6}/g) ?? [];
  for (const raw of fallbackTokens) {
    const word = raw.toLowerCase();
    if (/^[a-z]/.test(word)) {
      if (!EN_STOP.has(word)) out.push(word);
    } else if (!CJK_STOP.has(word)) {
      out.push(word);
    }
  }
  return out;
}

export interface HotWordTrend {
  word: string;
  count: number;
  prevCount: number;
  delta: number;
}

/**
 * 计算当前窗口（默认 72 小时）对比上一等长窗口的热点词排行与增量 Delta。
 */
export function computeHotWordTrends(
  items: WoolItem[],
  nowIso: string,
  windowHours = 72,
  limit = 8
): HotWordTrend[] {
  const nowMs = new Date(nowIso).getTime();
  const windowMs = windowHours * 3600 * 1000;
  const currStart = nowMs - windowMs;
  const prevStart = currStart - windowMs;

  const currCounts = new Map<string, number>();
  const prevCounts = new Map<string, number>();

  for (const item of items) {
    const pubMs = new Date(item.publishedAt).getTime();
    if (!Number.isFinite(pubMs)) continue;
    const uniqueWords = new Set(tokenizeTitle(`${item.sourceName} ${item.title}`));
    if (pubMs >= currStart && pubMs <= nowMs + 3600_000) {
      for (const w of uniqueWords) {
        currCounts.set(w, (currCounts.get(w) ?? 0) + 1);
      }
    } else if (pubMs >= prevStart && pubMs < currStart) {
      for (const w of uniqueWords) {
        prevCounts.set(w, (prevCounts.get(w) ?? 0) + 1);
      }
    }
  }

  // 若当前时间窗口内条目较少（例如静态历史快照），退化为对全量列表统计词频
  if (currCounts.size === 0) {
    for (const item of items) {
      const uniqueWords = new Set(tokenizeTitle(`${item.sourceName} ${item.title}`));
      for (const w of uniqueWords) {
        currCounts.set(w, (currCounts.get(w) ?? 0) + 1);
      }
    }
  }

  const trends: HotWordTrend[] = [];
  for (const [word, count] of currCounts.entries()) {
    const prevCount = prevCounts.get(word) ?? 0;
    trends.push({
      word,
      count,
      prevCount,
      delta: count - prevCount,
    });
  }

  trends.sort((a, b) => b.count - a.count || b.delta - a.delta || a.word.localeCompare(b.word));
  return trends.slice(0, limit);
}
