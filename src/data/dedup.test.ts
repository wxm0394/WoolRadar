import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterWoolItems, extractMergeKeys } from './dedup';
import type { WoolItem } from './woolData';

function makeItem(partial: Partial<WoolItem> & { title: string }): WoolItem {
  return {
    id: partial.title,
    reward: null,
    estimatedValue: null,
    estimatedValueRmb: null,
    condition: null,
    category: 'AI 与大模型',
    claimMethod: null,
    verificationStatus: '官方已核验',
    verificationNote: '',
    expiresAt: null,
    deadline: null,
    publishedAt: '2026-12-16T00:00:00Z',
    sourceId: 'test',
    sourceName: 'test',
    sourceUrl: 'https://example.com',
    steps: [],
    riskNotes: '',
    tags: [],
    ...partial,
  } as WoolItem;
}

// 2026-12-16 线上实测：12 条 OpenRouter 免费模型标题剥掉英文后 CJK 键同为
// 「模型」/「模型11」/「模型35」，被误合并成 6 簇。修后应各自成簇。
const OPENROUTER_TITLES = [
  '额度变化 · OpenRouter：新增免费模型 Google: Lyria 4（1024K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 ScaleDown: Toolcall Fast (free)（98K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 Meta: Muse Ember 1.1 (free)（1024K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 Recursive: Flint Latest (free)（256K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 Recursive: Flint 1.1 (free)（256K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 ScaleDown: Toolcall (free)（977K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 LiquidAI: LFM3-1.7B (free)（256K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 NVIDIA: Nemotron 3.5 Super VL (free)（977K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 Z.ai: GLM Latest (free)（1024K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 Z.ai: GLM 5.3 (free)（1024K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 NVIDIA: Nemotron 3.5 Lightning (free)（977K 上下文）',
  '额度变化 · OpenRouter：新增免费模型 NVIDIA: Nemotron 3 Ultra (free)（1024K 上下文）',
];

test('clusterWoolItems: 12 条 OpenRouter 模板标题不误合并，各自成簇', () => {
  const items = OPENROUTER_TITLES.map((title) => makeItem({ title }));
  const clustered = clusterWoolItems(items);
  assert.equal(clustered.length, 12);
  assert.ok(clustered.every((i) => !i.dupCount || i.dupCount === 1));
});

test('extractMergeKeys: 模板标题不再产出通用 CJK 键', () => {
  for (const title of OPENROUTER_TITLES) {
    const keys = extractMergeKeys(title);
    assert.ok(
      !keys.some((k) => /^模型\d*$/.test(k)),
      `${title} -> ${keys.join(',')}`
    );
  }
});

test('clusterWoolItems: 《》中英桥接仍能合并跨源重复', () => {
  const items = [
    makeItem({ title: '《斗阵骑士 Knightica》限免', category: '数字会员与影音' }),
    makeItem({ title: '《斗阵骑士》免费领', category: '数字会员与影音' }),
    makeItem({ title: 'Knightica Free', category: '数字会员与影音' }),
  ];
  const clustered = clusterWoolItems(items);
  assert.equal(clustered.length, 1);
  assert.equal(clustered[0].dupCount, 3);
});

test('clusterWoolItems: 主卡优先核验状态更高的条目', () => {
  const items = [
    makeItem({
      title: '《斗阵骑士 Knightica》限免',
      category: '数字会员与影音',
      verificationStatus: '未核验',
      hasOfficialLink: true,
      publishedAt: '2026-12-16T10:00:00Z',
    }),
    makeItem({
      title: '《斗阵骑士》免费领',
      category: '数字会员与影音',
      verificationStatus: '官方已核验',
      hasOfficialLink: false,
      publishedAt: '2026-12-15T10:00:00Z',
    }),
  ];
  const clustered = clusterWoolItems(items);
  assert.equal(clustered.length, 1);
  assert.equal(clustered[0].verificationStatus, '官方已核验');
});
