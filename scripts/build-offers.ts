#!/usr/bin/env npx tsx
/**
 * Builds and validates `public/data/offers.json` (Offer Registry schema v0.1)
 * from WoolRadar's `public/data/{quotas,wool,probes,offer-probes}.json` and
 * persisted `lifecycle-events.jsonl`, enforcing honest verification status,
 * lifecycle demotion ranking, and auto-delisting of aged dead offers.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { WoolItem } from '../src/data/woolData';
import type { EndpointProbeResult } from '../src/data/liveProbe';
import type { OfferProbeRecord } from '../src/data/offerProbe';
import {
  buildOfferRegistry,
  validateLifecycleEvent,
  validateOfferRegistry,
  type OfferLifecycleEvent,
  type OfferRecord,
  type OfferRegistryDocument,
  type QuotaVendorEntry,
} from '../src/data/offerRegistry';

export const OFFERS_JSON_PATH = 'public/data/offers.json';
const OFFERS_SCHEMA_PATH = resolve(import.meta.dirname, '../../bridge-contracts/schema/offers.schema.json');
export const OFFER_PROBES_JSON_PATH = 'public/data/offer-probes.json';
export const LIFECYCLE_EVENTS_JSONL_PATH = 'data/lifecycle-events.jsonl';

function readJsonIfExists<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function readLifecycleEventsJsonl(filePaths: string[]): OfferLifecycleEvent[] {
  const events: OfferLifecycleEvent[] = [];
  for (const fp of filePaths) {
    if (!existsSync(fp)) continue;
    try {
      const lines = readFileSync(fp, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as unknown;
          const validated = validateLifecycleEvent(parsed);
          if (validated.valid) {
            events.push(validated.event);
          }
        } catch {
          // Skip malformed log lines
        }
      }
    } catch {
      // Ignore unreadable files
    }
  }
  return events;
}

function validateOffersSchema(doc: unknown): string[] {
  const schema = JSON.parse(readFileSync(OFFERS_SCHEMA_PATH, 'utf8')) as {
    required?: string[];
    properties?: Record<string, { const?: unknown; type?: string }>;
  };
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return ['Root document must be an object'];
  }
  const record = doc as Record<string, unknown>;
  for (const field of schema.required ?? []) {
    if (!(field in record)) errors.push(`missing required field: ${field}`);
  }
  for (const [field, definition] of Object.entries(schema.properties ?? {})) {
    if (!(field in record)) continue;
    if (definition.const !== undefined && record[field] !== definition.const) {
      errors.push(`${field} must equal ${JSON.stringify(definition.const)}`);
    }
    if (definition.type === 'string' && typeof record[field] !== 'string') {
      errors.push(`${field} must be a string`);
    }
    if (definition.type === 'integer' && (!Number.isInteger(record[field]) || (record[field] as number) < 0)) {
      errors.push(`${field} must be a non-negative integer`);
    }
    if (field === 'offers' && !Array.isArray(record[field])) {
      errors.push('offers must be an array');
    }
  }
  return errors;
}

export function buildAndWriteOffersJson(options?: {
  quotasPath?: string;
  woolPath?: string;
  probesPath?: string;
  offerProbesPath?: string;
  lifecycleEventsPath?: string;
  outputPath?: string;
  delistAfterDays?: number;
  nowIso?: string;
}): OfferRegistryDocument {
  const quotasPath = options?.quotasPath ?? 'public/data/quotas.json';
  const woolPath = options?.woolPath ?? 'public/data/wool.json';
  const probesPath = options?.probesPath ?? 'public/data/probes.json';
  const offerProbesPath = options?.offerProbesPath ?? OFFER_PROBES_JSON_PATH;
  const outputPath = options?.outputPath ?? OFFERS_JSON_PATH;

  const quotasRaw = readJsonIfExists<{ vendors?: QuotaVendorEntry[] }>(quotasPath);
  const woolRaw = readJsonIfExists<{ items?: WoolItem[] } | WoolItem[]>(woolPath);
  const probesRaw = readJsonIfExists<{ results?: EndpointProbeResult[] }>(probesPath);
  const offerProbesRaw = readJsonIfExists<{ results?: OfferProbeRecord[] }>(offerProbesPath);
  const prevRaw = readJsonIfExists<{ offers?: OfferRecord[] }>(outputPath);

  const lifecyclePaths = options?.lifecycleEventsPath
    ? [options.lifecycleEventsPath]
    : [LIFECYCLE_EVENTS_JSONL_PATH, 'public/data/lifecycle-events.jsonl'];
  const lifecycleEvents = readLifecycleEventsJsonl(lifecyclePaths);

  const woolItems = Array.isArray(woolRaw)
    ? woolRaw
    : Array.isArray(woolRaw?.items)
      ? woolRaw.items
      : [];

  const doc = buildOfferRegistry({
    quotas: quotasRaw?.vendors ?? [],
    woolItems,
    probes: probesRaw?.results ?? [],
    offerProbes: offerProbesRaw?.results ?? [],
    lifecycleEvents,
    previousOffers: prevRaw?.offers ?? [],
    delistAfterDays: options?.delistAfterDays,
    nowIso: options?.nowIso,
  });

  const check = validateOfferRegistry(doc);
  const schemaErrors = validateOffersSchema(doc);
  if (!check.valid || schemaErrors.length > 0) {
    const errors = [...check.errors, ...schemaErrors.map((error) => `schema: ${error}`)];
    throw new Error(`offers.json validation failed:\n- ${errors.join('\n- ')}`);
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, outputPath);
  return doc;
}

if (typeof process !== 'undefined' && process.argv[1] && process.argv[1].endsWith('build-offers.ts')) {
  const doc = buildAndWriteOffersJson();
  // eslint-disable-next-line no-console
  console.log(
    `[build-offers] generated ${OFFERS_JSON_PATH}: ${doc.count} offers (${doc.active_count ?? doc.count} active, ${doc.verified_count ?? 0} live-verified) across ${doc.providers_count} providers (schema v${doc.schema_version})`
  );
}
