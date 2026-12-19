import type { WoolItem } from './woolData';
import type { EndpointProbeResult } from './liveProbe';
import type { OfferProbeRecord } from './offerProbe';

export const OFFER_REGISTRY_SCHEMA_VERSION = '0.1' as const;

export type ApiFormat =
  | 'openai_chat'
  | 'openai_responses'
  | 'anthropic_messages'
  | 'gemini_native';

export type QuotaUnit =
  | 'tokens'
  | 'requests'
  | 'usd_credit'
  | 'rmb_credit'
  | 'neurons'
  | 'unlimited_rate_limited'
  | 'unknown';

export type ResetCycle =
  | 'none'
  | 'one_time'
  | 'daily'
  | 'monthly'
  | 'per_minute'
  | 'rolling'
  | 'unknown';

export type TermsRisk = 'low' | 'medium' | 'high';

export type OfferVerificationStatus =
  | 'verified'
  | 'endpoint_only'
  | 'unverified'
  | 'revoked';

export type LifecycleState =
  | 'active'
  | 'degraded'
  | 'exhausted'
  | 'provider_withdrawn'
  | 'expired'
  | 'dead';

export interface OfferQuota {
  amount: number | null;
  unit: QuotaUnit;
  reset_cycle: ResetCycle;
  expires_at: string | null;
  rpm?: number | null;
  rpd?: number | null;
  tpd?: number | null;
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
  status: OfferVerificationStatus;
  evidence_url: string;
  checked_at: string;
  probe_http_status?: number | null;
  note?: string;
}

export interface OfferSwitchyardHint {
  provider_type: 'openai' | 'anthropic' | 'gemini';
  route_prefix: string;
  suggested_aliases?: string[];
  key_env_hint?: string;
}

export interface OfferRecord {
  offer_id: string;
  provider_id: string;
  provider_name: string;
  model_id: string;
  base_url: string;
  api_format: ApiFormat;
  quota: OfferQuota;
  eligibility: OfferEligibility;
  terms_risk: TermsRisk;
  terms_notes?: string;
  verification: OfferVerification;
  lifecycle_state: LifecycleState;
  lifecycle_reason?: string;
  lifecycle_updated_at?: string;
  claim_url: string;
  source_wool_ids?: string[];
  switchyard?: OfferSwitchyardHint;
}

export interface OfferRegistryDocument {
  schema_version: typeof OFFER_REGISTRY_SCHEMA_VERSION;
  generated_at: string;
  source: string;
  count: number;
  active_count?: number;
  verified_count?: number;
  providers_count: number;
  offers: OfferRecord[];
  retired_offers?: OfferRecord[];
}

export type LifecycleEventType =
  | 'exhausted'
  | 'provider_withdrawn'
  | 'identity_mismatch'
  | 'rate_limited'
  | 'expired'
  | 'recovered';

export interface OfferLifecycleEvent {
  provider_id: string;
  model_id: string;
  event: LifecycleEventType;
  observed_at: string;
  http_status?: number;
  reason: string;
}

export interface QuotaVendorEntry {
  id: string;
  name: string;
  homepage?: string;
  primaryUrl?: string;
  freeQuota?: string;
  validity?: string;
  preconditions?: string;
  promotions?: string;
  reviewed?: string;
}

export interface BuildOfferRegistryInput {
  quotas?: QuotaVendorEntry[];
  woolItems?: WoolItem[];
  probes?: EndpointProbeResult[];
  offerProbes?: OfferProbeRecord[];
  lifecycleEvents?: OfferLifecycleEvent[];
  previousOffers?: OfferRecord[];
  delistAfterDays?: number;
  nowIso?: string;
}

interface CoreOfferSeed {
  provider_id: string;
  provider_name: string;
  model_id: string;
  base_url: string;
  api_format: ApiFormat;
  quota: OfferQuota;
  eligibility: OfferEligibility;
  terms_risk: TermsRisk;
  terms_notes?: string;
  claim_url: string;
  evidence_url: string;
  probe_id?: string;
  switchyard: OfferSwitchyardHint;
}

/**
 * Curated machine-readable Offer Registry v0 seeds for core AI LLM providers.
 * `provider_id` slugs strictly align with `public/data/quotas.json` and
 * Switchyard's `curatedFreeVendors` (`go/internal/gateway/catalog_watch.go`).
 */
