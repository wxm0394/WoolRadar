import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyInferenceProbeResponse,
  mergeProbeDocuments,
  parseUpstreamCatalogModels,
  probeOffersBatch,
  probeSingleOfferWithKey,
  type OfferProbeDocument,
  type OfferProbeRecord,
} from './offerProbe';
import {
  buildOfferRegistry,
  validateOfferRegistry,
  type OfferRecord,
} from './offerRegistry';

test('parseUpstreamCatalogModels filters OpenRouter to free text-output models only', () => {
  const models = parseUpstreamCatalogModels('openrouter', {
    data: [
      { id: 'z-ai/glm-5.3:free', pricing: { prompt: '0', completion: '0' }, architecture: { modality: 'text->text' } },
      { id: 'google/lyria-4', pricing: { prompt: '0', completion: '0' }, architecture: { modality: 'text+audio->text+audio' } },
      { id: 'openai/gpt-5', pricing: { prompt: '0.00001', completion: '0.00002' }, architecture: { modality: 'text->text' } },
    ],
  });
  assert.ok(models);
  assert.equal(models.has('z-ai/glm-5.3:free'), true);
  assert.equal(models.has('google/lyria-4'), false);
  assert.equal(models.has('openai/gpt-5'), false);
});

test('classifyInferenceProbeResponse classifies 200/404/410/429/401 accurately', () => {
  const ok = classifyInferenceProbeResponse(
    200,
    JSON.stringify({ model: 'llama-3.3-70b-versatile', choices: [{ message: { content: 'OK' } }] }),
    'llama-3.3-70b-versatile',
    'openai_chat'
  );
  assert.equal(ok.inference_ok, true);
  assert.equal(ok.suggested_state, 'active');

  const geminiOk = classifyInferenceProbeResponse(
    200,
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
    'gemini-2.5-flash',
    'gemini_native'
  );
  assert.equal(geminiOk.inference_ok, true);
  assert.equal(geminiOk.suggested_state, 'active');

  const gone = classifyInferenceProbeResponse(410, '{"error":"Model decommissioned"}', 'deepseek-r1', 'openai_chat');
  assert.equal(gone.inference_ok, false);
  assert.equal(gone.suggested_state, 'dead');

  const notFound = classifyInferenceProbeResponse(404, '{"error":"model_not_found"}', 'foo', 'openai_chat');
  assert.equal(notFound.suggested_state, 'provider_withdrawn');

  const rateLimited = classifyInferenceProbeResponse(429, '{"error":"rate_limit_exceeded"}', 'foo', 'openai_chat');
  assert.equal(rateLimited.suggested_state, 'degraded');

  const unauth = classifyInferenceProbeResponse(401, '{"error":"invalid_api_key"}', 'foo', 'openai_chat');
  assert.equal(unauth.suggested_state, null);
});

