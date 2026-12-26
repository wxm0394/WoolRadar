/**
 * Live Offer Probe & Upstream Catalog Reconciler for WoolRadar Offer Registry.
 *
 * Layer 1 (anonymous, zero keys): queries public `/models` catalogs (OpenRouter, NVIDIA NIM)
 *   to detect discontinued/removed models before publishing `offers.json`.
 * Layer 2 (key-pinned, opt-in via env vars): sends a minimal 1-token chat completion /
 *   generateContent probe using each offer's exact `base_url` + `api_format` and checks
 *   model identity & error codes (404/410 -> provider_withdrawn/dead, 429 -> degraded,
 *   200 + valid reply -> verified).
 *
 * Never writes API keys or Authorization headers into probe results.
 */

import type { LifecycleState, OfferRecord } from './offerRegistry';

export interface OfferProbeRecord {
  offer_id: string;
  provider_id: string;
  model_id: string;
  probed_at: string;
  mode: 'catalog' | 'key_pinned';
  catalog_present: boolean | null;
  inference_ok: boolean | null;
  identity_ok: boolean | null;
  http_status: number | null;
  latency_ms: number | null;
  suggested_state: LifecycleState | null;
  reason: string;
}

export interface OfferProbeDocument {
  probed_at: string;
  count: number;
  verified_count: number;
  failed_count: number;
  results: OfferProbeRecord[];
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const PUBLIC_CATALOG_URLS: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1/models',
  nvidia_nim: 'https://integrate.api.nvidia.com/v1/models',
};

const DEAD_MODEL_RE =
  /\b(model[_ -]?not[_ -]?found|not[_ -]?found|decommissioned|deprecated|discontinued|withdrawn|no longer available|does not exist|invalid model|retired)\b/i;

const QUOTA_EXHAUSTED_RE =
  /\b(insufficient[_ -]?quota|quota[_ -]?exceeded|billing|credit balance|out of credits)\b/i;

const RATE_LIMIT_RE = /\b(rate[_ -]?limit|too many requests|throttl)\b/i;

/**
 * Extracts active text-capable model IDs from a provider's `/models` JSON payload.
 */
export function parseUpstreamCatalogModels(
  providerId: string,
  payload: unknown
): Set<string> | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;

  const ids = new Set<string>();
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as {
      id?: unknown;
      pricing?: { prompt?: unknown; completion?: unknown };
      architecture?: { modality?: unknown };
    };
    if (typeof item.id !== 'string' || !item.id.trim()) continue;
    const id = item.id.trim();

    if (providerId === 'openrouter') {
      const promptCost = Number(item.pricing?.prompt ?? NaN);
      const compCost = Number(item.pricing?.completion ?? NaN);
      const modality = String(item.architecture?.modality ?? '');
      const isFree = promptCost === 0 && compCost === 0;
      const outputsText = !modality || modality.endsWith('->text');
      if (isFree && outputsText) {
        ids.add(id);
      }
    } else {
      ids.add(id);
    }
  }
  return ids;
}

export interface InferenceClassification {
  inference_ok: boolean;
  identity_ok: boolean | null;
  suggested_state: LifecycleState | null;
  reason: string;
}

/**
 * Classifies a key-pinned inference probe response into a lifecycle verdict.
 */
