#!/usr/bin/env npx tsx
/**
 * Builds and validates `public/data/offers.json` (Offer Registry schema v0.1)
 * from WoolRadar's `public/data/{quotas,wool,probes}.json`, preserving any
 * previously recorded non-active lifecycle states from Switchyard writebacks.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { WoolItem } from '../src/data/woolData';
import type { EndpointProbeResult } from '../src/data/liveProbe';
import {
  buildOfferRegistry,
  validateOfferRegistry,
  type OfferRecord,
  type OfferRegistryDocument,
  type QuotaVendorEntry,
} from '../src/data/offerRegistry';

export const OFFERS_JSON_PATH = 'public/data/offers.json';

function readJsonIfExists<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function buildAndWriteOffersJson(options?: {
  quotasPath?: string;
  woolPath?: string;
  probesPath?: string;
  outputPath?: string;
  nowIso?: string;
}): OfferRegistryDocument {
  const quotasPath = options?.quotasPath ?? 'public/data/quotas.json';
  const woolPath = options?.woolPath ?? 'public/data/wool.json';
  const probesPath = options?.probesPath ?? 'public/data/probes.json';
  const outputPath = options?.outputPath ?? OFFERS_JSON_PATH;

  const quotasRaw = readJsonIfExists<{ vendors?: QuotaVendorEntry[] }>(quotasPath);
  const woolRaw = readJsonIfExists<{ items?: WoolItem[] } | WoolItem[]>(woolPath);
  const probesRaw = readJsonIfExists<{ results?: EndpointProbeResult[] }>(probesPath);
  const prevRaw = readJsonIfExists<{ offers?: OfferRecord[] }>(outputPath);

  const woolItems = Array.isArray(woolRaw)
    ? woolRaw
    : Array.isArray(woolRaw?.items)
      ? woolRaw.items
      : [];

  const doc = buildOfferRegistry({
    quotas: quotasRaw?.vendors ?? [],
    woolItems,
    probes: probesRaw?.results ?? [],
    previousOffers: prevRaw?.offers ?? [],
    nowIso: options?.nowIso,
  });

  const check = validateOfferRegistry(doc);
  if (!check.valid) {
    throw new Error(`offers.json validation failed:\n- ${check.errors.join('\n- ')}`);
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
    `[build-offers] generated ${OFFERS_JSON_PATH}: ${doc.count} offers across ${doc.providers_count} providers (schema v${doc.schema_version})`
  );
}
