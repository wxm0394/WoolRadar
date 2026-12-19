import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyLifecycleEvent,
  buildOfferRegistry,
  CORE_OFFER_SEEDS,
  extractOpenRouterModelId,
  makeOfferId,
  OFFER_REGISTRY_SCHEMA_VERSION,
  validateOfferRegistry,
  type OfferRecord,
  type QuotaVendorEntry,
} from './offerRegistry';
import type { WoolItem } from './woolData';
import type { EndpointProbeResult } from './liveProbe';

test('CORE_OFFER_SEEDS provider_id slugs are valid snake_case and unique with model_id', () => {
  const seen = new Set<string>();
  for (const seed of CORE_OFFER_SEEDS) {
    assert.match(seed.provider_id, /^[a-z0-9_]+$/);
    assert.match(seed.base_url, /^https:\/\/\S+$/);
    const id = makeOfferId(seed.provider_id, seed.model_id);
    assert.equal(seen.has(id), false, `duplicate offer_id: ${id}`);
    seen.add(id);
  }
  assert.ok(seen.size >= 15, 'should cover at least 15 core model offers');
});

test('extractOpenRouterModelId parses live OpenRouter free model URLs', () => {
  const item = {
    id: 'or-2fbf9464',
    sourceId: 'src-openrouter-free',
    sourceUrl: 'https://openrouter.ai/prime-intellect/intellect-4:free',
  } as WoolItem;
  assert.equal(extractOpenRouterModelId(item), 'prime-intellect/intellect-4:free');

  const nonOr = {
    id: 'fli-1',
    sourceId: 'src-fli-changes',
    sourceUrl: 'https://openrouter.ai/prime-intellect/intellect-4:free',
  } as WoolItem;
  assert.equal(extractOpenRouterModelId(nonOr), null);
});

test('buildOfferRegistry enriches from quotas/probes/wool and preserves prior non-active states', () => {
  const quotas: QuotaVendorEntry[] = [
    {
      id: 'zhipu_glm',
      name: '智谱 GLM',
      primaryUrl: 'https://bigmodel.cn/pricing',
      freeQuota: '新用户赠送 **2000 万免费 Tokens**',
      preconditions: '注册并完成实名认证',
      reviewed: '2026-12-19',
    },
  ];
  const probes: EndpointProbeResult[] = [
    {
      id: 'probe-groq',
      vendorName: 'Groq',
      url: 'https://api.groq.com/openai/v1/models',
      status: 'online',
      httpStatus: 401,
      latencyMs: 320,
      checkedAt: '2026-12-19T06:14:32.000Z',
      note: 'HTTP 401 (320ms)',
    },
  ];
  const woolItems: WoolItem[] = [
    {
      id: 'or-live-1',
      title: '额度变化 · OpenRouter：新增免费模型 TestLab: Demo-7B (free)',
      reward: 'TestLab: Demo-7B (free) 零费率调用',
      estimatedValue: '$0/1M tokens',
      estimatedValueRmb: 0,
      condition: '注册 OpenRouter 账号',
      category: 'AI 与大模型',
      claimMethod: '直接领取',
      obtainMode: 'free',
      verificationStatus: '官方已核验',
      verificationNote: '来自 OpenRouter 官方 /api/v1/models',
      expiresAt: null,
      deadline: null,
      publishedAt: '2026-12-19T02:00:00.000Z',
      createdAt: '2026-12-19T02:00:00.000Z',
      updatedAt: '2026-12-19T02:00:00.000Z',
      isNew: true,
      isUpdated: false,
      sourceId: 'src-openrouter-free',
      sourceName: 'OpenRouter',
      sourceUrl: 'https://openrouter.ai/testlab/demo-7b:free',
      hasOfficialLink: true,
    } as WoolItem,
  ];
  const previousOffers: OfferRecord[] = [
    {
      offer_id: 'groq:llama-3.3-70b-versatile',
      provider_id: 'groq',
      provider_name: 'Groq Cloud',
      model_id: 'llama-3.3-70b-versatile',
      base_url: 'https://api.groq.com/openai/v1',
      api_format: 'openai_chat',
      quota: { amount: 100000, unit: 'tokens', reset_cycle: 'daily', expires_at: null, summary: '' },
      eligibility: {
        requires_real_name: false,
        requires_credit_card: false,
        requires_phone: false,
        new_user_only: false,
        summary: '',
      },
      terms_risk: 'low',
      verification: { status: 'revoked', evidence_url: 'https://groq.com', checked_at: '2026-12-18T00:00:00.000Z' },
      lifecycle_state: 'exhausted',
      lifecycle_reason: 'HTTP 402 quota exhausted',
      lifecycle_updated_at: '2026-12-18T12:00:00.000Z',
      claim_url: 'https://console.groq.com/keys',
    },
  ];

  const doc = buildOfferRegistry({
    quotas,
    woolItems,
    probes,
    previousOffers,
    nowIso: '2026-12-19T07:00:00.000Z',
  });

  assert.equal(doc.schema_version, OFFER_REGISTRY_SCHEMA_VERSION);
  const check = validateOfferRegistry(doc);
  assert.equal(check.valid, true, check.errors.join('; '));

  const zhipu = doc.offers.find((o) => o.offer_id === 'zhipu_glm:glm-4.7-flash');
  assert.ok(zhipu);
  assert.equal(zhipu.verification.evidence_url, 'https://bigmodel.cn/pricing');
  assert.equal(zhipu.verification.status, 'unverified');

  const groq = doc.offers.find((o) => o.offer_id === 'groq:llama-3.3-70b-versatile');
  assert.ok(groq);
  assert.equal(groq.verification.probe_http_status, 401);
  assert.equal(groq.lifecycle_state, 'exhausted');
  assert.equal(groq.lifecycle_reason, 'HTTP 402 quota exhausted');

  const liveOr = doc.offers.find((o) => o.offer_id === 'openrouter:testlab/demo-7b:free');
  assert.ok(liveOr);
  assert.equal(liveOr.verification.status, 'unverified');
  assert.deepEqual(liveOr.source_wool_ids, ['or-live-1']);
});