export function classifyInferenceProbeResponse(
  httpStatus: number,
  bodyText: string,
  requestedModelId: string,
  apiFormat: OfferRecord['api_format']
): InferenceClassification {
  const snippet = bodyText.slice(0, 300).replace(/\s+/g, ' ').trim();

  if (httpStatus === 200) {
    try {
      const parsed = JSON.parse(bodyText) as Record<string, unknown>;
      if (apiFormat === 'gemini_native') {
        const candidates = parsed.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
        const text = candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        if (typeof text === 'string' && text.trim().length > 0) {
          return {
            inference_ok: true,
            identity_ok: true,
            suggested_state: 'active',
            reason: 'HTTP 200 key-pinned Gemini native probe OK',
          };
        }
        return {
          inference_ok: false,
          identity_ok: false,
          suggested_state: 'degraded',
          reason: 'HTTP 200 but empty Gemini candidates response',
        };
      }

      if (apiFormat === 'anthropic_messages') {
        const content = parsed.content as Array<{ text?: string }> | undefined;
        const text = content?.[0]?.text ?? '';
        if (typeof text === 'string' && text.trim().length > 0) {
          return {
            inference_ok: true,
            identity_ok: true,
            suggested_state: 'active',
            reason: 'HTTP 200 key-pinned Anthropic probe OK',
          };
        }
      }

      // openai_chat
      const choices = parsed.choices as Array<{ message?: { content?: string; reasoning_content?: string } }> | undefined;
      const msg = choices?.[0]?.message;
      const reply = (msg?.content ?? msg?.reasoning_content ?? '').trim();
      const returnedModel = typeof parsed.model === 'string' ? parsed.model.trim() : '';

      if (!choices || choices.length === 0 || !reply) {
        return {
          inference_ok: false,
          identity_ok: false,
          suggested_state: 'degraded',
          reason: 'HTTP 200 but empty chat completion choices',
        };
      }

      // Lightweight identity check: reject if provider returned an explicit error stub
      if (DEAD_MODEL_RE.test(reply) && reply.length < 160) {
        return {
          inference_ok: false,
          identity_ok: false,
          suggested_state: 'dead',
          reason: `Identity/availability mismatch in 200 reply: ${reply.slice(0, 100)}`,
        };
      }

      return {
        inference_ok: true,
        identity_ok: true,
        suggested_state: 'active',
        reason: returnedModel
          ? `HTTP 200 key-pinned probe OK (model=${returnedModel})`
          : `HTTP 200 key-pinned probe OK (${requestedModelId})`,
      };
    } catch {
      return {
        inference_ok: false,
        identity_ok: false,
        suggested_state: 'degraded',
        reason: 'HTTP 200 but non-JSON response body',
      };
    }
  }

  if (httpStatus === 410) {
    return {
      inference_ok: false,
      identity_ok: null,
      suggested_state: 'dead',
      reason: `HTTP 410 Gone: ${snippet || 'model endpoint discontinued'}`,
    };
  }

  if (httpStatus === 404 || (httpStatus === 400 && DEAD_MODEL_RE.test(bodyText))) {
    return {
      inference_ok: false,
      identity_ok: null,
      suggested_state: 'provider_withdrawn',
      reason: `HTTP ${httpStatus}: ${snippet || 'model not found upstream'}`,
    };
  }

  if (httpStatus === 402 || QUOTA_EXHAUSTED_RE.test(bodyText)) {
    return {
      inference_ok: false,
      identity_ok: null,
      suggested_state: 'exhausted',
      reason: `HTTP ${httpStatus}: quota exhausted`,
    };
  }

  if (httpStatus === 429 || RATE_LIMIT_RE.test(bodyText)) {
    return {
      inference_ok: false,
      identity_ok: null,
      suggested_state: 'degraded',
      reason: `HTTP ${httpStatus}: rate limited`,
    };
  }

  if (httpStatus === 401 || httpStatus === 403) {
    return {
      inference_ok: false,
      identity_ok: null,
      suggested_state: null,
      reason: `HTTP ${httpStatus}: probe credentials rejected (offer status unchanged)`,
    };
  }

  return {
    inference_ok: false,
    identity_ok: null,
    suggested_state: 'degraded',
    reason: `HTTP ${httpStatus}: ${snippet || 'upstream error'}`,
  };
}

/**
 * Executes a single key-pinned 1-token inference probe against an offer's exact
 * `base_url` and `api_format`.
 */
