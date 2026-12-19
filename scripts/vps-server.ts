#!/usr/bin/env npx tsx
/**
 * WoolRadar 单端口全栈 VPS 守护服务端（默认监听 0.0.0.0:26777，适配 fr2.switched.cloud 同号端口映射）
 *
 * 核心能力：
 * 1. 静态前端托管：同时服务 `dist/` 编译产物与实时更新的 `public/data/*.json`（兼容 `/` 与 `/WoolRadar/` 路径）；
 * 2. 5 大实时源并发采集 (`POST /api/refresh`) + 后台每 15 分钟自动轮询调度；
 * 3. 免费 LLM / 平台端点实时存活与延迟探测 (`GET /api/probe`, `POST /api/probe`)；
 * 4. 跨设备状态云同步 (`GET /api/state`, `POST /api/state`，持久化于 `data/vps-state.json`)；
 * 5. 真实 Telegram Bot 增量自动推送与网页端一键测试推送 (`POST /api/telegram/test`)。
 */

import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  DEFAULT_PUSH_SETTINGS,
  type PushSettingsConfig,
  type WoolItem,
} from '../src/data/woolData';
import {
  probeAllTargets,
  type EndpointProbeResult,
} from '../src/data/liveProbe';
import {
  filterItemsForTelegramPush,
  formatTelegramHtmlDigest,
  maskBotToken,
  sendTelegramHtmlMessage,
  type TelegramBotConfig,
} from '../src/data/telegramPush';
import { mergePersonalState } from '../src/data/personalStorage';
import {
  applyLifecycleEvent,
  sortOffersByLifecycle,
  validateLifecycleEvent,
  type OfferRegistryDocument,
} from '../src/data/offerRegistry';
import { runMultiSourceFetch } from './fetch-source';
import { runOfferProbesAndRebuild } from './probe-offers';

export interface VpsPersistedState {
  claimed: string[];
  favorites: string[];
  pushSettings: PushSettingsConfig;
  telegram: TelegramBotConfig;
  pushedItemIds: string[];
  updatedAt: string;
}

export interface VpsServerOptions {
  port?: number;
  host?: string;
  stateFilePath?: string;
  publicDataDir?: string;
  distDir?: string;
  autoSchedule?: boolean;
  refreshIntervalMs?: number;
  adminToken?: string;
  lifecycleToken?: string;
  requireLifecycleToken?: boolean;
  corsOrigin?: string;
  probeCooldownMs?: number;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function createDefaultVpsState(): VpsPersistedState {
  return {
    claimed: [],
    favorites: [],
    pushSettings: { ...DEFAULT_PUSH_SETTINGS },
    telegram: {
      enabled: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      botToken: process.env.TELEGRAM_BOT_TOKEN || '',
      chatId: process.env.TELEGRAM_CHAT_ID || '',
      autoPushNew: true,
      siteUrl: process.env.WOOLRADAR_SITE_URL || '',
    },
    pushedItemIds: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadVpsStateFromFile(filePath: string): VpsPersistedState {
  const fallback = createDefaultVpsState();
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<VpsPersistedState>;
    return {
      claimed: Array.isArray(raw.claimed) ? raw.claimed : [],
      favorites: Array.isArray(raw.favorites) ? raw.favorites : [],
      pushSettings: raw.pushSettings
        ? { ...DEFAULT_PUSH_SETTINGS, ...raw.pushSettings }
        : fallback.pushSettings,
      telegram: {
        ...fallback.telegram,
        ...(raw.telegram ?? {}),
        botToken: raw.telegram?.botToken || fallback.telegram.botToken,
        chatId: raw.telegram?.chatId || fallback.telegram.chatId,
      },
      pushedItemIds: Array.isArray(raw.pushedItemIds) ? raw.pushedItemIds.slice(-1000) : [],
      updatedAt: raw.updatedAt || fallback.updatedAt,
    };
  } catch {
    return fallback;
  }
}

function writeFileAtomic(filePath: string, content: string, mode?: number): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  fs.writeFileSync(tmpFile, content, mode !== undefined ? { encoding: 'utf8', mode } : 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isRequestAuthorized(req: http.IncomingMessage, expectedToken: string): boolean {
  if (!expectedToken) return true;
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (timingSafeEqualStr(token, expectedToken)) return true;
  }
  const adminHeader = String(req.headers['x-admin-token'] || '').trim();
  if (adminHeader && timingSafeEqualStr(adminHeader, expectedToken)) return true;
  return false;
}

export function saveVpsStateToFile(filePath: string, state: VpsPersistedState): void {
  writeFileAtomic(filePath, JSON.stringify(state, null, 2) + '\n', 0o600);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown,
  corsOrigin = '*'
): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': corsOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
  });
  res.end(body);
}

