import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySignals,
  extractCodes,
  extractPrice,
  guessObtain,
  obtainToClaimMethod,
} from './enrich';
import {
  clusterWoolItems,
  extractMergeKeys,
  resetCircuitsForTests,
  resilientSource,
  SourceHttpError,
} from './dedup';
import {
  loadPersonalState,
  PERSONAL_STORAGE_KEY,
  LEGACY_BOOKMARKS_KEY,
  savePersonalState,
  toggleClaimedId,
} from './personalStorage';
import { computeHotWordTrends, tokenizeTitle } from './hotTrends';
import {
  parseOpenRouterFreeModels,
  parseQuotasJson,
} from '../../scripts/fetch-source';
import { buildJinaReaderUrl } from '../../scripts/verify-sources';
import type { WoolItem } from './woolData';

function makeDummyItem(overrides: Partial<WoolItem> = {}): WoolItem {
  return {
    id: 'test-1',
    title: '额度变化 · Google Gemini：免费层新增可用的 Gemini 3.1 Flash',
    reward: '免费层新增可用的 Gemini 3.1 Flash',
    estimatedValue: null,
    estimatedValueRmb: null,
    condition: null,
    category: 'AI 与大模型',
    claimMethod: '直接领取',
    verificationStatus: '未核验',
    verificationNote: '',
    expiresAt: null,
    deadline: null,
    publishedAt: '2026-12-03T10:00:00.000Z',
    sourceId: 'src-1',
    sourceName: 'Google Gemini',
    sourceUrl: 'https://ai.google.dev/pricing',
    steps: [],
    tags: [],
    hasOfficialLink: true,
    ...overrides,
  };
}

test('guessObtain 与 obtainToClaimMethod：按优先级区分抽奖、推广钩子、试用、有条件与直接白嫖', () => {
  assert.equal(guessObtain('【双十一抽奖】拿出 600 美刀额度抽 22 位佬友'), 'lottery');
  assert.equal(
    obtainToClaimMethod('lottery', '【双十一抽奖】拿出 600 美刀额度抽 22 位佬友'),
    '受邀抽签'
  );

  assert.equal(guessObtain('注册送 $5 体验金，首次充值后才可用'), 'promo');
  assert.equal(guessObtain('Gemini Enterprise Plus 版 30 天免费试用'), 'trial');
  assert.equal(guessObtain('新用户完成实名认证后获赠 15 元代金券'), 'conditional');
  assert.equal(guessObtain('Epic 本周喜加一免费领永久入库'), 'free');
  assert.equal(
    obtainToClaimMethod('conditional', '通过 GitHub Education 学生教育邮箱认证领取'),
    '教育/开源资质'
  );
});

test('extractCodes：提取显式口令、分段激活码与长串凭据并过滤停用词', () => {
  const codes = extractCodes(
    'Claude 开发者赠金活动，兑换码：CLAUDE-BUILD-2026，备用口令:SHIPIT2026PRO',
    '访问 https://example.com 即可激活 FREE 或 WELCOME'
  );
  assert.deepEqual(codes, ['CLAUDE-BUILD-2026', 'SHIPIT2026PRO']);
});

test('extractPrice：过滤免运费/首充假免费，并提取赠金美元与人民币估值', () => {
  const fakeShipping = extractPrice('海外 VPS 硬件配件满 $49 免运费包邮');
  assert.equal(fakeShipping.isFree, false);

  const usdBonus = extractPrice('额度变化 · Anthropic：新用户实名赠送 $25 免费额度');
  assert.equal(usdBonus.isFree, true);
  assert.equal(usdBonus.rewardDisplay, '$25');
  assert.equal(usdBonus.rewardValueRmb, 180);

  const rmbVoucher = extractPrice('额度变化 · 月之暗面 Kimi：实名认证赠送 15 元代金券');
  assert.equal(rmbVoucher.rewardDisplay, '¥15');
  assert.equal(rmbVoucher.rewardValueRmb, 15);
});

test('classifySignals：拦截二手交易/拼车求购噪音，并自动映射六大分类', () => {
  const trade = classifySignals('【出】200 元出 Claude Pro 账号拼车合租');
  assert.equal(trade.contentType, 'discussion');
  assert.ok(trade.score < 0);

  const cloud = classifySignals('Oracle Cloud 永久免费 ARM 云服务器 VPS 实例开放申请');
  assert.equal(cloud.woolCategory, '云服务与算力');
  assert.equal(cloud.contentType, 'deal');

  const saas = classifySignals('JetBrains 全家桶 IDE 学生教育邮箱免费订阅授权');
  assert.equal(saas.woolCategory, '开发工具与 SaaS');

  const payment = classifySignals('云闪付数字人民币数币红包满 20 立减 10 元');
  assert.equal(payment.woolCategory, '支付与银行卡券');
});

test('extractMergeKeys 与 clusterWoolItems：中英双语《》桥接并查集跨源去重', () => {
  const itemA = makeDummyItem({
    id: 'src-a',
    title: 'Epic 喜加一免费领《斗阵骑士》',
    category: '数字会员与影音',
    sourceName: '小众软件',
    hasOfficialLink: false,
  });
  const itemBridge = makeDummyItem({
    id: 'src-b',
    title: '限时免费：《斗阵骑士 Knightica》本周限免',
    category: '数字会员与影音',
    sourceName: '福利吧',
    hasOfficialLink: true,
  });
  const itemC = makeDummyItem({
    id: 'src-c',
    title: '[Epic] Knightica Free Giveaway',
    category: '数字会员与影音',
    sourceName: 'Epic',
    hasOfficialLink: false,
  });

  assert.ok(extractMergeKeys(itemBridge.title).includes('knightica'));
  const clustered = clusterWoolItems([itemA, itemBridge, itemC]);
  assert.equal(clustered.length, 1, '三条跨源中英文同款福利应通过双语桥接合并为 1 条');
  assert.equal(clustered[0].id, 'src-b', '应优先保留带官方直达链接的条目为主卡片');
  assert.equal(clustered[0].dupCount, 3);
  assert.deepEqual(clustered[0].duplicateSources?.sort(), ['Epic', '小众软件', '福利吧'].sort());
});

