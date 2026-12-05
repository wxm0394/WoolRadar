/**
 * 福利情报富化引擎（移植自 wxm0394/freebie-radar 与 wxm0394/PerkRadar）：
 * 1. obtain 获取方式六级正交隔离（freebie-radar/src/server/enrich/obtain.ts）
 * 2. 兑换码/邀请码凭据抽取（freebie-radar/src/server/enrich/codes.ts）
 * 3. 前置否定语境感知的价格与真免费判定（freebie-radar/src/server/enrich/pricing.ts）
 * 4. 正负竞争信号打分与二手拼车帖拦截（PerkRadar/src/lib/classify.ts）
 */

import type { ClaimMethod, WoolCategory } from './woolData';

export type ObtainMode = 'free' | 'conditional' | 'lottery' | 'trial' | 'promo' | 'paid';

export const OBTAIN_LABEL: Record<ObtainMode, string> = {
  free: '直接白嫖',
  conditional: '有条件',
  lottery: '抽奖',
  trial: '试用/限时',
  promo: '推广/钩子',
  paid: '需付费',
};

export const OBTAIN_HINT: Record<ObtainMode, string> = {
  free: '点开就能领，不需要发帖、邀请、抽签或充值解锁',
  conditional: '要回帖、盖楼、转发、邀请或实名绑卡才能拿',
  lottery: '抽名额/开奖，不一定轮到你',
  trial: '免费试用 N 天或首月免费，到期可能扣费',
  promo: '本质是商家推广付费服务或需充值才解锁的引流钩子',
  paid: '要实付钱才拿得到',
};

export const CLEAN_OBTAIN: ObtainMode[] = ['free'];

/**
 * 判定获取方式（优先级：抽奖 > 推广/充值钩子 > 试用 > 有条件 > 直接白嫖）。
 * 移植自 freebie-radar/src/server/enrich/obtain.ts。
 */
export const REVOKED_FREE_RE =
  /(?:取消|撤销|停止|终止|暂停|关闭|下线)(?:了|掉|原有|所有|其|的|提供|供应|开放|使用|支持|现有|原先|此前|全部|\s){0,4}(?:免费(?:额度|层|服务|试用|使用|访问)?|白嫖|限免|福利)|不再(?:提供|开放|支持|有|享受)?\s*(?:免费|白嫖|限免)|(?:免费(?:额度|层|服务|试用)|白嫖|限免)(?:已|已经)?\s*(?:取消|撤销|停止|结束|到期|下线|不再提供)|免费\s*(?:已|已经|被)\s*(?:取消|撤销|停止|结束|到期|下线)|free\s+(?:tier|credits?|quota|access|plan)\s+(?:(?:has|is|was)\s+)?(?:been\s+)?(?:cancelled|canceled|ended|discontinued|removed)/i;

export const PIRATED_BUILD_RE =
  /(?:绿色版|修改版|精简版|破解版|直装解锁(?:高级版|专业版|VIP)?|解锁专业版|捐赠专业版|免激活绿色|去广告修改版)/i;

export const SOLD_OUT_TITLE_RE =
  /(?:[（(【\[]\s*(?:已无|已领完|已结束|已失效|名额已满|已空|已截止)[^）)】\]]*[）)】\]]|(?<!未)(?:已领完|名额已满|已抢完|已售罄))/i;

export const CONSUMER_WARNING_RE =
  /陷阱|骗局|诈骗|杀猪盘|乱扣费|维权|投诉|跑路|暴雷|警惕|曝光|被坑/;