test('probeSingleOfferWithKey uses native Gemini URL and x-goog-api-key header', async () => {
  const offer: OfferRecord = {
    offer_id: 'google_gemini:gemini-2.5-flash',
    provider_id: 'google_gemini',
    provider_name: 'Google AI Studio (Gemini)',
    model_id: 'gemini-2.5-flash',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    api_format: 'gemini_native',
    quota: { amount: 250, unit: 'requests', reset_cycle: 'daily', expires_at: null, summary: '' },
    eligibility: { requires_real_name: false, requires_credit_card: false, requires_phone: false, new_user_only: false, summary: '' },
    terms_risk: 'low',
    verification: { status: 'unverified', evidence_url: 'https://aistudio.google.com', checked_at: '2026-12-19T00:00:00.000Z' },
    lifecycle_state: 'active',
    claim_url: 'https://aistudio.google.com/apikey',
    switchyard: { provider_type: 'gemini', route_prefix: 'gemini', suggested_aliases: ['fast'], key_env_hint: 'GEMINI_API_KEY' },
  };

  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  const fakeFetch = async (input: string, init?: RequestInit) => {
    capturedUrl = input;
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const rec = await probeSingleOfferWithKey(offer, 'AIza-test-key', fakeFetch);
  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(capturedHeaders['x-goog-api-key'], 'AIza-test-key');
  assert.equal(rec.inference_ok, true);
  assert.equal(rec.suggested_state, 'active');
});

test('buildOfferRegistry consumes offerProbes, replays lifecycleEvents, and auto-delists aged dead offers', async () => {
  const base = buildOfferRegistry({ nowIso: '2026-12-19T10:00:00.000Z' });
  const nvidiaOffer = base.offers.find((o) => o.provider_id === 'nvidia_nim')!;
  const groqOffer = base.offers.find((o) => o.provider_id === 'groq')!;

  const fakeFetch = async (input: string) => {
    if (input.includes('integrate.api.nvidia.com')) {
      // Simulate nvidiaOffer missing from upstream catalog
      return new Response(JSON.stringify({ data: [{ id: 'other/live-model' }] }), { status: 200 });
    }
    if (input.includes('openrouter.ai/api/v1/models')) {
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (input.includes('api.groq.com')) {
      return new Response(
        JSON.stringify({ model: groqOffer.model_id, choices: [{ message: { content: 'OK' } }] }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  };

  const probeDoc = await probeOffersBatch(
    [nvidiaOffer, groqOffer],
    { GROQ_API_KEY: 'gsk-test-token' },
    { fetchFn: fakeFetch }
  );

  // Build registry with probe results + an aged death event (> 7 days old)
  const doc = buildOfferRegistry({
    offerProbes: probeDoc.results,
    lifecycleEvents: [
      {
        provider_id: 'deepseek',
        model_id: 'deepseek-chat',
        event: 'provider_withdrawn',
        observed_at: '2026-12-01T00:00:00.000Z',
        http_status: 410,
        reason: 'Aged withdrawn offer',
      },
    ],
    delistAfterDays: 7,
    nowIso: '2026-12-19T10:00:00.000Z',
  });

  const check = validateOfferRegistry(doc);
  assert.equal(check.valid, true, check.errors.join('; '));

  const groqBuilt = doc.offers.find((o) => o.offer_id === groqOffer.offer_id);
  assert.equal(groqBuilt?.verification.status, 'verified');
  assert.equal(groqBuilt?.lifecycle_state, 'active');

  const nvidiaBuilt = doc.offers.find((o) => o.offer_id === nvidiaOffer.offer_id);
  assert.equal(nvidiaBuilt?.lifecycle_state, 'provider_withdrawn');
  assert.equal(nvidiaBuilt?.verification.status, 'revoked');

  // Aged dead offer should be auto-delisted into retired_offers
  assert.equal(doc.offers.some((o) => o.offer_id === 'deepseek:deepseek-chat'), false);
  assert.equal(doc.retired_offers?.some((o) => o.offer_id === 'deepseek:deepseek-chat'), true);
});

test('mergeProbeDocuments preserves recent key-pinned evidence over catalog-only fresh runs', () => {
  const rec = (over: Partial<OfferProbeRecord>): OfferProbeRecord => ({
    offer_id: 'openrouter:foo:free',
    provider_id: 'openrouter',
    model_id: 'foo:free',
    probed_at: '2026-12-26T04:37:50.000Z',
    mode: 'catalog',
    catalog_present: true,
    inference_ok: null,
    identity_ok: null,
    http_status: 200,
    latency_ms: null,
    suggested_state: null,
    reason: 'catalog only',
    ...over,
  });
  const doc = (probedAt: string, results: OfferProbeRecord[]): OfferProbeDocument => ({
    probed_at: probedAt,
    count: results.length,
    verified_count: results.filter((r) => r.inference_ok === true).length,
    failed_count: 0,
    results,
  });

  const keyPinned = rec({ mode: 'key_pinned', inference_ok: true, identity_ok: true, suggested_state: 'active', reason: 'verified' });
  const existing = doc('2026-12-26T04:37:50.000Z', [keyPinned]);

  // Keyless catalog run a day later must not wipe the verified record.
  const merged = mergeProbeDocuments(doc('2026-12-27T01:15:00.000Z', [rec({ probed_at: '2026-12-27T01:15:00.000Z' })]), existing);
  assert.equal(merged.verified_count, 1);
  assert.equal(merged.results[0].mode, 'key_pinned');

  // Fresh catalog proof the model is gone wins over preserved evidence.
  const gone = mergeProbeDocuments(
    doc('2026-12-27T01:15:00.000Z', [rec({ catalog_present: false, inference_ok: false, http_status: 404, suggested_state: 'provider_withdrawn' })]),
    existing
  );
  assert.equal(gone.verified_count, 0);
  assert.equal(gone.results[0].suggested_state, 'provider_withdrawn');

  // Evidence older than the 7-day window expires.
  const stale = mergeProbeDocuments(doc('2027-01-05T01:15:00.000Z', [rec({})]), existing);
  assert.equal(stale.verified_count, 0);
  assert.equal(stale.results[0].mode, 'catalog');
});