test('applyLifecycleEvent transitions historical death events accurately', () => {
  const base = buildOfferRegistry({ nowIso: '2026-12-19T07:00:00.000Z' });
  // Append historical models to replay blueprint acceptance scenarios (qwen4-max & GLM-5.2@ModelScope)
  const withHistorical = {
    ...base,
    count: base.count + 2,
    offers: [
      ...base.offers,
      {
        ...base.offers[0],
        offer_id: 'aliyun_qwen:qwen4-max',
        provider_id: 'aliyun_qwen',
        model_id: 'qwen4-max',
        lifecycle_state: 'active' as const,
      },
      {
        ...base.offers[0],
        offer_id: 'modelscope:GLM-5.2',
        provider_id: 'modelscope',
        model_id: 'GLM-5.2',
        lifecycle_state: 'active' as const,
      },
    ],
  };

  const r1 = applyLifecycleEvent(withHistorical, {
    provider_id: 'aliyun_qwen',
    model_id: 'qwen4-max',
    event: 'identity_mismatch',
    observed_at: '2026-12-19T07:10:00.000Z',
    http_status: 200,
    reason: 'Model identity probe mismatch / discontinued free tier',
  });
  assert.equal(r1.updated, true);
  assert.deepEqual(r1.matchedOfferIds, ['aliyun_qwen:qwen4-max']);
  const qwen = r1.doc.offers.find((o) => o.offer_id === 'aliyun_qwen:qwen4-max');
  assert.equal(qwen?.lifecycle_state, 'dead');
  assert.equal(qwen?.verification.status, 'revoked');

  const r2 = applyLifecycleEvent(r1.doc, {
    provider_id: 'modelscope',
    model_id: 'GLM-5.2',
    event: 'provider_withdrawn',
    observed_at: '2026-12-19T07:11:00.000Z',
    http_status: 404,
    reason: 'Upstream ModelScope removed GLM-5.2 from free inference',
  });
  assert.equal(r2.updated, true);
  const glm = r2.doc.offers.find((o) => o.offer_id === 'modelscope:GLM-5.2');
  assert.equal(glm?.lifecycle_state, 'provider_withdrawn');
  assert.equal(glm?.verification.probe_http_status, 404);
});

test('validateOfferRegistry rejects leaked API keys and invalid fields', () => {
  const doc = buildOfferRegistry({ nowIso: '2026-12-19T07:00:00.000Z' });
  const poisoned = structuredClone(doc);
  poisoned.offers[0].terms_notes = 'Do not leak sk-proj-1234567890abcdefghijklmno';
  const res = validateOfferRegistry(poisoned);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => e.includes('API key')));

  const badGemini = structuredClone(doc);
  const gem = badGemini.offers.find((o) => o.provider_id === 'google_gemini')!;
  gem.base_url = 'https://generativelanguage.googleapis.com/v1beta/openai';
  const resGem = validateOfferRegistry(badGemini);
  assert.equal(resGem.valid, false);
  assert.ok(resGem.errors.some((e) => e.includes('must not use /openai')));
});

test('real public/data snapshot builds a valid Offer Registry with live OpenRouter offers', () => {
  const quotas = JSON.parse(readFileSync('public/data/quotas.json', 'utf8')) as {
    vendors: QuotaVendorEntry[];
  };
  const wool = JSON.parse(readFileSync('public/data/wool.json', 'utf8')) as {
    items: WoolItem[];
  };
  const probes = JSON.parse(readFileSync('public/data/probes.json', 'utf8')) as {
    results: EndpointProbeResult[];
  };

  const doc = buildOfferRegistry({
    quotas: quotas.vendors,
    woolItems: wool.items,
    probes: probes.results,
    nowIso: '2026-12-19T07:30:00.000Z',
  });
  const check = validateOfferRegistry(doc);
  assert.equal(check.valid, true, check.errors.join('; '));
  assert.ok(doc.providers_count >= 10, `expected >= 10 providers, got ${doc.providers_count}`);
  assert.ok(doc.count > CORE_OFFER_SEEDS.length, 'should include live OpenRouter models beyond curated seeds');
});