export function guessObtain(title: string, summary = ''): ObtainMode {
  const t = `${title} ${summary}`;
  if (REVOKED_FREE_RE.test(t)) {
    return 'paid';
  }

  if (/抽奖|抽\s*\d+\s*(?:份|个|名|位)|抽取|随机送|开奖|中奖|摇号|锦鲤|抽\s*\d+|名额有限.*抽|抽名额/.test(t)) {
    return 'lottery';
  }
  if (
    /招募|代理|加盟|官方旗舰|我们的服务|自营|软广|推广位|商务合作|招商|诚招|带货|优惠码.*分成|充值(?:后)?才(?:能|可)?用|首充送/.test(
      t
    )
  ) {
    return 'promo';
  }
  if (
    /试用|免费体验\s*\d+\s*天|首月免费|首月\s*\d|体验期|试用期|免费体验卡|7\s*天免费|14\s*天免费|30\s*天免费|\b(?:free\s+trial|demo\s+(?:is\s+)?(?:now\s+)?available)\b|(?:\bfree\b.*\bdemo\b|\bdemo\b.*\bfree\b)/i.test(
      t
    )
  ) {
    return 'trial';
  }
  const condText = t.replace(
    /(?:无需|无须|不用|不必|不需要|免)\s*(?:(?:注册(?:账号|账户)?|验证(?:邮箱|手机(?:号)?|短信)|绑定(?:手机(?:号)?|邮箱|信用卡|银行卡)|绑卡|实名|登录|充值|下单|关注)(?:\s*(?:或|和|及|并|、)\s*)?)+/gi,
    ' '
  );
  if (
    /回帖|盖楼|转发|关注.*领取|邀请|拉新|实名|绑卡|绑定信用卡|下单|首单|充值|发帖|评论.*领取|签到.*领|分享.*得|教育邮箱|学生认证|开源维护者|验证邮箱|邮箱验证|验证手机|绑定手机/.test(
      condText
    )
  ) {
    return 'conditional';
  }
  if (/(?:需付费|付费订阅|按量计费|六折|七折|八折|九折|\$\d+\/(?:月|年))/.test(t) && !/免费|赠送|赠金/.test(t)) {
    return 'paid';
  }
  return 'free';
}

/** 将 ObtainMode 与文本特征映射为 WoolRadar 标准 ClaimMethod。 */
export function obtainToClaimMethod(
  obtain: ObtainMode,
  text: string,
  hasPromoCode = false
): ClaimMethod {
  if (hasPromoCode || /兑换码|激活码|优惠码|邀请码|口令/.test(text)) {
    return '兑换码激活';
  }
  if (/教育邮箱|学生|高校|开源|GitHub\s*Education|edu/i.test(text)) {
    return '教育/开源资质';
  }
  if (obtain === 'lottery') {
    return '受邀抽签';
  }
  if (obtain === 'conditional') {
    return /实名|认证|绑卡|注册/.test(text) ? '注册认证' : '任务达标';
  }
  if (obtain === 'trial' || obtain === 'promo') {
    return '注册认证';
  }
  return '直接领取';
}

// ── 凭据抽取（移植自 freebie-radar/src/server/enrich/codes.ts） ──────
const EXPLICIT_CODE_RE =
  /(?:邀请码|兑换码|激活码|优惠码|注册码|礼品码|口令|promo\s*code|invite\s*code|code)[\s:：是]{0,4}([A-Za-z0-9][A-Za-z0-9_-]{3,39})/gi;
const DASHED_CODE_RE = /\b([A-Z0-9]{4}(?:-[A-Z0-9]{4}){2,5})\b/g;
const LONG_UPPER_CODE_RE = /\b([A-Z0-9]{10,40})\b/g;
const URLISH_CODE_RE = /^(?:https?|www|linux|topic|app|store|game)/i;
const CODE_STOP_WORDS = new Set([
  'FREE', 'WINNER', 'HTTP', 'HTTPS', 'HTML', 'NULL', 'TRUE', 'FALSE', 'LOGIN', 'REGISTER',
  'STEAM', 'EPIC', 'GAMES', 'GIVEAWAY', 'BONUS', 'COUPON', 'WELCOME', 'SUPPORT', 'ACCOUNT',
  'DOWNLOAD', 'PASSWORD', 'USERNAME', 'VERIFY', 'PLEASE', 'THANKS', 'UPDATE', 'VERSION',
]);

