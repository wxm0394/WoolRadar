/**
 * WoolRadar → Fleet Management 联动桥接器
 *
 * 支持将 WoolRadar 中的高优免费 API、算力或数字福利一键入库到自托管的
 * `fleet-management` 控制面 (`/api/v1/resources`)，随后可在 PVE 面板直接双向同步至 Notion。
 */

import type { WoolItem } from './woolData';

export const FLEET_CONFIG_STORAGE_KEY = 'woolradar_fleet_config_v1';
export const DEFAULT_FLEET_SERVER_URL = '';

export interface FleetBridgeConfig {
  serverUrl: string;
  adminKey: string;
}

export interface FleetResourcePayload {
  name: string;
  category: string;
  status: string;
  quota: string;
  note: string;
  link: string;
}

export interface FleetPushResult {
  ok: boolean;
  mode: 'http' | 'curl_fallback';
  id?: string;
  curlCommand: string;
  message: string;
}

export function loadFleetConfig(
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): FleetBridgeConfig {
  if (!storage) {
    return { serverUrl: DEFAULT_FLEET_SERVER_URL, adminKey: '' };
  }
  try {
    const raw = storage.getItem(FLEET_CONFIG_STORAGE_KEY);
    if (!raw) return { serverUrl: DEFAULT_FLEET_SERVER_URL, adminKey: '' };
    const parsed = JSON.parse(raw) as Partial<FleetBridgeConfig>;
    return {
      serverUrl: (parsed.serverUrl || DEFAULT_FLEET_SERVER_URL).trim().replace(/\/+$/, ''),
      adminKey: (parsed.adminKey || '').trim(),
    };
  } catch {
    return { serverUrl: DEFAULT_FLEET_SERVER_URL, adminKey: '' };
  }
}

export function saveFleetConfig(
  config: FleetBridgeConfig,
  storage: Pick<Storage, 'setItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): FleetBridgeConfig {
  const normalized: FleetBridgeConfig = {
    serverUrl: (config.serverUrl || DEFAULT_FLEET_SERVER_URL).trim().replace(/\/+$/, ''),
    adminKey: (config.adminKey || '').trim(),
  };
  if (storage) {
    try {
      storage.setItem(FLEET_CONFIG_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

/** 将 WoolItem 映射为 fleet-management 的 `/api/v1/resources` 入库格式。 */
export function mapWoolItemToFleetResource(item: WoolItem): FleetResourcePayload {
  const vendorPrefix =
    item.sourceName && item.sourceName !== '未知厂商' && !item.title.startsWith(item.sourceName)
      ? `${item.sourceName} · `
      : '';
  const rawName = `${vendorPrefix}${item.title.replace(/^额度变化\s*·\s*/, '')}`.trim();
  const name = rawName.length > 64 ? `${rawName.slice(0, 61)}...` : rawName;

  const category =
    item.category === 'AI 与大模型'
      ? 'Tokens·API'
      : item.category === '云服务与算力'
      ? '云电脑'
      : item.category === '开发工具与 SaaS'
      ? '开发工具'
      : '数字福利';

  const quota = (item.reward || item.estimatedValue || '免费层/限时福利').slice(0, 60);
  const noteParts: string[] = [];
  if (item.condition) noteParts.push(item.condition);
  if (item.promoCode) noteParts.push(`兑换码: ${item.promoCode}`);
  noteParts.push(`[WoolRadar ${item.verificationStatus}]`);

  return {
    name,
    category,
    status: '待领',
    quota,
    note: noteParts.join(' · ').slice(0, 180),
    link: item.sourceUrl || '',
  };
}

/** 生成一键入库到 PVE Fleet Management 的 cURL 命令（用于 HTTPS GitHub Pages 跨 HTTP 内网回退）。 */
export function buildFleetCurlCommand(
  payload: FleetResourcePayload,
  config: FleetBridgeConfig
): string {
  const baseUrl = (config.serverUrl || DEFAULT_FLEET_SERVER_URL).replace(/\/+$/, '');
  const keyHeader = config.adminKey ? ` -H "X-Admin-Key: ${config.adminKey}"` : '';
  const bodyJson = JSON.stringify(payload).replace(/'/g, "'\\''");
  return `curl -fsSL -X POST "${baseUrl}/api/v1/resources" -H "Content-Type: application/json"${keyHeader} -d '${bodyJson}'`;
}

/**
 * 尝试直接通过 HTTP POST 推送至 PVE `fleet-management` (`/api/v1/resources`)；
 * 若浏览器因 HTTPS->HTTP Mixed Content 拦截或内网不可达，自动生成 cURL 命令供一键粘贴。
 */
export async function pushWoolItemToFleet(
  item: WoolItem,
  config: FleetBridgeConfig
): Promise<FleetPushResult> {
  const payload = mapWoolItemToFleetResource(item);
  const curlCommand = buildFleetCurlCommand(payload, config);
  const baseUrl = (config.serverUrl || DEFAULT_FLEET_SERVER_URL).replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      ok: false,
      mode: 'curl_fallback',
      curlCommand: '',
      message: '请先配置 Fleet Management 服务端地址',
    };
  }

  try {
    const res = await fetch(`${baseUrl}/api/v1/resources`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.adminKey ? { 'X-Admin-Key': config.adminKey } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return {
        ok: false,
        mode: 'curl_fallback',
        curlCommand,
        message: `PVE Fleet 返回 HTTP ${res.status}（已复制 cURL 命令到剪贴板）`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { id?: string };
    return {
      ok: true,
      mode: 'http',
      id: data.id,
      curlCommand,
      message: `已直接入库 PVE Fleet 台账 (${baseUrl})`,
    };
  } catch {
    return {
      ok: false,
      mode: 'curl_fallback',
      curlCommand,
      message: `浏览器受 HTTPS 混合内容限制，已复制 PVE 入库 cURL 命令`,
    };
  }
}
