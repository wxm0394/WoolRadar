import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  parseEpicFreeGames,
  parseRedditFreebies,
  parseQuotasDirectory,
} from '../../scripts/fetch-source';
import {
  expandBilingualQueryTerms,
  filterAndSortWoolItems,
} from './woolData';
import {
  mapWoolItemToFleetResource,
  buildFleetCurlCommand,
  DEFAULT_FLEET_SERVER_URL,
} from './fleetBridge';
import {
  classifyHttpProbeStatus,
  matchProbeForWoolItem,
  type EndpointProbeResult,
} from './liveProbe';
import {
  filterItemsForTelegramPush,
  formatTelegramHtmlDigest,
  maskBotToken,
} from './telegramPush';
import { mergePersonalState } from './personalStorage';
import { classifySignals, extractPrice, guessObtain } from './enrich';
import { clusterWoolItems, extractAliasPairs } from './dedup';
import { DEFAULT_PUSH_SETTINGS, type WoolItem } from './woolData';
import { createVpsHttpServer } from '../../scripts/vps-server';

function makeTestItem(overrides: Partial<WoolItem> = {}): WoolItem {
  return {
    id: 'test-vps-1',
    title: '额度变化 · Mistral AI：免费开放 Codestral 25.01 API 调用',
    reward: '免费调用 Codestral 25.01',
    estimatedValue: '$10',
    estimatedValueRmb: 72,
    condition: '注册账号即可',
    category: 'AI 与大模型',
    claimMethod: '直接领取',
    obtainMode: 'free',
    verificationStatus: '官方已核验',
    verificationNote: '官方确认',
    expiresAt: null,
    deadline: null,
    publishedAt: '2026-12-04T00:00:00.000Z',
    sourceId: 'src-fli-mistral',
    sourceName: 'Mistral AI',
    sourceUrl: 'https://console.mistral.ai/',
    steps: ['访问官网'],
    tags: ['Mistral'],
    hasOfficialLink: true,
    ...overrides,
  };
}