function isPlausibleCode(code: string): boolean {
  if (code.length < 4 || code.length > 40) return false;
  if (CODE_STOP_WORDS.has(code.toUpperCase())) return false;
  if (URLISH_CODE_RE.test(code)) return false;
  if (/^\d+$/.test(code)) return false;
  if (!/[A-Za-z]/.test(code)) return false;
  return true;
}

/** 从标题与正文中抽取去重后的兑换码/邀请码（最多 limit 个）。 */
export function extractCodes(
  title: string,
  content?: string | null,
  limit = 6
): string[] {
  const text = `${title} ${content ?? ''}`;
  const found: string[] = [];
  const push = (c: string | undefined) => {
    const v = (c ?? '').trim().replace(/[.,;:)]}"']+$/, '');
    if (isPlausibleCode(v) && !found.includes(v)) found.push(v);
  };

  for (const m of text.matchAll(EXPLICIT_CODE_RE)) push(m[1]);
  for (const m of text.matchAll(DASHED_CODE_RE)) push(m[1]);
  for (const m of text.matchAll(LONG_UPPER_CODE_RE)) push(m[1]);

  return found.slice(0, limit);
}

// ── 价格与假免费判定（移植自 freebie-radar/src/server/enrich/pricing.ts） ──
export interface PriceInfo {
  priceRmb: number | null;
  currency: 'CNY' | 'USD' | null;
  isFree: boolean;
  /** 抽取出的福利估值（如 $5 或 ¥15），供 estimatedValue / estimatedValueRmb 使用 */
  rewardValueRmb: number | null;
  rewardDisplay: string | null;
}

const USD_TO_CNY = 7.2;
const FREE_RE =
  /免费|白嫖|(?:^|[^\d.])0(?:\.0+)?\s*元|零元|限免|白送|白给|免单|不要钱|免费领|报名领|免费送|每天送|每日送|\bfree(?:bie)?\b/i;
const FAKE_FREE_RE =
  /\bfree\s+(?:shipping|delivery|returns?|pickup|update)\b|免运费|免邮|包邮|免费更新|免费升级/gi;

const PRICE_PATTERNS: Array<{ re: RegExp; currency: 'CNY' | 'USD' }> = [
  { re: /[¥￥]\s*(\d+(?:\.\d+)?)/g, currency: 'CNY' },
  { re: /(?:最低|仅需|只需|只要|低至|原价\s*)?\s*(\d+(?:\.\d+)?)\s*元\s*(?:起|购|入手|到手|拿下|带走)/g, currency: 'CNY' },
  { re: /(?:最低|仅需|只需|只要|低至)\s*(\d+(?:\.\d+)?)\s*元/g, currency: 'CNY' },
  { re: /\$\s*(\d+(?:\.\d+)?)/g, currency: 'USD' },
];

const NEGATIVE_PRICE_CONTEXT =
  /省|贵|涨|降|价值|原价|满|返|抵|券|优惠|股价|市值|卖掉|售价为|售价约|收入|亏|送|赠|抽|奖|赢|领取|获得|累计|最高/;

const REWARD_VALUE_PATTERNS: Array<{ re: RegExp; currency: 'CNY' | 'USD'; multiplier?: number }> = [
  { re: /(?:送|赠|赠送|获赠|价值|额度|credits?)[^$\d¥￥]{0,12}\$\s*(\d+(?:\.\d+)?)\s*([Kk])?/i, currency: 'USD' },
  { re: /\$\s*(\d+(?:\.\d+)?)\s*([Kk])?\s*(?:免费额度|额度|赠金|credits?|bonus|trial)/i, currency: 'USD' },
  { re: /(?:送|赠|赠送|获赠|价值)[^$\d¥￥]{0,10}(\d+(?:\.\d+)?)\s*(?:元|RMB|人民币)(?:代金券|额度|赠金|红包)?/i, currency: 'CNY' },
];

