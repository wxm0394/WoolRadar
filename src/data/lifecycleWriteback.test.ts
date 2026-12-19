import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createVpsHttpServer } from '../../scripts/vps-server';
import {
  buildOfferRegistry,
  type OfferRegistryDocument,
} from './offerRegistry';

test('POST /api/lifecycle-events writes back death events, demotes ranking, and enforces auth', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'woolradar-lifecycle-'));
  const dataDir = path.join(tmpDir, 'public-data');
  const stateFile = path.join(tmpDir, 'data', 'vps-state.json');
  fs.mkdirSync(dataDir, { recursive: true });

  const base = buildOfferRegistry({ nowIso: '2026-12-19T08:00:00.000Z' });
  const seededDoc: OfferRegistryDocument = {
    ...base,
    count: base.count + 2,
    offers: [
      {
        ...base.offers[0],
        offer_id: 'aliyun_qwen:qwen4-max',
        provider_id: 'aliyun_qwen',
        provider_name: '通义千问 (阿里云)',
        model_id: 'qwen4-max',
        lifecycle_state: 'active',
      },
      {
        ...base.offers[0],
        offer_id: 'modelscope:GLM-5.2',
        provider_id: 'modelscope',
        provider_name: 'ModelScope',
        model_id: 'GLM-5.2',
        lifecycle_state: 'active',
      },
      ...base.offers,
    ],
  };
  const offersFile = path.join(dataDir, 'offers.json');
  fs.writeFileSync(offersFile, JSON.stringify(seededDoc, null, 2), 'utf8');

  const { server } = createVpsHttpServer({
    publicDataDir: dataDir,
    stateFilePath: stateFile,
    autoSchedule: false,
    lifecycleToken: 'secret-sync-token',
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthorized call rejected with 401
    const unauth = await fetch(`${baseUrl}/api/lifecycle-events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider_id: 'aliyun_qwen',
        model_id: 'qwen4-max',
        event: 'identity_mismatch',
        reason: 'unauthorized test',
      }),
    });
    assert.equal(unauth.status, 401);

    // 2. Replay qwen4-max death event
    const r1 = await fetch(`${baseUrl}/api/lifecycle-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret-sync-token',
      },
      body: JSON.stringify({
        provider_id: 'aliyun_qwen',
        model_id: 'qwen4-max',
        event: 'identity_mismatch',
        http_status: 200,
        observed_at: '2026-12-19T08:10:00.000Z',
        reason: 'Model identity probe mismatch / discontinued free tier',
      }),
    });
    assert.equal(r1.status, 200);
    const body1 = (await r1.json()) as { ok: boolean; updated: boolean; matchedOfferIds: string[] };
    assert.equal(body1.ok, true);
    assert.equal(body1.updated, true);
    assert.deepEqual(body1.matchedOfferIds, ['aliyun_qwen:qwen4-max']);

    // 3. Replay GLM-5.2@ModelScope withdrawal event
    const r2 = await fetch(`${baseUrl}/api/lifecycle-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer secret-sync-token',
      },
      body: JSON.stringify({
        provider_id: 'modelscope',
        model_id: 'GLM-5.2',
        event: 'provider_withdrawn',
        http_status: 404,
        observed_at: '2026-12-19T08:11:00.000Z',
        reason: 'Upstream ModelScope removed GLM-5.2 from free inference',
      }),
    });
    assert.equal(r2.status, 200);

    // 4. Verify GET /api/offers demotes both dead/withdrawn offers to the very bottom
    const offersRes = await fetch(`${baseUrl}/api/offers`);
    assert.equal(offersRes.status, 200);
    const updatedDoc = (await offersRes.json()) as OfferRegistryDocument;
    const tail2 = updatedDoc.offers.slice(-2);
    assert.equal(tail2[0].offer_id, 'modelscope:GLM-5.2');
    assert.equal(tail2[0].lifecycle_state, 'provider_withdrawn');
    assert.equal(tail2[1].offer_id, 'aliyun_qwen:qwen4-max');
    assert.equal(tail2[1].lifecycle_state, 'dead');
    assert.equal(updatedDoc.offers[0].lifecycle_state, 'active');

    // 5. Verify audit JSONL persisted
    const auditLog = fs.readFileSync(path.join(tmpDir, 'data', 'lifecycle-events.jsonl'), 'utf8');
    const lines = auditLog.trim().split('\n');
    assert.equal(lines.length, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