export const CORE_OFFER_SEEDS: CoreOfferSeed[] = [
  {
    provider_id: 'openrouter',
    provider_name: 'OpenRouter',
    model_id: 'deepseek/deepseek-r1:free',
    base_url: 'https://openrouter.ai/api/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 50,
      unit: 'requests',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 20,
      rpd: 50,
      summary: 'Daily free tier on :free endpoints (50 RPD without balance; higher with $10+ balance)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'OpenRouter account + API key (sk-or-)',
    },
    terms_risk: 'medium',
    terms_notes: 'Free-tier prompts/completions may be logged by upstream providers unless privacy settings restrict them.',
    claim_url: 'https://openrouter.ai/keys',
    evidence_url: 'https://openrouter.ai/api/v1/models',
    probe_id: 'probe-openrouter',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'openrouter',
      suggested_aliases: ['reasoning', 'free'],
      key_env_hint: 'OPENROUTER_API_KEY',
    },
  },
  {
    provider_id: 'openrouter',
    provider_name: 'OpenRouter',
    model_id: 'qwen/qwen3-coder:free',
    base_url: 'https://openrouter.ai/api/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 50,
      unit: 'requests',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 20,
      rpd: 50,
      summary: 'Daily free tier on :free endpoints',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'OpenRouter account + API key (sk-or-)',
    },
    terms_risk: 'medium',
    terms_notes: 'Upstream :free models rotate frequently; verify availability via pin probe.',
    claim_url: 'https://openrouter.ai/keys',
    evidence_url: 'https://openrouter.ai/api/v1/models',
    probe_id: 'probe-openrouter',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'openrouter',
      suggested_aliases: ['coding', 'free'],
      key_env_hint: 'OPENROUTER_API_KEY',
    },
  },
  {
    provider_id: 'groq',
    provider_name: 'Groq Cloud',
    model_id: 'llama-3.3-70b-versatile',
    base_url: 'https://api.groq.com/openai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 100000,
      unit: 'tokens',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 30,
      rpd: 1000,
      tpd: 100000,
      summary: 'Free developer tier with RPM/RPD/TPD limits',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Groq Console account (gsk_ key)',
    },
    terms_risk: 'low',
    claim_url: 'https://console.groq.com/keys',
    evidence_url: 'https://console.groq.com/docs/rate-limits',
    probe_id: 'probe-groq',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'groq',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'GROQ_API_KEY',
    },
  },
  {
    provider_id: 'groq',
    provider_name: 'Groq Cloud',
    model_id: 'qwen/qwen3-32b',
    base_url: 'https://api.groq.com/openai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 500000,
      unit: 'tokens',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 60,
      rpd: 1000,
      tpd: 500000,
      summary: 'Free developer tier with RPM/RPD/TPD limits',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Groq Console account (gsk_ key)',
    },
    terms_risk: 'low',
    claim_url: 'https://console.groq.com/keys',
    evidence_url: 'https://console.groq.com/docs/rate-limits',
    probe_id: 'probe-groq',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'groq',
      suggested_aliases: ['fast', 'coding'],
      key_env_hint: 'GROQ_API_KEY',
    },
  },
  {
    provider_id: 'cerebras',
    provider_name: 'Cerebras Inference',
    model_id: 'qwen-3-32b',
    base_url: 'https://api.cerebras.ai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 1000000,
      unit: 'tokens',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 30,
      tpd: 1000000,
      summary: 'Free inference tier (~1M tokens/day)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Cerebras Cloud account',
    },
    terms_risk: 'low',
    claim_url: 'https://cloud.cerebras.ai/',
    evidence_url: 'https://inference-docs.cerebras.ai/support/rate-limits',
    probe_id: 'probe-cerebras',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'cerebras',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'CEREBRAS_API_KEY',
    },
  },
  {
    provider_id: 'cerebras',
    provider_name: 'Cerebras Inference',
    model_id: 'gpt-oss-120b',
    base_url: 'https://api.cerebras.ai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 1000000,
      unit: 'tokens',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 30,
      tpd: 1000000,
      summary: 'Free inference tier (~1M tokens/day)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Cerebras Cloud account',
    },
    terms_risk: 'low',
    claim_url: 'https://cloud.cerebras.ai/',
    evidence_url: 'https://inference-docs.cerebras.ai/support/rate-limits',
    probe_id: 'probe-cerebras',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'cerebras',
      suggested_aliases: ['fast', 'reasoning'],
      key_env_hint: 'CEREBRAS_API_KEY',
    },
  },
  {
    provider_id: 'google_gemini',
    provider_name: 'Google Gemini (AI Studio)',
    model_id: 'gemini-2.5-flash',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    api_format: 'gemini_native',
    quota: {
      amount: 250,
      unit: 'requests',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 10,
      rpd: 250,
      summary: 'Google AI Studio free tier (OpenAI-compatible & native Gemini endpoints)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Google account via AI Studio (no billing required for free tier)',
    },
    terms_risk: 'medium',
    terms_notes: 'Free-tier AI Studio data may be used by Google to improve products; disable or use paid tier for confidential code.',
    claim_url: 'https://aistudio.google.com/apikey',
    evidence_url: 'https://ai.google.dev/gemini-api/docs/rate-limits',
    probe_id: 'probe-gemini',
    switchyard: {
      provider_type: 'gemini',
      route_prefix: 'gemini',
      suggested_aliases: ['fast', 'general'],
      key_env_hint: 'GEMINI_API_KEY',
    },
  },
  {
    provider_id: 'google_gemini',
    provider_name: 'Google Gemini (AI Studio)',
    model_id: 'gemma-3-27b-it',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    api_format: 'gemini_native',
    quota: {
      amount: 14400,
      unit: 'requests',
      reset_cycle: 'daily',
      expires_at: null,
      rpm: 30,
      rpd: 14400,
      summary: 'High-RPD free tier for Gemma open weights on AI Studio',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Google account via AI Studio',
    },
    terms_risk: 'medium',
    claim_url: 'https://aistudio.google.com/apikey',
    evidence_url: 'https://ai.google.dev/gemini-api/docs/rate-limits',
    probe_id: 'probe-gemini',
    switchyard: {
      provider_type: 'gemini',
      route_prefix: 'gemini',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'GEMINI_API_KEY',
    },
  },
  {
    provider_id: 'mistral',
    provider_name: 'Mistral AI',
    model_id: 'codestral-latest',
    base_url: 'https://api.mistral.ai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      rpm: 60,
      summary: 'Free Experiment plan tier (rate-limited, phone verification required)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      summary: 'Mistral Console account with phone verification on Experiment plan',
    },
    terms_risk: 'medium',
    terms_notes: 'Experiment plan opts in to data training unless upgraded to paid plan.',
    claim_url: 'https://console.mistral.ai/api-keys/',
    evidence_url: 'https://docs.mistral.ai/getting-started/models/models_overview/',
    probe_id: 'probe-mistral',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'mistral',
      suggested_aliases: ['coding', 'free'],
      key_env_hint: 'MISTRAL_API_KEY',
    },
  },
  {
    provider_id: 'mistral',
    provider_name: 'Mistral AI',
    model_id: 'mistral-small-latest',
    base_url: 'https://api.mistral.ai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      rpm: 60,
      summary: 'Free Experiment plan tier (rate-limited)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      summary: 'Mistral Console account with phone verification on Experiment plan',
    },
    terms_risk: 'medium',
    claim_url: 'https://console.mistral.ai/api-keys/',
    evidence_url: 'https://docs.mistral.ai/getting-started/models/models_overview/',
    probe_id: 'probe-mistral',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'mistral',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'MISTRAL_API_KEY',
    },
  },
  {
    provider_id: 'nvidia_nim',
    provider_name: 'NVIDIA NIM',
    model_id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    base_url: 'https://integrate.api.nvidia.com/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      rpm: 40,
      summary: 'NVIDIA Developer Program free API catalog prototyping tier',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      summary: 'NVIDIA Developer account (nvapi- key)',
    },
    terms_risk: 'low',
    claim_url: 'https://build.nvidia.com/',
    evidence_url: 'https://build.nvidia.com/explore/discover',
    probe_id: 'probe-nvidia',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'nvidia_nim',
      suggested_aliases: ['reasoning', 'free'],
      key_env_hint: 'NVIDIA_API_KEY',
    },
  },
  {
    provider_id: 'nvidia_nim',
    provider_name: 'NVIDIA NIM',
    model_id: 'google/gemma-3-12b-it',
    base_url: 'https://integrate.api.nvidia.com/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      rpm: 40,
      summary: 'NVIDIA Developer Program free API catalog prototyping tier',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      summary: 'NVIDIA Developer account (nvapi- key)',
    },
    terms_risk: 'low',
    claim_url: 'https://build.nvidia.com/',
    evidence_url: 'https://build.nvidia.com/explore/discover',
    probe_id: 'probe-nvidia',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'nvidia_nim',
      suggested_aliases: ['coding', 'free'],
      key_env_hint: 'NVIDIA_API_KEY',
    },
  },
  {
    provider_id: 'zhipu_glm',
    provider_name: '智谱 GLM',
    model_id: 'glm-4.7-flash',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'none',
      expires_at: null,
      summary: 'Long-term 0-cost Flash model + 20M signup token resource pack',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      regions: ['CN'],
      summary: 'BigModel account with real-name verification',
    },
    terms_risk: 'low',
    terms_notes: 'Flash models rotate versions periodically (deprecated IDs may auto-route or fail).',
    claim_url: 'https://bigmodel.cn/',
    evidence_url: 'https://bigmodel.cn/',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'zhipu_glm',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'ZHIPU_API_KEY',
    },
  },
  {
    provider_id: 'zhipu_glm',
    provider_name: '智谱 GLM',
    model_id: 'glm-4.6v-flash',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'none',
      expires_at: null,
      summary: 'Long-term 0-cost multimodal Flash model',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      regions: ['CN'],
      summary: 'BigModel account with real-name verification',
    },
    terms_risk: 'low',
    claim_url: 'https://bigmodel.cn/',
    evidence_url: 'https://bigmodel.cn/',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'zhipu_glm',
      suggested_aliases: ['vision', 'free'],
      key_env_hint: 'ZHIPU_API_KEY',
    },
  },
  {
    provider_id: 'siliconflow',
    provider_name: 'SiliconFlow 硅基流动',
    model_id: 'Qwen/Qwen2.5-7B-Instruct',
    base_url: 'https://api.siliconflow.cn/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      summary: 'Permanent free 7B-9B models + signup credits',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      regions: ['CN'],
      summary: 'SiliconFlow account',
    },
    terms_risk: 'low',
    claim_url: 'https://cloud.siliconflow.cn/account/ak',
    evidence_url: 'https://www.siliconflow.cn/',
    probe_id: 'probe-siliconflow',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'siliconflow',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'SILICONFLOW_API_KEY',
    },
  },
  {
    provider_id: 'siliconflow',
    provider_name: 'SiliconFlow 硅基流动',
    model_id: 'THUDM/glm-4-9b-chat',
    base_url: 'https://api.siliconflow.cn/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'unlimited_rate_limited',
      reset_cycle: 'per_minute',
      expires_at: null,
      summary: 'Permanent free 9B model',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      regions: ['CN'],
      summary: 'SiliconFlow account',
    },
    terms_risk: 'low',
    claim_url: 'https://cloud.siliconflow.cn/account/ak',
    evidence_url: 'https://www.siliconflow.cn/',
    probe_id: 'probe-siliconflow',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'siliconflow',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'SILICONFLOW_API_KEY',
    },
  },
  {
    provider_id: 'modelscope',
    provider_name: 'ModelScope 魔搭社区',
    model_id: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    base_url: 'https://api-inference.modelscope.cn/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 2000,
      unit: 'requests',
      reset_cycle: 'daily',
      expires_at: null,
      rpd: 2000,
      summary: 'Daily free API-Inference quota (subject to model availability & per-model caps)',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      regions: ['CN'],
      summary: 'ModelScope account linked with Aliyun',
    },
    terms_risk: 'medium',
    terms_notes: 'Hosted free inference models can be withdrawn without advance notice.',
    claim_url: 'https://modelscope.cn/my/myaccesstoken',
    evidence_url: 'https://modelscope.cn/docs/model-service/API-Inference/intro',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'modelscope',
      suggested_aliases: ['coding', 'free'],
      key_env_hint: 'MODELSCOPE_API_KEY',
    },
  },
  {
    provider_id: 'aliyun_qwen',
    provider_name: '通义千问 (阿里云百炼)',
    model_id: 'qwen-plus',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 1000000,
      unit: 'tokens',
      reset_cycle: 'one_time',
      expires_at: null,
      summary: '90-day new-user free quota per eligible model (Beijing region only)',
    },
    eligibility: {
      requires_real_name: true,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: true,
      regions: ['CN-beijing'],
      summary: 'Aliyun real-name verified new Model Studio activation; Beijing region only',
    },
    terms_risk: 'medium',
    terms_notes: 'Expires 90 days after activation; non-Beijing endpoints bill immediately.',
    claim_url: 'https://bailian.console.aliyun.com/',
    evidence_url: 'https://help.aliyun.com/zh/model-studio/new-free-quota',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'aliyun_qwen',
      suggested_aliases: ['general'],
      key_env_hint: 'DASHSCOPE_API_KEY',
    },
  },
  {
    provider_id: 'deepseek',
    provider_name: 'DeepSeek',
    model_id: 'deepseek-chat',
    base_url: 'https://api.deepseek.com/v1',
    api_format: 'openai_chat',
    quota: {
      amount: null,
      unit: 'rmb_credit',
      reset_cycle: 'none',
      expires_at: null,
      summary: 'Pay-as-you-go with off-peak 50% discount (no guaranteed public free grant)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: true,
      new_user_only: false,
      summary: 'DeepSeek Open Platform account',
    },
    terms_risk: 'low',
    claim_url: 'https://platform.deepseek.com/api_keys',
    evidence_url: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'deepseek',
      suggested_aliases: ['coding', 'general'],
      key_env_hint: 'DEEPSEEK_API_KEY',
    },
  },
  {
    provider_id: 'cloudflare_workers_ai',
    provider_name: 'Cloudflare Workers AI',
    model_id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    base_url: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 10000,
      unit: 'neurons',
      reset_cycle: 'daily',
      expires_at: null,
      summary: '10,000 free Neurons/day across Workers AI models',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Cloudflare account + Account ID + Workers AI API token',
    },
    terms_risk: 'low',
    terms_notes: 'Replace {account_id} in base_url with your Cloudflare Account ID in local Switchyard config.',
    claim_url: 'https://dash.cloudflare.com/',
    evidence_url: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'cloudflare',
      suggested_aliases: ['fast', 'free'],
      key_env_hint: 'CLOUDFLARE_API_TOKEN',
    },
  },
  {
    provider_id: 'huggingface',
    provider_name: 'Hugging Face Inference Providers',
    model_id: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    base_url: 'https://router.huggingface.co/v1',
    api_format: 'openai_chat',
    quota: {
      amount: 0.1,
      unit: 'usd_credit',
      reset_cycle: 'monthly',
      expires_at: null,
      summary: 'Monthly free serverless inference credits ($0.10/month free tier)',
    },
    eligibility: {
      requires_real_name: false,
      requires_credit_card: false,
      requires_phone: false,
      new_user_only: false,
      summary: 'Hugging Face account + fine-grained Inference token (hf_)',
    },
    terms_risk: 'low',
    claim_url: 'https://huggingface.co/settings/tokens',
    evidence_url: 'https://huggingface.co/docs/inference-providers/pricing',
    switchyard: {
      provider_type: 'openai',
      route_prefix: 'huggingface',
      suggested_aliases: ['coding', 'free'],
      key_env_hint: 'HF_TOKEN',
    },
  },
];