export async function probeSingleOfferWithKey(
  offer: OfferRecord,
  apiKey: string,
  fetchFn: FetchLike = fetch,
  timeoutMs = 15_000
): Promise<OfferProbeRecord> {
  const probedAt = new Date().toISOString();
  const baseUrl = offer.base_url.replace(/\/+$/, '');
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let url: string;
    let headers: Record<string, string>;
    let body: string;

    if (offer.api_format === 'gemini_native') {
      url = `${baseUrl}/models/${encodeURIComponent(offer.model_id)}:generateContent`;
      headers = {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      };
      body = JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK only.' }] }],
        generationConfig: { maxOutputTokens: 16, temperature: 0 },
      });
    } else if (offer.api_format === 'anthropic_messages') {
      url = `${baseUrl}/messages`;
      headers = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      };
      body = JSON.stringify({
        model: offer.model_id,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
      });
    } else {
      url = `${baseUrl}/chat/completions`;
      headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      body = JSON.stringify({
        model: offer.model_id,
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: 'user', content: 'Reply with OK only.' }],
      });
    }

    const res = await fetchFn(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    const latency = Date.now() - started;
    const verdict = classifyInferenceProbeResponse(
      res.status,
      text,
      offer.model_id,
      offer.api_format
    );

    return {
      offer_id: offer.offer_id,
      provider_id: offer.provider_id,
      model_id: offer.model_id,
      probed_at: probedAt,
      mode: 'key_pinned',
      catalog_present: null,
      inference_ok: verdict.inference_ok,
      identity_ok: verdict.identity_ok,
      http_status: res.status,
      latency_ms: latency,
      suggested_state: verdict.suggested_state,
      reason: verdict.reason,
    };
  } catch (err) {
    const latency = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    return {
      offer_id: offer.offer_id,
      provider_id: offer.provider_id,
      model_id: offer.model_id,
      probed_at: probedAt,
      mode: 'key_pinned',
      catalog_present: null,
      inference_ok: false,
      identity_ok: null,
      http_status: null,
      latency_ms: latency,
      suggested_state: 'degraded',
      reason: `Network/timeout error during key-pinned probe: ${msg.slice(0, 120)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs Layer 1 public catalog sync + Layer 2 key-pinned inference probes across offers.
 */
export async function probeOffersBatch(
  offers: OfferRecord[],
  env: Record<string, string | undefined> = process.env,
  options?: {
    fetchFn?: FetchLike;
    timeoutMs?: number;
    skipPublicCatalog?: boolean;
  }
): Promise<OfferProbeDocument> {
  const fetchFn = options?.fetchFn ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const probedAt = new Date().toISOString();

  // Layer 1: Fetch public /models catalogs anonymously
  const catalogs = new Map<string, Set<string>>();
  if (!options?.skipPublicCatalog) {
    await Promise.all(
      Object.entries(PUBLIC_CATALOG_URLS).map(async ([providerId, catalogUrl]) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetchFn(catalogUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'WoolRadar-OfferProbe/0.2',
            },
            signal: controller.signal,
          });
          if (!res.ok) return;
          const payload = await res.json();
          const modelIds = parseUpstreamCatalogModels(providerId, payload);
          if (modelIds && modelIds.size > 0) {
            catalogs.set(providerId, modelIds);
          }
        } catch {
          // Ignore transient catalog fetch failures
        } finally {
          clearTimeout(timer);
        }
      })
    );
  }

  const results: OfferProbeRecord[] = [];
  for (const offer of offers) {
    // Skip placeholder URLs like Cloudflare {account_id}
    if (offer.base_url.includes('{')) {
      continue;
    }

    const catalog = catalogs.get(offer.provider_id);
    const catalogPresent = catalog ? catalog.has(offer.model_id) : null;

    // If upstream public catalog explicitly proves the model is gone, mark immediately
    if (catalogPresent === false) {
      results.push({
        offer_id: offer.offer_id,
        provider_id: offer.provider_id,
        model_id: offer.model_id,
        probed_at: probedAt,
        mode: 'catalog',
        catalog_present: false,
        inference_ok: false,
        identity_ok: null,
        http_status: 404,
        latency_ms: null,
        suggested_state: 'provider_withdrawn',
        reason: `Model ${offer.model_id} absent from live ${offer.provider_id} /models catalog`,
      });
      continue;
    }

    // Layer 2: Key-pinned inference probe if provider API key is configured in env
    const keyEnvName = offer.switchyard?.key_env_hint;
    const apiKey = keyEnvName ? (env[keyEnvName] || '').trim() : '';
    if (apiKey) {
      const rec = await probeSingleOfferWithKey(offer, apiKey, fetchFn, timeoutMs);
      rec.catalog_present = catalogPresent;
      results.push(rec);
      continue;
    }

    // Otherwise record Layer 1 catalog presence if checked
    if (catalogPresent === true) {
      results.push({
        offer_id: offer.offer_id,
        provider_id: offer.provider_id,
        model_id: offer.model_id,
        probed_at: probedAt,
        mode: 'catalog',
        catalog_present: true,
        inference_ok: null,
        identity_ok: null,
        http_status: 200,
        latency_ms: null,
        suggested_state: null,
        reason: `Model present in live ${offer.provider_id} /models catalog (key-pinned probe pending)`,
      });
    }
  }

  const verifiedCount = results.filter((r) => r.inference_ok === true).length;
  const failedCount = results.filter(
    (r) => r.suggested_state === 'dead' || r.suggested_state === 'provider_withdrawn'
  ).length;

  return {
    probed_at: probedAt,
    count: results.length,
    verified_count: verifiedCount,
    failed_count: failedCount,
    results,
  };
}

/**
 * Merges a fresh probe batch with the previously published probe document,
 * preserving key-pinned inference evidence the fresh batch could not produce.
 *
 * Provider keys live in Switchyard, so key-pinned records arrive out of band
 * (Switchyard POST /api/gateway/offers/probe) while the scheduled catalog
 * probe runs keyless. Without this merge, every catalog run would wipe the
 * verified evidence back to verified_count=0. A preserved record is kept only
 * while it is at most `maxAgeDays` old relative to the fresh batch, and never
 * overrides fresher evidence: a fresh key-pinned record wins, and a fresh
 * catalog record proving the model is gone (catalog_present=false) wins.
 */
export function mergeProbeDocuments(
  fresh: OfferProbeDocument,
  existing: OfferProbeDocument | null | undefined,
  maxAgeDays = 7
): OfferProbeDocument {
  if (!existing || !Array.isArray(existing.results) || existing.results.length === 0) {
    return fresh;
  }
  const freshMs = Date.parse(fresh.probed_at);
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  const freshById = new Map(fresh.results.map((r) => [r.offer_id, r]));
  const preserved: OfferProbeRecord[] = [];

  for (const prev of existing.results) {
    if (prev.mode !== 'key_pinned' || prev.inference_ok === null) continue;
    // Only decisive evidence is preserved. Transient states (429 degraded,
    // quota exhausted) expire with the next catalog run instead of pinning an
    // offer degraded for the whole preservation window on one snapshot.
    const decisive =
      prev.inference_ok === true ||
      prev.suggested_state === 'dead' ||
      prev.suggested_state === 'provider_withdrawn';
    if (!decisive) continue;
    const prevMs = Date.parse(prev.probed_at);
    if (!Number.isFinite(prevMs) || !Number.isFinite(freshMs)) continue;
    if (freshMs - prevMs > maxAgeMs) continue;
    const cur = freshById.get(prev.offer_id);
    if (cur && (cur.mode === 'key_pinned' || cur.catalog_present === false)) continue;
    preserved.push(prev);
    freshById.set(prev.offer_id, prev);
  }
  if (preserved.length === 0) return fresh;

  const preservedIds = new Set(preserved.map((r) => r.offer_id));
  const results = [
    ...fresh.results.filter((r) => !preservedIds.has(r.offer_id)),
    ...preserved.sort((a, b) => a.offer_id.localeCompare(b.offer_id)),
  ];
  return {
    probed_at: fresh.probed_at,
    count: results.length,
    verified_count: results.filter((r) => r.inference_ok === true).length,
    failed_count: results.filter(
      (r) => r.suggested_state === 'dead' || r.suggested_state === 'provider_withdrawn'
    ).length,
    results,
  };
}