test('resilientSource：429/503 重试与连续 3 次失败触发 10 分钟熔断', async () => {
  resetCircuitsForTests();
  let nowMs = 1_000_000;
  let calls = 0;

  await assert.rejects(
    () =>
      resilientSource(
        'src-test',
        async () => {
          calls += 1;
          throw new SourceHttpError('Too Many Requests', 429, 600);
        },
        undefined,
        { now: () => nowMs, wait: async () => {} }
      ),
    /Too Many Requests/
  );
  assert.equal(calls, 3, '首次调用应在 2 次重试后共尝试 3 次');

  // 推进时间跨过单次 retryAfterMs，再失败 2 轮触发 3 次累计失败熔断
  nowMs += 2_000;
  for (let i = 0; i < 2; i++) {
    nowMs += 2_000;
    await assert.rejects(() =>
      resilientSource(
        'src-test',
        async () => {
          throw new Error('upstream down');
        },
        undefined,
        { now: () => nowMs, wait: async () => {} }
      )
    );
  }

  // 第 4 次调用应直接被熔断器拦截
  await assert.rejects(
    () =>
      resilientSource('src-test', async () => 'ok', undefined, {
        now: () => nowMs + 60_000,
        wait: async () => {},
      }),
    /circuit_open/
  );
  resetCircuitsForTests();
});

test('parseQuotasJson 与 parseOpenRouterFreeModels：解析结构化厂商链接与近期零费率模型', () => {
  const sampleQuotas = JSON.stringify({
    count: 1,
    vendors: [
      {
        id: 'aliyun_qwen',
        name: '通义千问 (阿里云)',
        homepage: 'https://tongyi.aliyun.com/',
        links: [
          ['免费额度说明', 'https://help.aliyun.com/zh/model-studio/free-quota'],
          ['控制台', 'https://bailian.console.aliyun.com/'],
        ],
      },
    ],
  });
  const map = parseQuotasJson(sampleQuotas);
  assert.equal(map.size, 1);
  assert.equal(map.get('通义千问')?.officialLinks[0].url, 'https://help.aliyun.com/zh/model-studio/free-quota');

  const nowMs = Date.parse('2026-12-03T12:00:00Z');
  const recentCreated = Math.floor((nowMs - 2 * 86_400 * 1000) / 1000);
  const oldCreated = Math.floor((nowMs - 40 * 86_400 * 1000) / 1000);
  const sampleOpenRouter = JSON.stringify({
    data: [
      {
        id: 'deepseek/deepseek-r1:free',
        name: 'DeepSeek R1 (free)',
        created: recentCreated,
        context_length: 131072,
        pricing: { prompt: '0', completion: '0' },
      },
      {
        id: 'old/free-model:free',
        name: 'Old Free Model',
        created: oldCreated,
        context_length: 32768,
        pricing: { prompt: '0', completion: '0' },
      },
      {
        id: 'paid/model',
        name: 'Paid Model',
        created: recentCreated,
        context_length: 131072,
        pricing: { prompt: '0.002', completion: '0.008' },
      },
    ],
  });
  const items = parseOpenRouterFreeModels(sampleOpenRouter, nowMs, 14);
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceName, 'OpenRouter');
  assert.equal(items[0].obtainMode, 'free');
  assert.ok(items[0].title.includes('DeepSeek R1 (free)'));
});

test('personalStorage、hotTrends 与 buildJinaReaderUrl：本地已领迁移、热词 Delta 与 Jina 地址生成', () => {
  const mem = new Map<string, string>();
  const store = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  store.setItem(LEGACY_BOOKMARKS_KEY, JSON.stringify(['item-1', 'item-2']));
  const loaded = loadPersonalState(store);
  assert.deepEqual(loaded.favorites, ['item-1', 'item-2']);
  assert.deepEqual(loaded.claimed, []);

  const afterToggle = toggleClaimedId(loaded.claimed, 'item-1');
  savePersonalState(store, { claimed: afterToggle, favorites: loaded.favorites });
  assert.deepEqual(loadPersonalState(store).claimed, ['item-1']);
  assert.ok(store.getItem(PERSONAL_STORAGE_KEY));

  const tokens = tokenizeTitle('额度变化 · DeepSeek：新增 DeepSeek-V4 免费体验额度');
  assert.ok(tokens.includes('deepseek'));

  const trends = computeHotWordTrends(
    [
      makeDummyItem({
        title: '额度变化 · DeepSeek：新增免费体验额度',
        sourceName: 'DeepSeek',
        publishedAt: '2026-12-03T08:00:00.000Z',
      }),
      makeDummyItem({
        id: 'test-2',
        title: '额度变化 · DeepSeek：API 空闲半价活动',
        sourceName: 'DeepSeek',
        publishedAt: '2026-12-03T09:00:00.000Z',
      }),
    ],
    '2026-12-03T12:00:00.000Z'
  );
  assert.ok(trends.length > 0);
  assert.equal(trends[0].word, 'deepseek');
  assert.equal(trends[0].count, 2);
  assert.equal(trends[0].delta, 2);

  assert.equal(
    buildJinaReaderUrl('https://linux.do/c/welfare/36.rss'),
    'https://r.jina.ai/https://linux.do/c/welfare/36.rss'
  );
});