const VALID_API_FORMATS = new Set<ApiFormat>([
  'openai_chat',
  'openai_responses',
  'anthropic_messages',
  'gemini_native',
]);

const VALID_QUOTA_UNITS = new Set<QuotaUnit>([
  'tokens',
  'requests',
  'usd_credit',
  'rmb_credit',
  'neurons',
  'unlimited_rate_limited',
  'unknown',
]);

const VALID_RESET_CYCLES = new Set<ResetCycle>([
  'none',
  'one_time',
  'daily',
  'monthly',
  'per_minute',
  'rolling',
  'unknown',
]);

const VALID_TERMS_RISKS = new Set<TermsRisk>(['low', 'medium', 'high']);

const VALID_VERIFICATION_STATUSES = new Set<OfferVerificationStatus>([
  'verified',
  'endpoint_only',
  'unverified',
  'revoked',
]);

const VALID_LIFECYCLE_STATES = new Set<LifecycleState>([
  'active',
  'degraded',
  'exhausted',
  'provider_withdrawn',
  'expired',
  'dead',
]);

/** Patterns that must never appear in a public offers.json file. */
const SECRET_LEAK_RE =
  /\b(?:sk-[A-Za-z0-9_-]{20,}|sk-or-v1-[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|nvapi-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,})\b/;