export function extractPrice(title: string, summary?: string | null): PriceInfo {
  const text = `${title} ${summary ?? ''}`;
  const strippedTitle = title.replace(FAKE_FREE_RE, ' ');
  const revoked = REVOKED_FREE_RE.test(text);
  const isFree = !revoked && FREE_RE.test(strippedTitle);

  let bestPrice: { value: number; currency: 'CNY' | 'USD' } | null = null;
  for (const { re, currency } of PRICE_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const raw = Number(m[1]);
      if (!Number.isFinite(raw) || raw <= 0 || raw > 1_000_000) continue;
      const before = text.slice(Math.max(0, m.index - 8), m.index);
      const beforeEn = text.slice(Math.max(0, m.index - 36), m.index);
      const isEnNeg =
        /(?:original(?:\s+price)?|normally|worth|valued\s+at|(?:retail|regular)(?:\s+price)?|value\s*(?:of|:)?)\s*$/i.test(
          beforeEn
        ) ||
        /^(?:[$￥¥]\s*)?\d+(?:\.\d+)?\s*(?:美元|USD)?\s*(?:价值|\bvalue\b|\bworth\b)/i.test(
          text.slice(m.index, m.index + 60)
        );
      if (NEGATIVE_PRICE_CONTEXT.test(before) || isEnNeg) continue;
      const cny = currency === 'USD' ? raw * USD_TO_CNY : raw;
      if (!bestPrice || cny < bestPrice.value) bestPrice = { value: cny, currency };
    }
  }

  let rewardValueRmb: number | null = null;
  let rewardDisplay: string | null = null;
  for (const { re, currency } of REWARD_VALUE_PATTERNS) {
    const m = text.match(re);
    if (m) {
      let amount = Number(m[1]);
      const isK = Boolean(m[2]);
      if (isK) amount *= 1000;
      if (Number.isFinite(amount) && amount > 0) {
        rewardValueRmb = Math.round(currency === 'USD' ? amount * USD_TO_CNY : amount);
        rewardDisplay = currency === 'USD' ? `$${m[1]}${isK ? 'K' : ''}` : `¥${m[1]}`;
        break;
      }
    }
  }

  if (isFree) {
    return {
      priceRmb: 0,
      currency: bestPrice?.currency ?? 'CNY',
      isFree: true,
      rewardValueRmb,
      rewardDisplay,
    };
  }
  return {
    priceRmb: bestPrice ? Math.round(bestPrice.value * 100) / 100 : null,
    currency: bestPrice?.currency ?? null,
    isFree: false,
    rewardValueRmb,
    rewardDisplay,
  };
}

// ── 正负竞争信号分类器（移植自 PerkRadar/src/lib/classify.ts） ──────
export interface SignalClassification {
  woolCategory: WoolCategory;
  contentType: 'deal' | 'discussion' | 'uncertain';
  confidence: 'high' | 'medium' | 'low';
  score: number;
}

const STRONG_DEAL_RE =
  /限免|免费领|免费层|免费额度|优惠[码券]|折扣码|兑换码|代金券|大促|促销|特价|降价|打折|爆降|折扣|永免|白嫖|秒杀|立减|满减|返现|返利|半价|史低|新低|羊毛|薅|红包|福利|赠送|赠金|买一送一|首月|黑五|双十一|双\s*11|(?:^|[^\d.])\d(?:\.\d)?\s*折|[0零]\s*元(?:购|领|撸|体验|试用)|\bfree\s+(?:tier|credits?|quota|trial)\b/i;

const MEDIUM_DEAL_RE =
  /免费|优惠|(?:注册|新人|新用户|评论|留言|实名)[^，。,.!！]{0,8}送|送[^，。,.!！]{0,10}(?:额度|会员|流量|时长|积分|余额|token)|体验额度|低至|\d+\s*%\s*off|\bcredits?\b/i;

