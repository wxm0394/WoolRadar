#!/usr/bin/env npx tsx
/**
 * Pre-publish Offer Probe & Reconciler CLI.
 *
 * 1. Builds candidate offers from public/data/{quotas,wool,probes}.json + lifecycle-events.jsonl
 * 2. Runs Layer 1 public `/models` catalog verification (OpenRouter, NVIDIA NIM)
 * 3. Runs Layer 2 key-pinned 1-token inference + identity probes for every provider
 *    whose `key_env_hint` env var is set (never writes keys into output files)
 * 4. Writes `public/data/offer-probes.json` atomically and rebuilds `public/data/offers.json`
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { mergeProbeDocuments, probeOffersBatch, type OfferProbeDocument } from '../src/data/offerProbe';
import { buildAndWriteOffersJson, OFFER_PROBES_JSON_PATH } from './build-offers';

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, filePath);
}

export async function runOfferProbesAndRebuild(options?: {
  probesOutputPath?: string;
  env?: Record<string, string | undefined>;
}): Promise<{ probeDoc: OfferProbeDocument; offersCount: number; activeCount: number; verifiedCount: number }> {
  const probesOutputPath = options?.probesOutputPath ?? OFFER_PROBES_JSON_PATH;

  // Step 1: Build candidate offers snapshot
  const candidateDoc = buildAndWriteOffersJson();

  // Step 2: Probe candidate offers (public catalog + any configured provider keys).
  // Preserve recent key-pinned evidence already published (produced out of band
  // by Switchyard, where the provider keys live) so a keyless catalog run does
  // not wipe verified_count back to 0.
  const freshDoc = await probeOffersBatch(candidateDoc.offers, options?.env ?? process.env);
  let existingDoc: OfferProbeDocument | null = null;
  if (existsSync(probesOutputPath)) {
    try {
      existingDoc = JSON.parse(readFileSync(probesOutputPath, 'utf8')) as OfferProbeDocument;
    } catch {
      existingDoc = null;
    }
  }
  const probeDoc = mergeProbeDocuments(freshDoc, existingDoc);
  writeJsonAtomic(probesOutputPath, probeDoc);

  // Step 3: Rebuild offers.json with fresh probe results + lifecycle replay + demotion/delist
  const finalDoc = buildAndWriteOffersJson({
    offerProbesPath: probesOutputPath,
    nowIso: probeDoc.probed_at,
  });

  return {
    probeDoc,
    offersCount: finalDoc.count,
    activeCount: finalDoc.active_count ?? finalDoc.offers.filter((o) => o.lifecycle_state === 'active').length,
    verifiedCount: finalDoc.verified_count ?? finalDoc.offers.filter((o) => o.verification.status === 'verified').length,
  };
}

if (typeof process !== 'undefined' && process.argv[1] && process.argv[1].endsWith('probe-offers.ts')) {
  runOfferProbesAndRebuild()
    .then((res) => {
      // eslint-disable-next-line no-console
      console.log(
        `[probe-offers] probed ${res.probeDoc.count} offers (live_verified=${res.verifiedCount}, dead_detected=${res.probeDoc.failed_count}) -> offers.json (${res.activeCount}/${res.offersCount} active)`
      );
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error('[probe-offers] failed:', err);
      process.exit(1);
    });
}