function loadCurrentWoolItems(publicDataDir: string): WoolItem[] {
  const woolPath = path.join(publicDataDir, 'wool.json');
  if (!fs.existsSync(woolPath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(woolPath, 'utf8')) as { items?: WoolItem[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

/** 可选：当配置了 WOOLRADAR_GIT_BACKUP=1 时，将最新 public/data/*.json 自动备份回 GitHub。 */
function triggerGitBackupIfEnabled(publicDataDir: string): void {
  if (process.env.WOOLRADAR_GIT_BACKUP !== '1') return;
  const repoRoot = path.resolve(publicDataDir, '..', '..');
  execFile(
    'sh',
    [
      '-c',
      'git add public/data/*.json && git diff --cached --quiet || (git commit -m "data(vps): auto-sync multi-source wool snapshot" && git push origin HEAD)',
    ],
    { cwd: repoRoot, timeout: 25000 },
    (err) => {
      if (err) {
        // eslint-disable-next-line no-console
        console.warn('[vps-server] Git 自动热备跳过：', err.message);
      }
    }
  );
}

export function createVpsHttpServer(options: VpsServerOptions = {}) {
  const stateFilePath = options.stateFilePath || path.resolve('data/vps-state.json');
  const publicDataDir = options.publicDataDir || path.resolve('public/data');
  const distDir = path.resolve(options.distDir || 'dist');
  const corsOrigin = (options.corsOrigin ?? process.env.WOOLRADAR_CORS_ORIGIN ?? '*').trim() || '*';
  const adminToken = (options.adminToken ?? process.env.WOOLRADAR_ADMIN_TOKEN ?? '').trim();
  const requireLifecycleToken =
    options.requireLifecycleToken ?? process.env.NODE_ENV === 'production';
  const probeCooldownMs = options.probeCooldownMs ?? 30_000;
  const startedAt = Date.now();

  let state = loadVpsStateFromFile(stateFilePath);
  let probeCache: EndpointProbeResult[] = [];
  let lastProbeAt: string | null = null;
  let lastProbeMs = 0;
  let probeInFlight: Promise<EndpointProbeResult[]> | null = null;
  let lastRefreshAt: string | null = null;
  let isRefreshing = false;
  let offersWriteQueue: Promise<void> = Promise.resolve();

  const enqueueOffersOp = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const next = offersWriteQueue.then(fn, fn);
    offersWriteQueue = next.then(() => undefined, () => undefined);
    return next;
  };

  const replyJson = (res: http.ServerResponse, status: number, payload: unknown) =>
    sendJson(res, status, payload, corsOrigin);

  const toPublicStatePayload = (s: VpsPersistedState) => ({
    claimed: s.claimed,
    favorites: s.favorites,
    pushSettings: s.pushSettings,
    updatedAt: s.updatedAt,
    telegram: {
      enabled: s.telegram.enabled,
      chatId: s.telegram.chatId,
      hasBotToken: Boolean(s.telegram.botToken && s.telegram.botToken.trim()),
      botTokenMasked: maskBotToken(s.telegram.botToken),
      autoPushNew: s.telegram.autoPushNew,
      siteUrl: s.telegram.siteUrl,
    },
  });

  async function executeRefreshAndAutoPush(): Promise<{
    fetchedAt: string;
    totalCount: number;
    addedCount: number;
    telegramPushedCount: number;
    probes: EndpointProbeResult[];
  }> {
    if (isRefreshing) {
      const items = loadCurrentWoolItems(publicDataDir);
      return {
        fetchedAt: lastRefreshAt || new Date().toISOString(),
        totalCount: items.length,
        addedCount: 0,
        telegramPushedCount: 0,
        probes: probeCache,
      };
    }
    isRefreshing = true;
    try {
      const [fetchRes, probes] = await Promise.all([
        enqueueOffersOp(() => runMultiSourceFetch()),
        probeAllTargets(),
      ]);
      probeCache = probes;
      lastProbeAt = new Date().toISOString();
      lastRefreshAt = fetchRes.fetchedAt;

      let telegramPushedCount = 0;
      const items = loadCurrentWoolItems(publicDataDir);

      // 若开启了 Telegram 自动增量推送，且有新发现的羊毛满足过滤规则，自动投递
      if (
        state.telegram.enabled &&
        state.telegram.autoPushNew &&
        state.telegram.botToken &&
        state.telegram.chatId
      ) {
        const pushedSet = new Set(state.pushedItemIds);
        const candidates = filterItemsForTelegramPush(
          items,
          state.pushSettings,
          new Date().toISOString(),
          pushedSet
        );
        // 仅推送本次新增或尚未推送过的前 5 条
        const toPush = candidates.slice(0, 5);
        if (toPush.length > 0) {
          const html = formatTelegramHtmlDigest(toPush, {
            heading: `📡 <b>WoolRadar VPS 自动巡航 · 新增 ${toPush.length} 条羊毛</b>`,
            siteUrl: state.telegram.siteUrl,
            maxItems: 5,
          });
          const sendRes = await sendTelegramHtmlMessage(
            state.telegram.botToken,
            state.telegram.chatId,
            html
          );
          if (sendRes.ok) {
            telegramPushedCount = toPush.length;
            state.pushedItemIds = [
              ...new Set([...state.pushedItemIds, ...toPush.map((i) => i.id)]),
            ].slice(-1000);
            saveVpsStateToFile(stateFilePath, state);
          }
        }
      }

      triggerGitBackupIfEnabled(publicDataDir);

      return {
        fetchedAt: fetchRes.fetchedAt,
        totalCount: fetchRes.totalCount,
        addedCount: fetchRes.addedIds.length,
        telegramPushedCount,
        probes,
      };
    } finally {
      isRefreshing = false;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        replyJson(res, 200, { ok: true });
        return;
      }

      const rawUrl = req.url || '/';
      const parsedUrl = new URL(rawUrl, 'http://localhost');
      // 兼容 `/WoolRadar/api/...` 与 `/api/...`
      const pathname = parsedUrl.pathname.replace(/^\/WoolRadar(?=\/|$)/, '') || '/';

      // 1. GET /api/health
      if (pathname === '/api/health' && req.method === 'GET') {
        const items = loadCurrentWoolItems(publicDataDir);
        replyJson(res, 200, {
          ok: true,
          mode: 'vps-fullstack',
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          lastRefreshAt,
          lastProbeAt,
          itemCount: items.length,
          probeCount: probeCache.length,
          telegramConfigured: Boolean(
            state.telegram.botToken && state.telegram.chatId
          ),
        });
        return;
      }

      // 2. GET /api/state
      if (pathname === '/api/state' && req.method === 'GET') {
        replyJson(res, 200, toPublicStatePayload(state));
        return;
      }

      // 3. POST /api/state
      if (pathname === '/api/state' && req.method === 'POST') {
        if (!isRequestAuthorized(req, adminToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized admin token' });
          return;
        }
        const body = await readJsonBody(req);
        const merged = mergePersonalState(
          {
            claimed: state.claimed,
            favorites: state.favorites,
            pushSettings: state.pushSettings,
          },
          {
            claimed: Array.isArray(body.claimed) ? (body.claimed as string[]) : undefined,
            favorites: Array.isArray(body.favorites)
              ? (body.favorites as string[])
              : undefined,
            pushSettings: body.pushSettings as PushSettingsConfig | undefined,
          }
        );

        // 支持直接覆盖（例如用户在界面上取消某个已领或清空收藏）
        const exactClaimed =
          body.exactOverride === true && Array.isArray(body.claimed)
            ? (body.claimed as string[])
            : merged.claimed;
        const exactFavorites =
          body.exactOverride === true && Array.isArray(body.favorites)
            ? (body.favorites as string[])
            : merged.favorites;

        const incomingTg = (body.telegram ?? {}) as Partial<TelegramBotConfig>;
        const nextBotToken =
          typeof incomingTg.botToken === 'string' &&
          incomingTg.botToken.trim() &&
          !incomingTg.botToken.includes('...')
            ? incomingTg.botToken.trim()
            : state.telegram.botToken;

        state = {
          ...state,
          claimed: exactClaimed,
          favorites: exactFavorites,
          pushSettings: merged.pushSettings || state.pushSettings,
          telegram: {
            ...state.telegram,
            ...(typeof incomingTg.enabled === 'boolean'
              ? { enabled: incomingTg.enabled }
              : {}),
            ...(typeof incomingTg.chatId === 'string'
              ? { chatId: incomingTg.chatId.trim() }
              : {}),
            ...(typeof incomingTg.autoPushNew === 'boolean'
              ? { autoPushNew: incomingTg.autoPushNew }
              : {}),
            ...(typeof incomingTg.siteUrl === 'string'
              ? { siteUrl: incomingTg.siteUrl.trim() }
              : {}),
            botToken: nextBotToken,
          },
          updatedAt: new Date().toISOString(),
        };
        saveVpsStateToFile(stateFilePath, state);
        replyJson(res, 200, toPublicStatePayload(state));
        return;
      }

      // 4. GET / POST /api/probe
      if (pathname === '/api/probe' && (req.method === 'GET' || req.method === 'POST')) {
        const force = req.method === 'POST' || parsedUrl.searchParams.get('force') === '1';
        if (force && !isRequestAuthorized(req, adminToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized admin token' });
          return;
        }
        const nowMs = Date.now();
        const withinCooldown = probeCache.length > 0 && nowMs - lastProbeMs < probeCooldownMs;
        if ((force && !withinCooldown) || probeCache.length === 0) {
          if (!probeInFlight) {
            probeInFlight = probeAllTargets().finally(() => {
              probeInFlight = null;
            });
          }
          probeCache = await probeInFlight;
          lastProbeMs = Date.now();
          lastProbeAt = new Date(lastProbeMs).toISOString();
        }
        replyJson(res, 200, {
          ok: true,
          checkedAt: lastProbeAt,
          cached: force && withinCooldown,
          results: probeCache,
        });
        return;
      }

      // 5. POST /api/refresh
      if (pathname === '/api/refresh' && req.method === 'POST') {
        if (!isRequestAuthorized(req, adminToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized admin token' });
          return;
        }
        const result = await executeRefreshAndAutoPush();
        replyJson(res, 200, {
          ok: true,
          ...result,
        });
        return;
      }

      // 6. POST /api/telegram/test
      if (pathname === '/api/telegram/test' && req.method === 'POST') {
        if (!isRequestAuthorized(req, adminToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized admin token' });
          return;
        }
        const body = await readJsonBody(req);
        const rawToken =
          typeof body.botToken === 'string' &&
          body.botToken.trim() &&
          !body.botToken.includes('...')
            ? body.botToken.trim()
            : state.telegram.botToken;
        const chatId =
          typeof body.chatId === 'string' && body.chatId.trim()
            ? body.chatId.trim()
            : state.telegram.chatId;
        const siteUrl =
          typeof body.siteUrl === 'string' && body.siteUrl.trim()
            ? body.siteUrl.trim()
            : state.telegram.siteUrl;

        if (!rawToken || !chatId) {
          replyJson(res, 400, {
            ok: false,
            error: '请先填写有效的 Telegram Bot Token 和 Chat ID',
          });
          return;
        }

        // 保存最新凭据
        state.telegram = {
          ...state.telegram,
          enabled: true,
          botToken: rawToken,
          chatId,
          ...(siteUrl ? { siteUrl } : {}),
        };
        saveVpsStateToFile(stateFilePath, state);

        const allItems = loadCurrentWoolItems(publicDataDir);
        const matched = filterItemsForTelegramPush(
          allItems,
          state.pushSettings,
          new Date().toISOString(),
          new Set()
        );
        const sampleItems = (matched.length > 0 ? matched : allItems).slice(0, 4);
        const html = formatTelegramHtmlDigest(sampleItems, {
          heading: '📡 <b>WoolRadar VPS 连通性测试 · 实时情报简报</b>',
          siteUrl,
          maxItems: 4,
        });

        const sendRes = await sendTelegramHtmlMessage(rawToken, chatId, html);
        replyJson(res, sendRes.ok ? 200 : 502, {
          ...sendRes,
          pushedCount: sampleItems.length,
          telegram: toPublicStatePayload(state).telegram,
        });
        return;
      }

      // 6b. GET /api/offers — 返回按生命周期健康度排序的 Offer Registry（支持 ?active_only=1 & ?verified_only=1）
      if (pathname === '/api/offers' && req.method === 'GET') {
        const offersFile = path.join(publicDataDir, 'offers.json');
        if (!fs.existsSync(offersFile)) {
          replyJson(res, 404, { ok: false, error: 'offers.json not found' });
          return;
        }
        try {
          const doc = JSON.parse(fs.readFileSync(offersFile, 'utf8')) as OfferRegistryDocument;
          let offers = sortOffersByLifecycle(doc.offers ?? []);
          if (parsedUrl.searchParams.get('active_only') === '1') {
            offers = offers.filter((o) => o.lifecycle_state === 'active');
          }
          if (parsedUrl.searchParams.get('verified_only') === '1') {
            offers = offers.filter((o) => o.verification?.status === 'verified');
          }
          replyJson(res, 200, {
            ...doc,
            count: offers.length,
            offers,
          });
        } catch (err) {
          replyJson(res, 500, { ok: false, error: String(err) });
        }
        return;
      }

      // 6b-2. POST /api/offers/probe — 触发上游目录核验 + 带 Key 实测探测并重建 offers.json
      if (pathname === '/api/offers/probe' && req.method === 'POST') {
        if (!isRequestAuthorized(req, adminToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized admin token' });
          return;
        }
        const probeRes = await enqueueOffersOp(() =>
          runOfferProbesAndRebuild({
            probesOutputPath: path.join(publicDataDir, 'offer-probes.json'),
          })
        );
        replyJson(res, 200, {
          ok: true,
          probedAt: probeRes.probeDoc.probed_at,
          probedCount: probeRes.probeDoc.count,
          verifiedCount: probeRes.verifiedCount,
          failedCount: probeRes.probeDoc.failed_count,
          activeCount: probeRes.activeCount,
          offersCount: probeRes.offersCount,
        });
        return;
      }

      // 6c. POST /api/lifecycle-events — 接收 Switchyard 匿名探测死亡回写，更新 offers.json 并降权排序
      if (pathname === '/api/lifecycle-events' && req.method === 'POST') {
        const expectedToken = (options.lifecycleToken ?? process.env.WOOLRADAR_LIFECYCLE_TOKEN ?? '').trim();
        if (!expectedToken && requireLifecycleToken) {
          replyJson(res, 503, { ok: false, error: 'lifecycle event token is not configured' });
          return;
        }
        if (expectedToken && !isRequestAuthorized(req, expectedToken)) {
          replyJson(res, 401, { ok: false, error: 'unauthorized lifecycle event token' });
          return;
        }
        const rawBody = await readJsonBody(req);
        const validated = validateLifecycleEvent(rawBody);
        if (!validated.valid) {
          replyJson(res, 400, { ok: false, error: validated.error });
          return;
        }
        const offersFile = path.join(publicDataDir, 'offers.json');
        if (!fs.existsSync(offersFile)) {
          replyJson(res, 404, { ok: false, error: 'offers.json not found' });
          return;
        }
        const applied = await enqueueOffersOp(() => {
          const currentDoc = JSON.parse(fs.readFileSync(offersFile, 'utf8')) as OfferRegistryDocument;
          const resApply = applyLifecycleEvent(currentDoc, validated.event);
          if (resApply.updated) {
            writeFileAtomic(offersFile, `${JSON.stringify(resApply.doc, null, 2)}\n`);
          }
          return resApply;
        });
        // Append audit record to data/lifecycle-events.jsonl
        const logDir = path.dirname(stateFilePath);
        if (!fs.existsSync(logDir)) {
          fs.mkdirSync(logDir, { recursive: true });
        }
        const logLine = JSON.stringify({
          ...validated.event,
          updated: applied.updated,
          matchedOfferIds: applied.matchedOfferIds,
        });
        fs.appendFileSync(path.join(logDir, 'lifecycle-events.jsonl'), `${logLine}\n`, 'utf8');
        replyJson(res, 200, {
          ok: true,
          updated: applied.updated,
          matchedOfferIds: applied.matchedOfferIds,
          event: validated.event,
        });
        return;
      }

      // 7. 静态资源服务：优先实时读取 public/data/*.json，确保无需重新 build 即可获取最新数据
      if (pathname.startsWith('/data/')) {
        const fileName = path.basename(pathname);
        const dataFile = path.join(publicDataDir, fileName);
        if (fs.existsSync(dataFile) && fs.statSync(dataFile).isFile()) {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          fs.createReadStream(dataFile).pipe(res);
          return;
        }
      }

      // 其余静态文件从 dist/ 读取（防目录穿越）
      const relPath = (pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
      let targetFile = path.resolve(distDir, relPath);
      if (
        !targetFile.startsWith(distDir + path.sep) ||
        !fs.existsSync(targetFile) ||
        !fs.statSync(targetFile).isFile()
      ) {
        targetFile = path.join(distDir, 'index.html');
      }

      if (fs.existsSync(targetFile) && fs.statSync(targetFile).isFile()) {
        const ext = path.extname(targetFile).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
        });
        fs.createReadStream(targetFile).pipe(res);
        return;
      }

      replyJson(res, 404, { ok: false, error: 'Not Found' });
    } catch (err) {
      replyJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return {
    server,
    executeRefreshAndAutoPush,
    getState: () => state,
  };
}

if (
  typeof process !== 'undefined' &&
  process.argv[1] &&
  process.argv[1].endsWith('vps-server.ts')
) {
  const port = Number(process.env.PORT || 26777);
  const host = process.env.HOST || '0.0.0.0';
  const refreshIntervalMin = Number(process.env.REFRESH_INTERVAL_MIN || 15);

  const { server, executeRefreshAndAutoPush } = createVpsHttpServer({
    port,
    host,
  });

  server.listen(port, host, () => {
    // eslint-disable-next-line no-console
    console.log(
      `[WoolRadar VPS] 全栈服务端已启动：http://${host}:${port}${process.env.WOOLRADAR_SITE_URL ? ` （外网访问：${process.env.WOOLRADAR_SITE_URL}）` : ''}`
    );
    // 启动后立即执行一次后台多源抓取与端点存活探测
    executeRefreshAndAutoPush()
      .then((r) => {
        // eslint-disable-next-line no-console
        console.log(
          `[WoolRadar VPS] 首次多源巡航完成：共 ${r.totalCount} 条情报（新增 ${r.addedCount} 条），探测 ${r.probes.length} 个端点`
        );
      })
      .catch((e) => {
        // eslint-disable-next-line no-console
        console.warn('[WoolRadar VPS] 首次巡航警告：', e);
      });

    // 定时后台巡航
    if (refreshIntervalMin > 0) {
      setInterval(() => {
        executeRefreshAndAutoPush().catch((e) => {
          // eslint-disable-next-line no-console
          console.warn('[WoolRadar VPS] 定时巡航失败：', e);
        });
      }, refreshIntervalMin * 60 * 1000);
    }
  });
}