test('parseEpicFreeGames 提取当前 100% 折扣周免游戏并跳过原价 0 的常驻免费网游', () => {
  const sampleJson = JSON.stringify({
    data: {
      Catalog: {
        searchStore: {
          elements: [
            {
              id: 'epic-game-1',
              title: 'Ghostrunner 2',
              productSlug: 'ghostrunner-2/home',
              price: {
                totalPrice: {
                  discountPrice: 0,
                  originalPrice: 16900,
                  fmtPrice: { originalPrice: '¥169.00' },
                },
              },
              promotions: {
                promotionalOffers: [
                  {
                    promotionalOffers: [
                      {
                        startDate: '2026-12-03T15:00:00.000Z',
                        endDate: '2026-12-10T15:00:00.000Z',
                        discountSetting: { discountPercentage: 0 },
                      },
                    ],
                  },
                ],
              },
            },
            {
              id: 'epic-f2p-game',
              title: 'Fortnite',
              price: {
                totalPrice: {
                  discountPrice: 0,
                  originalPrice: 0,
                  fmtPrice: { originalPrice: '0' },
                },
              },
              promotions: {
                promotionalOffers: [
                  {
                    promotionalOffers: [
                      {
                        discountSetting: { discountPercentage: 0 },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      },
    },
  });

  const items = parseEpicFreeGames(sampleJson, Date.parse('2026-12-04T00:00:00Z'));
  assert.equal(items.length, 1);
  assert.ok(items[0].title.includes('Ghostrunner 2'));
  assert.equal(items[0].verificationStatus, '官方已核验');
  assert.equal(items[0].sourceUrl, 'https://store.epicgames.com/zh-CN/p/ghostrunner-2');
  assert.equal(items[0].expiresAt, '2026-12-10T15:00:00.000Z');
});

test('parseRedditFreebies 提取有效社区羊毛、识别优惠码并过滤 Expired 与二手噪音', () => {
  const sampleReddit = JSON.stringify({
    data: {
      children: [
        {
          data: {
            id: 'rd1',
            title: '[Steam] (Game) Metro 2033 Redux Free 100% Off with code: METRO2026',
            url: 'https://store.steampowered.com/app/286690/',
            permalink: '/r/FreeGameFindings/comments/rd1/metro/',
            selftext: 'Claim before Sunday using code: METRO2026',
            created_utc: 1764800000,
            link_flair_text: 'Active',
          },
        },
        {
          data: {
            id: 'rd2',
            title: '[Steam] (Game) Old Expired Game',
            link_flair_text: 'Expired',
          },
        },
        {
          data: {
            id: 'rd3',
            title: '出闲置 API 账号 50 元转让',
            selftext: '私聊咸鱼交易',
          },
        },
      ],
    },
  });

  const items = parseRedditFreebies(sampleReddit, 'FreeGameFindings');
  assert.equal(items.length, 1);
  assert.equal(items[0].promoCode, 'METRO2026');
  assert.equal(items[0].verificationStatus, '社区线索');
  assert.equal(items[0].hasOfficialLink, true);
});

test('classifyHttpProbeStatus 与 matchProbeForWoolItem 准确分类端点状态并关联卡片', () => {
  assert.equal(classifyHttpProbeStatus(200), 'online');
  assert.equal(classifyHttpProbeStatus(401), 'online');
  assert.equal(classifyHttpProbeStatus(429), 'rate_limited');
  assert.equal(classifyHttpProbeStatus(503), 'offline');
  assert.equal(classifyHttpProbeStatus(null), 'offline');

  const probes: EndpointProbeResult[] = [
    {
      id: 'probe-mistral',
      vendorName: 'Mistral AI',
      url: 'https://api.mistral.ai/v1/models',
      status: 'online',
      httpStatus: 401,
      latencyMs: 19,
      checkedAt: '2026-12-04T00:00:00.000Z',
    },
  ];
  const item = makeTestItem();
  const matched = matchProbeForWoolItem(item, probes);
  assert.ok(matched);
  assert.equal(matched?.latencyMs, 19);
  assert.equal(matched?.status, 'online');
});

test('mergePersonalState 跨设备合并已领与收藏并集', () => {
  const merged = mergePersonalState(
    { claimed: ['a', 'b'], favorites: ['f1'] },
    { claimed: ['b', 'c'], favorites: ['f2', 'f1'] }
  );
  assert.deepEqual(merged.claimed, ['b', 'c', 'a']);
  assert.deepEqual(merged.favorites, ['f2', 'f1']);
});

test('filterItemsForTelegramPush 与 formatTelegramHtmlDigest 生成带门槛和兑换码的 HTML 简报', () => {
  const item = makeTestItem({ promoCode: 'MISTRAL-FREE' });
  const filtered = filterItemsForTelegramPush(
    [item],
    DEFAULT_PUSH_SETTINGS,
    '2026-12-04T02:00:00.000Z',
    new Set()
  );
  assert.equal(filtered.length, 1);

  const html = formatTelegramHtmlDigest(filtered, {
    siteUrl: 'http://fr2.switched.cloud:26777',
  });
  assert.ok(html.includes('<b>[直接白嫖]</b>'));
  assert.ok(html.includes('<code>MISTRAL-FREE</code>'));
  assert.ok(html.includes('http://fr2.switched.cloud:26777'));
  assert.equal(maskBotToken('123456789:ABCdefGHIjklMNOpqrSTU'), '123456...rSTU');
});

test('createVpsHttpServer 提供 /api/health 与 GET/POST /api/state 跨设备同步接口', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'woolradar-vps-test-'));
  const stateFilePath = path.join(tmpDir, 'vps-state.json');

  const { server } = createVpsHttpServer({
    stateFilePath,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; mode: string };
    assert.equal(health.ok, true);
    assert.equal(health.mode, 'vps-fullstack');

    const postRes = await fetch(`${baseUrl}/api/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        claimed: ['item-101'],
        favorites: ['fav-202'],
        telegram: {
          enabled: true,
          botToken: '123456789:ABCDEF1234567890TOKEN',
          chatId: '-100998877',
          autoPushNew: true,
        },
      }),
    });
    assert.equal(postRes.status, 200);
    const savedState = (await postRes.json()) as {
      claimed: string[];
      favorites: string[];
      telegram: { hasBotToken: boolean; botTokenMasked: string; chatId: string };
    };
    assert.deepEqual(savedState.claimed, ['item-101']);
    assert.deepEqual(savedState.favorites, ['fav-202']);
    assert.equal(savedState.telegram.hasBotToken, true);
    assert.equal(savedState.telegram.botTokenMasked, '123456...OKEN');
    assert.equal(savedState.telegram.chatId, '-100998877');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('freebie-radar v1.3.0 同步升级：REVOKED_FREE 拦截、否定条件消歧、盗版/已领完过滤与双语正文别名桥接', () => {
  // 1. REVOKED_FREE: 撤销免费不再判为 free
  assert.equal(guessObtain('额度变化 · X：官方宣布取消免费额度，改为全量付费'), 'paid');
  assert.equal(guessObtain('X API free tier has been discontinued'), 'paid');

  // 2. 无需注册/免绑卡不应被误判为 conditional
  assert.equal(guessObtain('开源模型在线体验：无需注册、不用绑定手机号直接领'), 'free');

  // 3. 英文原价语境 (normally $49 / valued at $20) 不应误判为实付价格
  const p = extractPrice('Free API Credits (normally $49, valued at $49)');
  assert.equal(p.isFree, true);
  assert.equal(p.priceRmb, 0);

  // 4. 绿色版/破解包与（已无，后续…）已领完后缀拦截为 discussion 噪音
  assert.equal(classifySignals('某某软件 v5.2 直装解锁专业版 绿色版下载').contentType, 'discussion');
  assert.equal(classifySignals('免费领 100 元代金券（已无，后续补货未知）').contentType, 'discussion');

  // 5. extractAliasPairs 从描述学习「英文名，中文名」并在 clusterWoolItems 中跨源合并
  const pairs = extractAliasPairs('原价47的Bread & Fred，中文名面包和年糕，今日限免');
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].cjk, '面包和年糕');

  const itemEn = makeTestItem({
    id: 'alias-1',
    title: 'Steam 喜加一：原价47的Bread & Fred限时免费',
    condition: 'Bread & Fred，中文名面包和年糕',
    category: '数字会员与影音',
    sourceName: 'Reddit',
  });
  const itemCn = makeTestItem({
    id: 'alias-2',
    title: '【喜加一】《面包和年糕》免费领取永久入库',
    condition: '直接入库',
    category: '数字会员与影音',
    sourceName: 'Linux.do',
  });
  const clustered = clusterWoolItems([itemEn, itemCn]);
  assert.equal(clustered.length, 1);
  assert.equal(clustered[0].dupCount, 2);
});

test('P0/P1/P2 升级：88 家常驻目录解析、中英双语互通检索与 PVE Fleet 台账一键入库桥接', () => {
  // 1. parseQuotasDirectory 解析结构化常驻免费额度目录
  const dirList = parseQuotasDirectory(
    JSON.stringify({
      vendors: [
        {
          id: 'siliconflow',
          name: 'SiliconFlow (硅基流动)',
          homepage: 'https://siliconflow.cn/',
          free_quota: '新用户注册赠 2000 万 Tokens',
          validity: '长期有效',
          preconditions: '手机号实名注册',
          links: [['官方定价', 'https://siliconflow.cn/pricing']],
        },
      ],
    })
  );
  assert.equal(dirList.length, 1);
  assert.equal(dirList[0].id, 'siliconflow');
  assert.equal(dirList[0].freeQuota, '新用户注册赠 2000 万 Tokens');
  assert.equal(dirList[0].primaryUrl, 'https://siliconflow.cn/pricing');

  // 2. expandBilingualQueryTerms + filterAndSortWoolItems 中英双语互通检索
  const sfItem = makeTestItem({
    id: 'sf-1',
    title: '额度变化 · SiliconFlow：免费开放 Qwen2.5-7B 调用',
    sourceName: 'SiliconFlow',
    condition: '注册即享',
  });
  const gameItem = makeTestItem({
    id: 'game-1',
    title: 'Steam 喜加一：Bread & Fred 限时免费',
    condition: '原价47的Bread & Fred，中文名面包和年糕',
  });

  const termsSf = expandBilingualQueryTerms('硅基流动', [sfItem, gameItem]);
  assert.ok(termsSf.includes('siliconflow'));

  const matchedSf = filterAndSortWoolItems(
    [sfItem, gameItem],
    { searchQuery: '硅基流动' },
    '2026-12-05T00:00:00.000Z'
  );
  assert.equal(matchedSf.length, 1);
  assert.equal(matchedSf[0].id, 'sf-1');

  const matchedGame = filterAndSortWoolItems(
    [sfItem, gameItem],
    { searchQuery: '面包和年糕' },
    '2026-12-05T00:00:00.000Z'
  );
  assert.equal(matchedGame.length, 1);
  assert.equal(matchedGame[0].id, 'game-1');

  // 3. mapWoolItemToFleetResource & buildFleetCurlCommand 生成 PVE 192.168.71.210:8080 入库载荷
  const payload = mapWoolItemToFleetResource(sfItem);
  assert.equal(payload.category, 'Tokens·API');
  assert.equal(payload.status, '待领');
  assert.ok(payload.name.includes('SiliconFlow'));

  assert.equal(DEFAULT_FLEET_SERVER_URL, '');
  const curlCmd = buildFleetCurlCommand(payload, {
    serverUrl: 'http://fleet.example.local:8080',
    adminKey: 'pve-secret-123',
  });
  assert.ok(curlCmd.includes('http://fleet.example.local:8080/api/v1/resources'));
  assert.ok(curlCmd.includes('X-Admin-Key: pve-secret-123'));
});

test('createVpsHttpServer 启用 adminToken 与 requireLifecycleToken 后拒绝未授权写请求', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'woolradar-auth-test-'));
  const stateFilePath = path.join(tmpDir, 'vps-state.json');

  const { server } = createVpsHttpServer({
    stateFilePath,
    adminToken: 'top-secret-admin',
    requireLifecycleToken: true,
    corsOrigin: 'https://woolradar.example.com',
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauthState = await fetch(`${baseUrl}/api/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claimed: ['x'] }),
    });
    assert.equal(unauthState.status, 401);
    assert.equal(unauthState.headers.get('access-control-allow-origin'), 'https://woolradar.example.com');

    const authState = await fetch(`${baseUrl}/api/state`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer top-secret-admin',
      },
      body: JSON.stringify({ claimed: ['x'] }),
    });
    assert.equal(authState.status, 200);

    const missingLifecycleToken = await fetch(`${baseUrl}/api/lifecycle-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingLifecycleToken.status, 503);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