const REQUEST_NOISE_RE =
  /(?:^|[\s【\[])(?:收|求)(?:购|助|一个|一下|个)?(?:[A-Za-z0-9._-]{0,16}|团队|管理员|家庭|企业|共享|朋友|个人|学生|开发者|机场)?[\s:：]*(?:优惠码|会员|账号|主机|路由器|套餐|商品|上车|自建)/;

const TRADE_NOISE_RE =
  /(?:^|[【\[])\s*(?:出|收)\s*(?:[】\]]|\s|\d|个|一|台|张|几)|(?:^|[\s+＋【\[])\d+(?:\.\d+)?\s*(?:元|块|刀|[rRuU¥$])?\s*(?:出|收)(?![现来去入到集藏获录费益购])|清机出|(?:总价|打包|溢价|原价|平价|折价)\s*\d*\s*(?:元|刀|[rRuU])?\s*(?:出|收)|车找人|人找车|拼车|合租|出闲置|闲鱼|咸鱼|有偿转让/;

const QUESTION_NOISE_RE =
  /有没有|有无|是否|请问|能不能|可不可以|为什么|为啥|怎么|如何|有什么|什么价|是啥|哪里有|哪个好|吗\s*[?？]|吗\s*$/;

/** 根据标题与来源推断 WoolRadar 六大分类及竞争信号得分。 */
export function classifySignals(title: string, summary = '', sourceId = ''): SignalClassification {
  const full = `${title} ${summary}`;
  const strong = STRONG_DEAL_RE.test(full);
  const medium = MEDIUM_DEAL_RE.test(full);
  const hardNoise =
    /求购|收购|求助/.test(title) ||
    REQUEST_NOISE_RE.test(title) ||
    PIRATED_BUILD_RE.test(title) ||
    SOLD_OUT_TITLE_RE.test(title) ||
    CONSUMER_WARNING_RE.test(title);
  const trade = TRADE_NOISE_RE.test(title);
  const editorial = /闲聊|讨论|评测|测评|避雷|吐槽|预测/.test(title);
  const question = QUESTION_NOISE_RE.test(title);

  const score =
    (strong ? 5 : medium ? 3 : 2) -
    (hardNoise ? 10 : 0) -
    (trade ? 6 : 0) -
    (editorial ? 5 : 0) -
    (question ? 4 : 0) -
    (/[?？]/.test(title) && !strong ? 1 : 0);

  let woolCategory: WoolCategory = 'AI 与大模型';
  if (/银行|信用卡|立减金|云闪付|支付宝|微信支付|数字人民币|数币|京东支付|返现卡|visa|mastercard/i.test(full)) {
    woolCategory = '支付与银行卡券';
  } else if (/外卖|美团|饿了么|打车|滴滴|瑞幸|星巴克|麦当劳|肯德基|电影票|话费|流量卡|快递/i.test(full)) {
    woolCategory = '电商与生活福利';
  } else if (
    sourceId === 'epic' ||
    /\b(?:epic|steam|gog|spotify|netflix|youtube\s*premium|apple\s*music|bilibili|大会员|爱奇艺|腾讯视频|喜加一)\b/i.test(
      full
    )
  ) {
    woolCategory = '数字会员与影音';
  } else if (
    /\b(?:vps|云服务器|轻量应用服务器|gpu|算力|容器|对象存储|cdn|cloudflare|aws|gcp|azure|oracle\s*cloud|digitalocean|fly\.io|hetzner|vercel|supabase)\b/i.test(
      full
    ) &&
    !/\b(?:llm|gpt|claude|gemini|deepseek|qwen|kimi|glm|大模型|token)\b/i.test(full)
  ) {
    woolCategory = '云服务与算力';
  } else if (
    /\b(?:jetbrains|github\s*education|cursor|copilot|notion|figma|1password|raycast|cleanmymac|appinn|小众软件|异次元|ide|域名)\b/i.test(
      full
    ) &&
    !/\b(?:llm|gpt|claude|gemini|deepseek|qwen|kimi|glm|大模型|token)\b/i.test(full)
  ) {
    woolCategory = '开发工具与 SaaS';
  }

  const contentType =
    score >= 2 ? 'deal' : hardNoise || trade || editorial || question ? 'discussion' : 'uncertain';

  return {
    woolCategory,
    contentType,
    confidence: score >= 5 ? 'high' : score >= 2 ? 'medium' : 'low',
    score,
  };
}
