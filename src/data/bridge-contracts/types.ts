// Vendored copy of bridge-contracts v0.1.0 gen/ts/types.ts
// (github.com/wxm0394/bridge-contracts). CI has no sibling checkout,
// so the generated types live in-repo; re-sync on contract releases.
// Generated TypeScript types for the Switchyard x WoolRadar bridge
// contracts. Source of truth: schema/*.schema.json in this
// repository. Do not edit by hand without updating the schema and
// fixtures in the same change.

export const SCHEMA_VERSION = '0.1' as const;

export type LifecycleState =
  | 'active' | 'degraded' | 'exhausted'
  | 'provider_withdrawn' | 'expired' | 'dead';

export interface OfferRegistryDocument {
  schema_version: string;
  generated_at: string;
  source: string;
  count: number;
  active_count?: number;
  verified_count?: number;
  providers_count: number;
  offers: OfferRecord[];
}

export interface OfferRecord {
  offer_id: string;
  provider_id: string;
  provider_name: string;
  model_id: string;
  base_url: string;
  api_format: string;
  quota: OfferQuota;
  eligibility: OfferEligibility;
  terms_risk: string;
  terms_notes?: string;
  verification: OfferVerification;
  lifecycle_state: LifecycleState;
  lifecycle_reason?: string;
  lifecycle_updated_at?: string;
  claim_url: string;
  source_wool_ids?: string[];
  switchyard?: SwitchyardHint;
}

export interface OfferQuota {
  amount: number | null;
  unit: string;
  reset_cycle: string;
  expires_at: string | null;
  rpm?: number;
  rpd?: number;
  tpd?: number;
  summary: string;
}

export interface OfferEligibility {
  requires_real_name: boolean;
  requires_credit_card: boolean;
  requires_phone: boolean;
  new_user_only: boolean;
  regions?: string[];
  summary: string;
}

export interface OfferVerification {
  status: string;
  evidence_url: string;
  checked_at: string;
  probe_http_status?: number;
  note?: string;
}

export interface SwitchyardHint {
  provider_type: string;
  route_prefix: string;
  suggested_aliases?: string[];
  key_env_hint?: string;
}

export interface ProbeEvidenceDocument {
  probed_at: string;
  count: number;
  verified_count: number;
  failed_count: number;
  results: ProbeRecord[];
}

export interface ProbeRecord {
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

export interface LifecycleEvent {
  provider_id: string;
  model_id: string;
  event: 'exhausted' | 'provider_withdrawn' | 'identity_mismatch'
       | 'rate_limited' | 'expired' | 'recovered';
  observed_at: string;
  http_status?: number;
  reason: string;
}