export function makeOfferId(providerId: string, modelId: string): string {
  return `${providerId.trim().toLowerCase()}:${modelId.trim()}`;
}

/**
 * Extracts an OpenRouter model_id from a WoolItem produced by `src-openrouter-free`,
 * e.g. `https://openrouter.ai/prime-intellect/intellect-4:free` -> `prime-intellect/intellect-4:free`.
 */
export function extractOpenRouterModelId(item: WoolItem): string | null {
  if (item.sourceId !== 'src-openrouter-free') return null;
  const rawUrl = item.sourceUrl?.trim();
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (!u.hostname.endsWith('openrouter.ai')) return null;
    const slug = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
    if (!slug || !slug.includes('/')) return null;
    if (!slug.endsWith(':free')) return null;
    return slug;
  } catch {
    return null;
  }
}

function cleanMarkdown(text: string | undefined, maxLen = 220): string {
  if (!text) return '';
  const cleaned = text.replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function mapEventToLifecycleState(ev: LifecycleEventType): LifecycleState {
  switch (ev) {
    case 'exhausted':
      return 'exhausted';
    case 'provider_withdrawn':
      return 'provider_withdrawn';
    case 'identity_mismatch':
      return 'dead';
    case 'expired':
      return 'expired';
    case 'rate_limited':
      return 'degraded';
    case 'recovered':
      return 'active';
  }
}

/**
 * Builds an OfferRegistryDocument (schema v0.1) from WoolRadar's quotas, wool items,
 * live endpoint probes, and optional previous offers snapshot (preserving non-active
 * lifecycle states recorded by Switchyard death writeback).
 */
export function buildOfferRegistry(input: BuildOfferRegistryInput): OfferRegistryDocument {
  const nowIso = input.nowIso || new Date().toISOString();
  const quotasById = new Map<string, QuotaVendorEntry>();
  for (const v of input.quotas ?? []) {
    if (v && typeof v.id === 'string' && v.id.trim()) {
      quotasById.set(v.id.trim(), v);
    }
  }

  const probesById = new Map<string, EndpointProbeResult>();
  for (const p of input.probes ?? []) {
    if (p && typeof p.id === 'string') {
      probesById.set(p.id, p);
    }
  }

  const prevById = new Map<string, OfferRecord>();
  for (const prev of input.previousOffers ?? []) {
    if (prev && typeof prev.offer_id === 'string') {
      prevById.set(prev.offer_id, prev);
    }
  }

  const offersById = new Map<string, OfferRecord>();

  // 1. Seed curated core providers enriched with quotas.json & probes.json
  for (const seed of CORE_OFFER_SEEDS) {
    const offerId = makeOfferId(seed.provider_id, seed.model_id);
    const vendor = quotasById.get(seed.provider_id);
    const probe = seed.probe_id ? probesById.get(seed.probe_id) : undefined;
    const prev = prevById.get(offerId);

    const verificationStatus: OfferVerificationStatus =
      probe && probe.status === 'online' ? 'endpoint_only' : 'unverified';

    const checkedAt = probe?.checkedAt || (vendor?.reviewed ? `${vendor.reviewed}T00:00:00.000Z` : nowIso);
    const evidenceUrl = vendor?.primaryUrl || seed.evidence_url;

    const quotaSummary = vendor?.freeQuota
      ? `${seed.quota.summary} | ${cleanMarkdown(vendor.freeQuota, 160)}`
      : seed.quota.summary;

    const eligibilitySummary = vendor?.preconditions
      ? cleanMarkdown(vendor.preconditions, 160)
      : seed.eligibility.summary;

    const record: OfferRecord = {
      offer_id: offerId,
      provider_id: seed.provider_id,
      provider_name: vendor?.name || seed.provider_name,
      model_id: seed.model_id,
      base_url: seed.base_url,
      api_format: seed.api_format,
      quota: {
        ...seed.quota,
        summary: quotaSummary,
      },
      eligibility: {
        ...seed.eligibility,
        summary: eligibilitySummary,
      },
      terms_risk: seed.terms_risk,
      ...(seed.terms_notes ? { terms_notes: seed.terms_notes } : {}),
      verification: {
        status: verificationStatus,
        evidence_url: evidenceUrl,
        checked_at: checkedAt,
        probe_http_status: probe?.httpStatus ?? null,
        note: probe?.note || (vendor?.reviewed ? `Reviewed ${vendor.reviewed}` : undefined),
      },
      lifecycle_state: prev && prev.lifecycle_state !== 'active' ? prev.lifecycle_state : 'active',
      ...(prev?.lifecycle_reason ? { lifecycle_reason: prev.lifecycle_reason } : {}),
      ...(prev?.lifecycle_updated_at ? { lifecycle_updated_at: prev.lifecycle_updated_at } : {}),
      claim_url: seed.claim_url,
      switchyard: { ...seed.switchyard },
    };

    offersById.set(offerId, record);
  }

  // 2. Dynamically append live OpenRouter :free models discovered in wool.json
  const orProbe = probesById.get('probe-openrouter');
  for (const item of input.woolItems ?? []) {
    const modelId = extractOpenRouterModelId(item);
    if (!modelId) continue;
    const offerId = makeOfferId('openrouter', modelId);
    const existing = offersById.get(offerId);
    if (existing) {
      const ids = new Set(existing.source_wool_ids ?? []);
      ids.add(item.id);
      existing.source_wool_ids = [...ids];
      continue;
    }

    const prev = prevById.get(offerId);
    const isRevoked = item.direction === 'negative';
    const record: OfferRecord = {
      offer_id: offerId,
      provider_id: 'openrouter',
      provider_name: 'OpenRouter',
      model_id: modelId,
      base_url: 'https://openrouter.ai/api/v1',
      api_format: 'openai_chat',
      quota: {
        amount: 50,
        unit: 'requests',
        reset_cycle: 'daily',
        expires_at: item.expiresAt ?? null,
        rpm: 20,
        rpd: 50,
        summary: cleanMarkdown(item.reward || item.title, 180),
      },
      eligibility: {
        requires_real_name: false,
        requires_credit_card: false,
        requires_phone: false,
        new_user_only: false,
        summary: cleanMarkdown(item.condition || 'OpenRouter account + API key', 160),
      },
      terms_risk: 'medium',
      terms_notes: 'Auto-discovered from OpenRouter /api/v1/models zero-cost catalog.',
      verification: {
        status: isRevoked
          ? 'revoked'
          : orProbe?.status === 'online'
            ? 'endpoint_only'
            : 'unverified',
        evidence_url: item.sourceUrl || 'https://openrouter.ai/api/v1/models',
        checked_at: item.updatedAt || orProbe?.checkedAt || nowIso,
        probe_http_status: orProbe?.httpStatus ?? null,
        note: item.verificationNote || orProbe?.note,
      },
      lifecycle_state: isRevoked
        ? 'provider_withdrawn'
        : prev && prev.lifecycle_state !== 'active'
          ? prev.lifecycle_state
          : 'active',
      ...(prev?.lifecycle_reason ? { lifecycle_reason: prev.lifecycle_reason } : {}),
      ...(prev?.lifecycle_updated_at ? { lifecycle_updated_at: prev.lifecycle_updated_at } : {}),
      claim_url: 'https://openrouter.ai/keys',
      source_wool_ids: [item.id],
      switchyard: {
        provider_type: 'openai',
        route_prefix: 'openrouter',
        suggested_aliases: ['free'],
        key_env_hint: 'OPENROUTER_API_KEY',
      },
    };
    offersById.set(offerId, record);
  }

  // 3. Apply live offer probe results (catalog verification + key-pinned inference & identity check)
  for (const probeRec of input.offerProbes ?? []) {
    if (!probeRec || typeof probeRec.offer_id !== 'string') continue;
    const offer = offersById.get(probeRec.offer_id);
    if (!offer) continue;

    offer.verification = {
      ...offer.verification,
      checked_at: probeRec.probed_at || nowIso,
      ...(probeRec.http_status !== null ? { probe_http_status: probeRec.http_status } : {}),
      note: probeRec.reason || offer.verification.note,
    };

    if (probeRec.inference_ok === true && probeRec.identity_ok !== false) {
      offer.verification.status = 'verified';
      offer.lifecycle_state = 'active';
      delete offer.lifecycle_reason;
      offer.lifecycle_updated_at = probeRec.probed_at || nowIso;
    } else if (probeRec.suggested_state) {
      offer.lifecycle_state = probeRec.suggested_state;
      offer.lifecycle_reason = probeRec.reason;
      offer.lifecycle_updated_at = probeRec.probed_at || nowIso;
      if (probeRec.suggested_state === 'dead' || probeRec.suggested_state === 'provider_withdrawn') {
        offer.verification.status = 'revoked';
      }
    } else if (probeRec.catalog_present === true && offer.verification.status === 'unverified') {
      offer.verification.status = 'endpoint_only';
    }
  }

  // 4. Replay persisted lifecycle events (Switchyard death/recovery writebacks) in chronological order
  let assembled: OfferRegistryDocument = {
    schema_version: OFFER_REGISTRY_SCHEMA_VERSION,
    generated_at: nowIso,
    source: 'WoolRadar Offer Registry (quotas.json + wool.json + probes.json + offer-probes.json)',
    count: offersById.size,
    providers_count: 0,
    offers: sortOffersByLifecycle([...offersById.values()]),
  };

  if (input.lifecycleEvents && input.lifecycleEvents.length > 0) {
    const orderedEvents = [...input.lifecycleEvents].sort((a, b) =>
      String(a.observed_at || '').localeCompare(String(b.observed_at || ''))
    );
    for (const ev of orderedEvents) {
      const applied = applyLifecycleEvent(assembled, ev);
      if (applied.updated) {
        assembled = applied.doc;
      }
    }
  }

  // 5. Auto-delist offers that have been dead/provider_withdrawn longer than delistAfterDays
  const delistAfterDays = input.delistAfterDays ?? 7;
  const nowMs = Date.parse(nowIso);
  const delistWindowMs = delistAfterDays * 24 * 60 * 60 * 1000;
  const publishedOffers: OfferRecord[] = [];
  const retiredOffers: OfferRecord[] = [];

  for (const offer of sortOffersByLifecycle(assembled.offers)) {
    const isTerminal =
      offer.lifecycle_state === 'dead' || offer.lifecycle_state === 'provider_withdrawn';
    const updatedMs = offer.lifecycle_updated_at ? Date.parse(offer.lifecycle_updated_at) : NaN;
    if (
      isTerminal &&
      delistAfterDays >= 0 &&
      Number.isFinite(nowMs) &&
      Number.isFinite(updatedMs) &&
      nowMs - updatedMs >= delistWindowMs
    ) {
      retiredOffers.push(offer);
    } else {
      publishedOffers.push(offer);
    }
  }

  const uniqueProviders = new Set(publishedOffers.map((o) => o.provider_id));
  const activeCount = publishedOffers.filter((o) => o.lifecycle_state === 'active').length;
  const verifiedCount = publishedOffers.filter((o) => o.verification.status === 'verified').length;

  return {
    schema_version: OFFER_REGISTRY_SCHEMA_VERSION,
    generated_at: nowIso,
    source: 'WoolRadar Offer Registry (quotas.json + wool.json + probes.json + offer-probes.json)',
    count: publishedOffers.length,
    active_count: activeCount,
    verified_count: verifiedCount,
    providers_count: uniqueProviders.size,
    offers: publishedOffers,
    ...(retiredOffers.length > 0 ? { retired_offers: retiredOffers } : {}),
  };
}

/**
 * Applies a Switchyard lifecycle/death feedback event to an OfferRegistryDocument.
 * Matches by exact `provider_id` + `model_id` (case-insensitive on provider_id).
 */

export const LIFECYCLE_RANK_PRIORITY: Record<LifecycleState, number> = {
  active: 0,
  degraded: 1,
  exhausted: 2,
  expired: 3,
  provider_withdrawn: 4,
  dead: 5,
};

export function sortOffersByLifecycle(offers: OfferRecord[]): OfferRecord[] {
  return [...offers].sort((a, b) => {
    const rankDiff =
      (LIFECYCLE_RANK_PRIORITY[a.lifecycle_state] ?? 99) -
      (LIFECYCLE_RANK_PRIORITY[b.lifecycle_state] ?? 99);
    if (rankDiff !== 0) return rankDiff;
    if (a.provider_id !== b.provider_id) return a.provider_id.localeCompare(b.provider_id);
    return a.model_id.localeCompare(b.model_id);
  });
}

const VALID_LIFECYCLE_EVENT_TYPES = new Set<LifecycleEventType>([
  'exhausted',
  'provider_withdrawn',
  'identity_mismatch',
  'rate_limited',
  'expired',
  'recovered',
]);

export function validateLifecycleEvent(
  raw: unknown
): { valid: true; event: OfferLifecycleEvent } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Payload must be a JSON object' };
  }
  const obj = raw as Record<string, unknown>;
  const provider_id = typeof obj.provider_id === 'string' ? obj.provider_id.trim().toLowerCase() : '';
  const model_id = typeof obj.model_id === 'string' ? obj.model_id.trim() : '';
  const event = typeof obj.event === 'string' ? (obj.event.trim() as LifecycleEventType) : ('' as LifecycleEventType);
  const reason = typeof obj.reason === 'string' ? obj.reason.trim() : '';
  const observed_at =
    typeof obj.observed_at === 'string' && obj.observed_at.trim()
      ? obj.observed_at.trim()
      : new Date().toISOString();
  const http_status =
    typeof obj.http_status === 'number' && Number.isFinite(obj.http_status)
      ? Math.trunc(obj.http_status)
      : undefined;

  if (!provider_id) return { valid: false, error: 'provider_id is required' };
  if (!model_id) return { valid: false, error: 'model_id is required' };
  if (!VALID_LIFECYCLE_EVENT_TYPES.has(event)) {
    return { valid: false, error: `invalid event: ${String(obj.event)}` };
  }
  if (!reason) return { valid: false, error: 'reason is required' };
  if (SECRET_LEAK_RE.test(reason)) {
    return { valid: false, error: 'reason contains potential secret/API key material' };
  }

  return {
    valid: true,
    event: {
      provider_id,
      model_id,
      event,
      observed_at,
      ...(http_status !== undefined ? { http_status } : {}),
      reason,
    },
  };
}

