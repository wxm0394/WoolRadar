/**
 * LLM 与免费福利端点实时存活与延迟探测器（借鉴 wxm0394/free-tier-probe 与 Switchyard）
 *
 * 在 VPS 服务端（如法国 France-2 节点）或采集流水线中对主流免费 API 端点发起轻量探测，
 * 判断端点当前是否存活（online）、限流（rate_limited，HTTP 429）或不可达（offline），
 * 并测量真实 HTTP 响应延迟（latencyMs）。同时支持静态 GitHub Pages 下的浏览器端 CORS 实时测速。
 */

export type ProbeStatus = 'online' | 'rate_limited' | 'offline';

export interface ProbeTarget {
  id: string;
  vendorName: string;
  /** 用于匹配 WoolItem.title 或 WoolItem.sourceName 的别名集合（小写） */
  matchKeywords: string[];
  url: string;
  method?: 'GET' | 'HEAD';
  /** 是否支持浏览器端直接跨域 CORS 探测（用于 GitHub Pages 静态模式） */
  corsFriendly?: boolean;
}

export interface EndpointProbeResult {
  id: string;
  vendorName: string;
  url: string;
  status: ProbeStatus;
  httpStatus: number | null;
  latencyMs: number | null;
  checkedAt: string;
  note?: string;
}

export const PROBE_TARGETS: ProbeTarget[] = [
  {
    id: 'probe-openrouter',
    vendorName: 'OpenRouter',
    matchKeywords: ['openrouter'],
    url: 'https://openrouter.ai/api/v1/models',
    corsFriendly: true,
  },
  {
    id: 'probe-mistral',
    vendorName: 'Mistral AI',
    matchKeywords: ['mistral', 'codestral'],
    url: 'https://api.mistral.ai/v1/models',
  },
  {
    id: 'probe-groq',
    vendorName: 'Groq',
    matchKeywords: ['groq'],
    url: 'https://api.groq.com/openai/v1/models',
  },
  {
    id: 'probe-gemini',
    vendorName: 'Google Gemini',
    matchKeywords: ['gemini', 'google ai', 'ai studio'],
    url: 'https://generativelanguage.googleapis.com/$discovery/rest?version=v1beta',
    corsFriendly: true,
  },
  {
    id: 'probe-siliconflow',
    vendorName: 'SiliconFlow 硅基流动',
    matchKeywords: ['siliconflow', '硅基流动'],
    url: 'https://api.siliconflow.cn/v1/models',
  },
  {
    id: 'probe-cerebras',
    vendorName: 'Cerebras',
    matchKeywords: ['cerebras'],
    url: 'https://api.cerebras.ai/v1/models',
  },
  {
    id: 'probe-nvidia',
    vendorName: 'NVIDIA NIM',
    matchKeywords: ['nvidia', 'nim'],
    url: 'https://integrate.api.nvidia.com/v1/models',
  },
  {
    id: 'probe-epic',
    vendorName: 'Epic Games',
    matchKeywords: ['epic games', 'epic 商城', 'epic喜加一'],
    url: 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN',
  },
];

const DEFAULT_UA =
  'Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)';

/**
 * 根据 HTTP 状态码分类端点存活状态：
 * - 200..299 或 401/403（鉴权网关正常响应，说明 API 端点在线且未 5xx 宕机）：online
 * - 429：rate_limited
 * - 其余（5xx 或网络异常）：offline
 */
export function classifyHttpProbeStatus(httpStatus: number | null): ProbeStatus {
  if (httpStatus === null) return 'offline';
  if (httpStatus === 429) return 'rate_limited';
  if ((httpStatus >= 200 && httpStatus < 400) || httpStatus === 401 || httpStatus === 403) {
    return 'online';
  }
  return 'offline';
}

/** 探测单个目标端点，带超时保护。 */
export async function probeSingleTarget(
  target: ProbeTarget,
  timeoutMs = 6000,
  nowIso = new Date().toISOString()
): Promise<EndpointProbeResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(target.url, {
      method: target.method ?? 'GET',
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
      cache: 'no-store',
    });
    const latencyMs = Math.max(1, Date.now() - start);
    const status = classifyHttpProbeStatus(res.status);
    return {
      id: target.id,
      vendorName: target.vendorName,
      url: target.url,
      status,
      httpStatus: res.status,
      latencyMs,
      checkedAt: nowIso,
      note:
        status === 'online'
          ? `HTTP ${res.status} (${latencyMs}ms)`
          : status === 'rate_limited'
          ? `HTTP 429 限流 (${latencyMs}ms)`
          : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      id: target.id,
      vendorName: target.vendorName,
      url: target.url,
      status: 'offline',
      httpStatus: null,
      latencyMs: null,
      checkedAt: nowIso,
      note: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 并发探测所有配置的目标端点。 */
export async function probeAllTargets(
  targets: ProbeTarget[] = PROBE_TARGETS,
  timeoutMs = 6000
): Promise<EndpointProbeResult[]> {
  const nowIso = new Date().toISOString();
  return Promise.all(targets.map((t) => probeSingleTarget(t, timeoutMs, nowIso)));
}

/**
 * 浏览器端 CORS 友好端点实时探测（供静态 GitHub Pages 点击“立即多源刷新”时更新真实延迟），
 * 并与静态快照 `public/data/probes.json` 的结果合并。
 */
export async function probeBrowserCorsTargets(
  existingResults: EndpointProbeResult[] = [],
  targets: ProbeTarget[] = PROBE_TARGETS,
  timeoutMs = 4500
): Promise<EndpointProbeResult[]> {
  const corsTargets = targets.filter((t) => t.corsFriendly);
  const nowIso = new Date().toISOString();
  const liveList = await Promise.all(
    corsTargets.map(async (t) => {
      const start = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(t.url, {
          method: 'GET',
          signal: controller.signal,
          cache: 'no-store',
        });
        const latencyMs = Math.max(1, Date.now() - start);
        const status = classifyHttpProbeStatus(res.status);
        return {
          id: t.id,
          vendorName: t.vendorName,
          url: t.url,
          status,
          httpStatus: res.status,
          latencyMs,
          checkedAt: nowIso,
          note: `Browser CORS HTTP ${res.status} (${latencyMs}ms)`,
        } satisfies EndpointProbeResult;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    })
  );

  const merged = new Map<string, EndpointProbeResult>(
    existingResults.map((r) => [r.id, r])
  );
  for (const item of liveList) {
    if (item && item.status === 'online') {
      merged.set(item.id, item);
    }
  }
  return Array.from(merged.values());
}

/** 根据条目标题或来源名称匹配对应的端点探测结果。 */
export function matchProbeForWoolItem(
  item: { title: string; sourceName: string },
  results: EndpointProbeResult[],
  targets: ProbeTarget[] = PROBE_TARGETS
): EndpointProbeResult | null {
  if (!results || results.length === 0) return null;
  const hay = `${item.sourceName} ${item.title}`.toLowerCase();
  const byId = new Map(results.map((r) => [r.id, r]));

  for (const target of targets) {
    if (target.matchKeywords.some((kw) => hay.includes(kw.toLowerCase()))) {
      return byId.get(target.id) ?? null;
    }
  }
  return null;
}
