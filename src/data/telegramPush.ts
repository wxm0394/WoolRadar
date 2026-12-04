/**
 * 真实 Telegram Bot 增量推送与测试投递引擎
 *
 * 支持在 VPS 全栈模式下：
 * 1. 根据用户的 PushSettingsConfig 过滤出符合条件且尚未推送过的新羊毛；
 * 2. 格式化为带获取门槛徽标、优惠码、端点延迟和直达链接的 HTML 消息；
 * 3. 调用 Telegram Bot API (`sendMessage`) 实时推送到用户的频道或私聊。
 */

import {
  getDeadlineState,
  getItemExpiresAt,
  type PushSettingsConfig,
  type WoolItem,
} from './woolData';
import { guessObtain, OBTAIN_LABEL } from './enrich';

export interface TelegramBotConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
  /** 每次后台抓取发现新羊毛时自动推送 */
  autoPushNew: boolean;
  /** 站点外网访问地址（例如 http://fr2.switched.cloud:26777） */
  siteUrl?: string;
}

export interface TelegramSendResult {
  ok: boolean;
  messageId?: number;
  error?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 掩码显示 Bot Token，避免在前端 API 响应中明文暴露完整 Token。 */
export function maskBotToken(token: string): string {
  const trimmed = (token || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

/** 按用户的 PushSettingsConfig 筛选出符合推送条件且未推送过的有效条目。 */
export function filterItemsForTelegramPush(
  items: WoolItem[],
  settings: PushSettingsConfig,
  nowIso: string,
  alreadyPushedIds: Set<string> = new Set()
): WoolItem[] {
  if (!settings.enabled) return [];

  return items.filter((item) => {
    if (alreadyPushedIds.has(item.id)) return false;
    const st = getDeadlineState(getItemExpiresAt(item), nowIso);
    if (st === 'expired') return false;
    if (!settings.subscribedCategories.includes(item.category)) return false;
    if (settings.onlyVerified && item.verificationStatus !== '官方已核验') return false;
    if (
      !settings.onlyVerified &&
      !settings.includeCommunityClues &&
      item.verificationStatus !== '官方已核验'
    ) {
      return false;
    }
    if (settings.mode === 'urgent_only' && st !== 'expiring_soon') return false;
    if (
      typeof settings.minEstimatedValueRmb === 'number' &&
      settings.minEstimatedValueRmb > 0 &&
      (item.estimatedValueRmb ?? 0) < settings.minEstimatedValueRmb
    ) {
      return false;
    }
    return true;
  });
}

/** 将一批 WoolItem 格式化为 Telegram HTML 消息。 */
export function formatTelegramHtmlDigest(
  items: WoolItem[],
  options: {
    heading?: string;
    siteUrl?: string;
    maxItems?: number;
  } = {}
): string {
  const heading = options.heading || '📡 <b>WoolRadar 羊毛雷达 · 实时情报推送</b>';
  const maxItems = options.maxItems ?? 6;
  const slice = items.slice(0, maxItems);

  if (slice.length === 0) {
    return `${heading}\n\n当前暂无命中过滤规则的新增情报。`;
  }

  const lines: string[] = [heading, ''];

  slice.forEach((item, idx) => {
    const mode = item.obtainMode ?? guessObtain(item.title, item.reward || item.condition || '');
    const modeLabel = OBTAIN_LABEL[mode] || '直领';
    const verifyIcon =
      item.verificationStatus === '官方已核验'
        ? '✅'
        : item.verificationStatus === '社区线索'
        ? '⚡'
        : '❔';

    lines.push(
      `${idx + 1}. ${verifyIcon} <b>[${escapeHtml(modeLabel)}]</b> ${escapeHtml(item.title)}`
    );
    if (item.reward && item.reward !== item.title) {
      lines.push(`   🎁 <b>可得</b>：${escapeHtml(item.reward.slice(0, 80))}`);
    }
    if (item.promoCode) {
      lines.push(`   🔑 <b>兑换码</b>：<code>${escapeHtml(item.promoCode)}</code>`);
    }
    if (item.sourceUrl) {
      lines.push(
        `   🔗 <a href="${escapeHtml(item.sourceUrl)}">${escapeHtml(item.sourceName || '直达链接')}</a>`
      );
    }
    lines.push('');
  });

  if (items.length > maxItems) {
    lines.push(`<i>…其余 ${items.length - maxItems} 条请打开雷达看板查看</i>`);
  }
  if (options.siteUrl) {
    lines.push(`🌐 <a href="${escapeHtml(options.siteUrl)}">打开 WoolRadar 实时看板</a>`);
  }

  return lines.join('\n').trim();
}

/** 调用 Telegram Bot API 发送 HTML 格式消息。 */
export async function sendTelegramHtmlMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<TelegramSendResult> {
  const cleanToken = (botToken || '').trim();
  const cleanChatId = (chatId || '').trim();
  if (!cleanToken || !cleanChatId) {
    return { ok: false, error: 'Bot Token 或 Chat ID 不能为空' };
  }

  const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (compatible; Google-Agent; +https://developers.google.com/crawling/docs/crawlers-fetchers/google-agent)',
      },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.description || `Telegram HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      messageId: data.result?.message_id,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