export function applyLifecycleEvent(
  doc: OfferRegistryDocument,
  ev: OfferLifecycleEvent
): { doc: OfferRegistryDocument; updated: boolean; matchedOfferIds: string[] } {
  const targetProvider = ev.provider_id.trim().toLowerCase();
  const targetModel = ev.model_id.trim();
  const nextState = mapEventToLifecycleState(ev.event);
  const matchedOfferIds: string[] = [];

  const nextOffers = doc.offers.map((offer) => {
    if (offer.provider_id.toLowerCase() !== targetProvider || offer.model_id !== targetModel) {
      return offer;
    }
    matchedOfferIds.push(offer.offer_id);
    return {
      ...offer,
      lifecycle_state: nextState,
      lifecycle_reason: ev.reason,
      lifecycle_updated_at: ev.observed_at,
      verification: {
        ...offer.verification,
        status:
          nextState === 'provider_withdrawn' || nextState === 'dead'
            ? ('revoked' as const)
            : offer.verification.status,
        checked_at: ev.observed_at,
        ...(typeof ev.http_status === 'number' ? { probe_http_status: ev.http_status } : {}),
        note: ev.reason,
      },
    };
  });

  if (matchedOfferIds.length === 0) {
    return { doc, updated: false, matchedOfferIds };
  }

  return {
    doc: {
      ...doc,
      generated_at: ev.observed_at,
      offers: sortOffersByLifecycle(nextOffers),
    },
    updated: true,
    matchedOfferIds,
  };
}

/**
 * Strict schema v0.1 validator for OfferRegistryDocument.
 * Also guards against accidental API key / secret leakage in published offers.json.
 */
export function validateOfferRegistry(doc: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object') {
    return { valid: false, errors: ['Root document must be an object'] };
  }

  const rawJson = JSON.stringify(doc);
  if (SECRET_LEAK_RE.test(rawJson)) {
    errors.push('Detected potential API key / secret material in offers document');
  }

  const d = doc as Partial<OfferRegistryDocument>;
  if (d.schema_version !== OFFER_REGISTRY_SCHEMA_VERSION) {
    errors.push(`schema_version must be "${OFFER_REGISTRY_SCHEMA_VERSION}"`);
  }
  if (!d.generated_at || typeof d.generated_at !== 'string') {
    errors.push('generated_at must be a non-empty ISO string');
  }
  if (!Array.isArray(d.offers)) {
    errors.push('offers must be an array');
    return { valid: false, errors };
  }
  if (d.count !== d.offers.length) {
    errors.push(`count (${String(d.count)}) does not match offers.length (${d.offers.length})`);
  }

  const seenOfferIds = new Set<string>();
  for (let i = 0; i < d.offers.length; i++) {
    const o = d.offers[i] as Partial<OfferRecord>;
    const prefix = `offers[${i}]`;
    if (!o || typeof o !== 'object') {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    if (!o.offer_id || typeof o.offer_id !== 'string') {
      errors.push(`${prefix}.offer_id is required`);
    } else if (seenOfferIds.has(o.offer_id)) {
      errors.push(`${prefix}.offer_id duplicate: ${o.offer_id}`);
    } else {
      seenOfferIds.add(o.offer_id);
    }

    if (!o.provider_id || !/^[a-z0-9_]+$/.test(o.provider_id)) {
      errors.push(`${prefix}.provider_id must be a lowercase snake_case slug`);
    }
    if (!o.model_id || typeof o.model_id !== 'string') {
      errors.push(`${prefix}.model_id is required`);
    }
    if (!o.base_url || !/^https:\/\/\S+$/.test(o.base_url)) {
      errors.push(`${prefix}.base_url must be an https:// URL`);
    }
    if (!o.api_format || !VALID_API_FORMATS.has(o.api_format)) {
      errors.push(`${prefix}.api_format invalid: ${String(o.api_format)}`);
    }
    if (o.switchyard?.provider_type === 'gemini') {
      if (o.api_format !== 'gemini_native') {
        errors.push(`${prefix}: switchyard.provider_type "gemini" requires api_format "gemini_native"`);
      }
      if (typeof o.base_url === 'string' && o.base_url.includes('/openai')) {
        errors.push(`${prefix}: switchyard.provider_type "gemini" base_url must not use /openai compat path`);
      }
    }
    if (o.switchyard?.provider_type === 'openai' && o.api_format !== 'openai_chat') {
      errors.push(`${prefix}: switchyard.provider_type "openai" requires api_format "openai_chat"`);
    }
    if (!o.terms_risk || !VALID_TERMS_RISKS.has(o.terms_risk)) {
      errors.push(`${prefix}.terms_risk invalid: ${String(o.terms_risk)}`);
    }
    if (!o.lifecycle_state || !VALID_LIFECYCLE_STATES.has(o.lifecycle_state)) {
      errors.push(`${prefix}.lifecycle_state invalid: ${String(o.lifecycle_state)}`);
    }
    if (!o.claim_url || !/^https:\/\/\S+$/.test(o.claim_url)) {
      errors.push(`${prefix}.claim_url must be an https:// URL`);
    }

    if (!o.quota || typeof o.quota !== 'object') {
      errors.push(`${prefix}.quota is required`);
    } else {
      if (!VALID_QUOTA_UNITS.has(o.quota.unit)) {
        errors.push(`${prefix}.quota.unit invalid: ${String(o.quota.unit)}`);
      }
      if (!VALID_RESET_CYCLES.has(o.quota.reset_cycle)) {
        errors.push(`${prefix}.quota.reset_cycle invalid: ${String(o.quota.reset_cycle)}`);
      }
      if (o.quota.amount !== null && (typeof o.quota.amount !== 'number' || !Number.isFinite(o.quota.amount))) {
        errors.push(`${prefix}.quota.amount must be a finite number or null`);
      }
    }

    if (!o.eligibility || typeof o.eligibility !== 'object') {
      errors.push(`${prefix}.eligibility is required`);
    }

    if (!o.verification || typeof o.verification !== 'object') {
      errors.push(`${prefix}.verification is required`);
    } else {
      if (!VALID_VERIFICATION_STATUSES.has(o.verification.status)) {
        errors.push(`${prefix}.verification.status invalid: ${String(o.verification.status)}`);
      }
      if (!o.verification.evidence_url || !/^https?:\/\/\S+$/.test(o.verification.evidence_url)) {
        errors.push(`${prefix}.verification.evidence_url must be a valid URL`);
      }
      if (!o.verification.checked_at) {
        errors.push(`${prefix}.verification.checked_at is required`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
