import { useState, useMemo, useEffect } from 'react';
import {
  Flame,
  ShieldCheck,
  Bookmark,
  Trash2,
  Copy,
  Check,
  RotateCcw,
  PauseCircle,
  PlayCircle,
  Zap,
  Activity,
  AlertTriangle,
  ChevronDown,
} from 'lucide-react';
import {
  getDefaultBookmarkIds,
  DEFAULT_PUSH_SETTINGS,
  filterAndSortWoolItems,
  expandBilingualQueryTerms,
  getDeadlineState,
  getItemExpiresAt,
  WoolCategory,
  ClaimMethod,
  DeadlineFilter,
  VerificationStatus,
  SourceChannel,
  PushSettingsConfig,
  WoolItem,
} from './data/woolData';
import { formatShanghaiDateTime } from './data/shanghaiTime';
import { clusterWoolItems } from './data/dedup';
import { computeHotWordTrends } from './data/hotTrends';
import {
  loadPersonalState,
  savePersonalState,
  toggleClaimedId,
  mergePersonalState,
  fetchRemotePersonalState,
  pushRemotePersonalState,
  type VpsTelegramMeta,
} from './data/personalStorage';
import {
  matchProbeForWoolItem,
  probeBrowserCorsTargets,
  type EndpointProbeResult,
} from './data/liveProbe';
import {
  loadFleetConfig,
  saveFleetConfig,
  pushWoolItemToFleet,
  type FleetBridgeConfig,
} from './data/fleetBridge';

interface QuotasDirectoryVendorItem {
  id: string;
  name: string;
  homepage: string;
  primaryUrl: string;
  freeQuota: string;
  validity: string;
  preconditions?: string;
  promotions?: string;
  reviewed?: string;
}
import { useWools } from './hooks/useWools';
import { TopNav, ActiveTab } from './components/TopNav';
import { FilterBar } from './components/FilterBar';
import { WoolCard } from './components/WoolCard';
import { TelegramDigestView } from './components/TelegramDigestView';
import { SourcesStatusView } from './components/SourcesStatusView';
import { PushSettingsView } from './components/PushSettingsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { copyToClipboard } from './utils/clipboard';

/** 收藏条目从来源消失时的兜底过期时间 */
const FALLBACK_EXPIRED_AT = '2000-01-01T00:00:00+08:00';

export default function App() {
  // Theme state (default to dark mode or saved preference)
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('woolradar_theme');
      return saved ? saved === 'dark' : false;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('woolradar_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  // Active Navigation Tab
  const [activeTab, setActiveTab] = useState<ActiveTab>('today');

  // 唯一数据入口：列表、来源状态和每分钟时间刷新
  const {
    items: allItems,
    channels: sourceChannels,
    nowIso,
    paused,
    pause,
    resume,
    trigger,
    markViewed,
    getFreshMarks,
    source,
  } = useWools();

  // Bookmarks & Claimed State (migrated with PerkRadar personalStorage)
  const [bookmarkIds, setBookmarkIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('woolradar_bookmarks');
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return getDefaultBookmarkIds();
  });

  const [claimedIds, setClaimedIds] = useState<string[]>(() => {
    try {
      return loadPersonalState(localStorage).claimed;
    } catch {
      return [];
    }
  });

  const [hideClaimed, setHideClaimed] = useState<boolean>(false);
  const [vpsConnected, setVpsConnected] = useState<boolean>(false);
  const [vpsRefreshing, setVpsRefreshing] = useState<boolean>(false);
  const [vpsTelegramMeta, setVpsTelegramMeta] = useState<VpsTelegramMeta | null>(null);
  const [probeResults, setProbeResults] = useState<EndpointProbeResult[]>([]);
  const [todaySubView, setTodaySubView] = useState<'deals' | 'quotas' | 'news'>('deals');
  const [quotasDirectory, setQuotasDirectory] = useState<QuotasDirectoryVendorItem[]>([]);
  const [newsFeedItems, setNewsFeedItems] = useState<WoolItem[]>([]);
  const [fleetConfig, setFleetConfig] = useState<FleetBridgeConfig>(() => loadFleetConfig());
  const [fleetToast, setFleetToast] = useState<string | null>(null);

  // 收藏快照：条目过期或从来源消失后，收藏页仍可展示
  const [bookmarkSnapshots, setBookmarkSnapshots] = useState<Record<string, WoolItem>>(() => {
    try {
      const raw = localStorage.getItem('woolradar_bookmark_snapshots');
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return {};
  });

  useEffect(() => {
    try {
      localStorage.setItem('woolradar_bookmarks', JSON.stringify(bookmarkIds));
    } catch {
      // ignore
    }
  }, [bookmarkIds]);

  useEffect(() => {
    setBookmarkSnapshots((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of allItems) {
        if (!bookmarkIds.includes(item.id)) continue;
        if (JSON.stringify(next[item.id]) !== JSON.stringify(item)) {
          next[item.id] = item;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [allItems, bookmarkIds]);

  useEffect(() => {
    try {
      localStorage.setItem('woolradar_bookmark_snapshots', JSON.stringify(bookmarkSnapshots));
    } catch {
      // ignore
    }
  }, [bookmarkSnapshots]);

  useEffect(() => {
    try {
      savePersonalState(localStorage, { claimed: claimedIds, favorites: bookmarkIds });
    } catch {
      // ignore
    }
  }, [claimedIds, bookmarkIds]);

  // 自动探测 VPS 全栈后端 (/api/state 与 /api/probe)，静态 GitHub Pages 下自动回退至纯本地模式
  useEffect(() => {
    let cancelled = false;
    fetchRemotePersonalState('./api/state').then((remote) => {
      if (cancelled || !remote) return;
      setVpsConnected(true);
      if (remote.telegram) setVpsTelegramMeta(remote.telegram);
      const merged = mergePersonalState(
        { claimed: claimedIds, favorites: bookmarkIds },
        remote
      );
      setClaimedIds(merged.claimed);
      setBookmarkIds(merged.favorites);
      if (remote.pushSettings) {
        setPushSettings(remote.pushSettings);
      }
    });
    fetch('./api/probe', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (data) => {
        if (!cancelled && data && Array.isArray(data.results) && data.results.length > 0) {
          setProbeResults(data.results);
          return;
        }
        // 静态 GitHub Pages 回退：加载 ./data/probes.json 快照并叠加浏览器端 CORS 实时测速
        const snap = await fetch('./data/probes.json', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        const snapList: EndpointProbeResult[] = Array.isArray(snap?.results) ? snap.results : [];
        if (!cancelled && snapList.length > 0) {
          setProbeResults(snapList);
        }
        const corsUpdated = await probeBrowserCorsTargets(snapList).catch(() => snapList);
        if (!cancelled && corsUpdated.length > 0) {
          setProbeResults(corsUpdated);
        }
      })
      .catch(() => {
        // ignore on static Pages
      });

    fetch('./data/quotas.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.vendors)) {
          setQuotasDirectory(data.vendors);
        }
      })
      .catch(() => {});

    fetch('./data/news.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.items)) {
          setNewsFeedItems(data.items);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleBookmark = (id: string) => {
    setBookmarkIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev];
      if (vpsConnected) {
        void pushRemotePersonalState({
          claimed: claimedIds,
          favorites: next,
          exactOverride: true,
        } as any);
      }
      return next;
    });
  };

  const handleToggleClaimed = (id: string) => {
    setClaimedIds((prev) => {
      const next = toggleClaimedId(prev, id);
      if (vpsConnected) {
        void pushRemotePersonalState({
          claimed: next,
          favorites: bookmarkIds,
          exactOverride: true,
        } as any);
      }
      return next;
    });
  };

  const handleVpsMultiRefresh = async () => {
    setVpsRefreshing(true);
    try {
      const res = await fetch('./api/refresh', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          probes?: EndpointProbeResult[];
        };
        if (Array.isArray(data.probes)) {
          setProbeResults(data.probes);
          return;
        }
      }
      // 静态 GitHub Pages 回退：执行浏览器端 CORS 实时端点测速
      const corsUpdated = await probeBrowserCorsTargets(probeResults);
      if (corsUpdated.length > 0) {
        setProbeResults(corsUpdated);
      }
    } catch {
      const corsUpdated = await probeBrowserCorsTargets(probeResults).catch(() => probeResults);
      if (corsUpdated.length > 0) {
        setProbeResults(corsUpdated);
      }
    } finally {
      trigger();
      setVpsRefreshing(false);
    }
  };

  const handlePushToFleet = async (item: WoolItem) => {
    const result = await pushWoolItemToFleet(item, fleetConfig);
    if (!result.ok) {
      await copyToClipboard(result.curlCommand);
    }
    setFleetToast(result.message);
    setTimeout(() => setFleetToast(null), 4000);
  };

  // 来源通道状态来自 useWools（已从 sources.json 加载）
  const channels = sourceChannels;

  // Push Settings State
  const [pushSettings, setPushSettings] = useState<PushSettingsConfig>(() => {
    try {
      const saved = localStorage.getItem('woolradar_push_settings');
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return DEFAULT_PUSH_SETTINGS;
  });

  const handleSavePushSettings = (next: PushSettingsConfig) => {
    setPushSettings(next);
    try {
      localStorage.setItem('woolradar_push_settings', JSON.stringify(next));
    } catch {
      // ignore
    }
    if (vpsConnected) {
      void pushRemotePersonalState({ pushSettings: next });
    }
  };

  const handleSaveTelegramConfig = async (cfg: {
    enabled: boolean;
    botToken: string;
    chatId: string;
    autoPushNew: boolean;
    siteUrl: string;
  }) => {
    const updated = await pushRemotePersonalState({ telegram: cfg });
    if (updated?.telegram) {
      setVpsTelegramMeta(updated.telegram);
    }
  };

  // Filter States for "今日羊毛"
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<WoolCategory | '全部'>('全部');
  const [claimMethod, setClaimMethod] = useState<ClaimMethod | '全部'>('全部');
  const [deadlineFilter, setDeadlineFilter] = useState<DeadlineFilter>('全部');
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatus | '全部'>('全部');
  const [sourceIdFilter, setSourceIdFilter] = useState<string | '全部'>('全部');
  const [sortBy, setSortBy] = useState<'recommended' | 'value_desc' | 'deadline_asc' | 'latest'>(
    'recommended'
  );
  const [clueCollapsed, setClueCollapsed] = useState(false);

  const handleResetFilters = () => {
    setSearchQuery('');
    setCategory('全部');
    setClaimMethod('全部');
    setDeadlineFilter('全部');
    setVerificationStatus('全部');
    setSourceIdFilter('全部');
    setSortBy('recommended');
  };

  const itemsWithProbes = useMemo(
    () =>
      allItems.map((item) => {
        const liveProbe = matchProbeForWoolItem(item, probeResults);
        return liveProbe ? { ...item, liveProbe } : item;
      }),
    [allItems, probeResults]
  );

  const deduplicatedItems = useMemo(
    () => clusterWoolItems(itemsWithProbes),
    [itemsWithProbes]
  );

  const hotTrends = useMemo(
    () => computeHotWordTrends(deduplicatedItems, nowIso, 72, 6),
    [deduplicatedItems, nowIso]
  );

  const allFilteredItems = useMemo(
    () =>
      filterAndSortWoolItems(
        deduplicatedItems,
        {
          searchQuery,
          category,
          claimMethod,
          deadlineFilter,
          verificationStatus,
          sourceId: sourceIdFilter,
          sortBy,
        },
        nowIso
      ).filter((item) => (hideClaimed ? !claimedIds.includes(item.id) : true)),
    [
      deduplicatedItems,
      nowIso,
      searchQuery,
      category,
      claimMethod,
      deadlineFilter,
      verificationStatus,
      sourceIdFilter,
      sortBy,
      hideClaimed,
      claimedIds,
    ]
  );

  // 主列表仅显示官方已核验
  const verifiedItems = allFilteredItems.filter(
    (i) => i.verificationStatus === '官方已核验'
  );

  // 线索分区：非官方已核验（社区线索 + 未核验），默认展开避免首屏空白
  const clueItems = allFilteredItems.filter(
    (i) => i.verificationStatus !== '官方已核验'
  );

  const filteredQuotasDirectory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return quotasDirectory;
    const terms = expandBilingualQueryTerms(q, allItems);
    return quotasDirectory.filter((v) => {
      const hay = `${v.name} ${v.freeQuota} ${v.validity} ${v.preconditions || ''} ${v.promotions || ''}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
  }, [quotasDirectory, searchQuery, allItems]);

  const filteredNewsItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return newsFeedItems;
    const terms = expandBilingualQueryTerms(q, newsFeedItems);
    return newsFeedItems.filter((n) => {
      const hay = `${n.title} ${n.reward || ''} ${n.condition || ''} ${n.sourceName || ''}`.toLowerCase();
      return terms.some((t) => hay.includes(t));
    });
  }, [newsFeedItems, searchQuery]);

  // Summary metrics（按当前时间实时计算；与列表/总数同口径，基于去重后条目）
  const expiringSoonItems = useMemo(
    () =>
      deduplicatedItems.filter(
        (i) => getDeadlineState(getItemExpiresAt(i), nowIso) === 'expiring_soon'
      ),
    [deduplicatedItems, nowIso]
  );

  const officialVerifiedActiveItems = useMemo(
    () =>
      deduplicatedItems.filter(
        (i) =>
          i.verificationStatus === '官方已核验' &&
          getDeadlineState(getItemExpiresAt(i), nowIso) !== 'expired'
      ),
    [deduplicatedItems, nowIso]
  );

  const activeSourceObj = useMemo(
    () =>
      sourceIdFilter === '全部'
        ? null
        : channels.find((c) => c.id === sourceIdFilter) || null,
    [channels, sourceIdFilter]
  );

  // Bookmarked items list（含已过期/已消失条目的快照兜底）
  const bookmarkedItems = useMemo(
    () =>
      bookmarkIds
        .map((id) => {
          const live = allItems.find((item) => item.id === id);
          if (live) return live;
          const snapshot = bookmarkSnapshots[id];
          if (!snapshot) return null;
          return {
            ...snapshot,
            expiresAt: FALLBACK_EXPIRED_AT,
            deadline: FALLBACK_EXPIRED_AT,
          };
        })
        .filter((item): item is WoolItem => Boolean(item)),
    [bookmarkIds, allItems, bookmarkSnapshots]
  );

  const [copiedBookmarks, setCopiedBookmarks] = useState(false);

  const handleCopyBookmarksList = async () => {
    const text = bookmarkedItems
      .map(
        (item, idx) =>
          `${idx + 1}. [${item.verificationStatus}] ${item.title} — 可得: ${item.reward}`
      )
      .join('\n');
    const result = await copyToClipboard(text);
    if (!result.success) {
      console.warn('剪贴板复制失败：', result.error);
    }
    setCopiedBookmarks(true);
    setTimeout(() => setCopiedBookmarks(false), 2000);
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-20 md:pb-12 transition-colors">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        bookmarkCount={bookmarkedItems.length}
        expiringCount={expiringSoonItems.length}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
      />

      <main className="max-w-[1360px] mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {fleetToast && (
          <div
            role="status"
            className="fixed bottom-5 right-5 z-50 rounded-xl border border-indigo-500/40 bg-slate-900/95 text-white px-4 py-2.5 text-xs font-semibold shadow-2xl"
          >
            ⚡ {fleetToast}
          </div>
        )}
        {/* 数据来源状态条：显示当前数据源、最后同步时间与抓取失败原因 */}
        {source.kind === 'real' && (
          <section
            className="flex flex-wrap items-center gap-2 gap-x-3 rounded-xl border px-3 py-2 text-xs"
          >
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              数据来源：
            </span>
            <span
              className={`font-mono text-sm ${
                source.real?.ok
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-700 dark:text-rose-400'
              }`}
            >
              {source.name}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              |
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              最后同步：
              <span className="font-mono tabular-nums">
                {source.real?.lastSyncAt ? formatShanghaiDateTime(source.real.lastSyncAt) : '—'}
              </span>
            </span>
            {source.loading && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  |
                </span>
                <span className="text-amber-600 dark:text-amber-400 font-semibold animate-pulse">
                  抓取中…
                </span>
              </>
            )}
            {source.real?.error && !source.real?.ok && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  |
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                  抓取失败：{source.real.error}
                </span>
              </>
            )}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {(vpsConnected || probeResults.length > 0) && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 font-mono text-[11px] font-semibold">
                  🟢 {vpsConnected ? 'VPS 云同步 & 实时探测' : '端点存活测速'} ({probeResults.filter((p) => p.status === 'online').length}/{probeResults.length || 8} 存活)
                </span>
              )}
              <button
                type="button"
                onClick={handleVpsMultiRefresh}
                disabled={vpsRefreshing || source.loading}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold text-xs transition-colors cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{vpsRefreshing ? '5 源并发采集中…' : '立即多源刷新'}</span>
              </button>
            </div>
          </section>
        )}
        {/* TAB 1: 今日羊毛 */}
        {activeTab === 'today' && (
          <>
            {/* 紧凑统计条：首屏只占一行 */}
            <section
              aria-label="今日情报态势概览"
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 text-xs"
            >
              <button
                type="button"
                onClick={() =>
                  setDeadlineFilter(deadlineFilter === '即将到期' ? '全部' : '即将到期')
                }
                className={`inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer ${
                  deadlineFilter === '即将到期'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400'
                }`}
              >
                <Flame className="w-3.5 h-3.5" />
                <span>72h 内到期</span>
                <strong className="font-mono tabular-nums">{expiringSoonItems.length}</strong>
              </button>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>

              <button
                type="button"
                onClick={() =>
                  setVerificationStatus(
                    verificationStatus === '官方已核验' ? '全部' : '官方已核验'
                  )
                }
                className={`inline-flex items-center gap-1.5 font-semibold transition-colors cursor-pointer ${
                  verificationStatus === '官方已核验'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>官方已核验</span>
                <strong className="font-mono tabular-nums">
                  {officialVerifiedActiveItems.length}
                </strong>
              </button>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>

              <button
                type="button"
                onClick={() => setActiveTab('sources')}
                className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition-colors cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>来源数量</span>
                <strong className="font-mono tabular-nums">
                  {channels.length}
                </strong>
              </button>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>

              <span className="text-slate-500 dark:text-slate-400">
                共 <strong className="font-mono tabular-nums">{deduplicatedItems.length}</strong> 条
              </span>

              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>

              <button
                type="button"
                onClick={() => setHideClaimed((prev) => !prev)}
                className={`inline-flex items-center gap-1 font-medium transition-colors cursor-pointer ${
                  hideClaimed
                    ? 'text-teal-600 dark:text-teal-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>{hideClaimed ? '已隐藏已领' : '隐藏已领'}</span>
                <strong className="font-mono tabular-nums">({claimedIds.length})</strong>
              </button>

              {hotTrends.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">|</span>
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-400 dark:text-slate-500">热词:</span>
                    {hotTrends.map((t) => (
                      <button
                        key={t.word}
                        type="button"
                        onClick={() =>
                          setSearchQuery(searchQuery === t.word ? '' : t.word)
                        }
                        className={`px-1.5 py-0.5 rounded font-mono text-[11px] transition-colors cursor-pointer ${
                          searchQuery === t.word
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {t.word}
                        {t.delta > 0 && (
                          <span className="ml-0.5 text-emerald-600 dark:text-emerald-400">
                            +{t.delta}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {source.kind === 'mock' && (
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      paused
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        paused ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    {paused ? '模拟已暂停' : '模拟运行中'}
                  </span>

                  <button
                    type="button"
                    onClick={paused ? resume : pause}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  >
                    {paused ? (
                      <PlayCircle className="w-3.5 h-3.5" />
                    ) : (
                      <PauseCircle className="w-3.5 h-3.5" />
                    )}
                    <span>{paused ? '继续模拟' : '暂停模拟'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={trigger}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/50 hover:bg-teal-100 dark:hover:bg-teal-950/80 transition-colors cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    <span>模拟一条事件</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('digest')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
                  >
                    <span>日报预览 →</span>
                  </button>
                </div>
              )}
            </section>

            {/* 三视图切换条：今日羊毛 & 额度变动 / 88 家常驻免费额度全景目录 / 100 条厂商动态 */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 text-xs">
              <button
                type="button"
                onClick={() => setTodaySubView('deals')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                  todaySubView === 'deals'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                🔥 今日羊毛 & 额度变动 ({allFilteredItems.length})
              </button>
              <button
                type="button"
                onClick={() => setTodaySubView('quotas')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                  todaySubView === 'quotas'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                📚 常驻免费额度全景目录 ({quotasDirectory.length || 88} 家)
              </button>
              <button
                type="button"
                onClick={() => setTodaySubView('news')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer ${
                  todaySubView === 'news'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                📰 厂商动态 & 调价资讯 ({newsFeedItems.length || 100} 条)
              </button>
              <span className="ml-auto hidden md:inline text-[11px] text-slate-400 dark:text-slate-500">
                支持中英双语互通检索（如搜“硅基流动”自动匹配 SiliconFlow）
              </span>
            </div>

            {/* Multi-dimensional Filter Bar */}
            <FilterBar
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              category={category}
              onCategoryChange={setCategory}
              claimMethod={claimMethod}
              onClaimMethodChange={setClaimMethod}
              deadlineFilter={deadlineFilter}
              onDeadlineFilterChange={setDeadlineFilter}
              verificationStatus={verificationStatus}
              onVerificationStatusChange={setVerificationStatus}
              sortBy={sortBy}
              onSortByChange={setSortBy}
              activeSourceName={activeSourceObj?.name || null}
              onClearSourceFilter={() => setSourceIdFilter('全部')}
              onResetAll={handleResetFilters}
              totalMatching={allFilteredItems.length}
              totalCount={allItems.length}
            />

            {todaySubView === 'deals' && (
              <>
                {/* High-Density Cards Grid */}
                {verifiedItems.length > 0 ? (
                  <section
                    aria-label="羊毛情报列表"
                    className="grid grid-cols-1 lg:grid-cols-2 gap-4"
                  >
                    {verifiedItems.map((item) => {
                      const marks = getFreshMarks(item);
                      return (
                        <WoolCard
                          key={item.id}
                          item={item}
                          isBookmarked={bookmarkIds.includes(item.id)}
                          onToggleBookmark={handleToggleBookmark}
                          isClaimed={claimedIds.includes(item.id)}
                          onToggleClaimed={handleToggleClaimed}
                          onFilterBySource={(srcId) => setSourceIdFilter(srcId)}
                          nowIso={nowIso}
                          isNew={marks.isNew}
                          isUpdated={marks.isUpdated}
                          onViewed={markViewed}
                          onPushToFleet={handlePushToFleet}
                        />
                      );
                    })}
                  </section>
                ) : (
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center space-y-2">
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      当前筛选下暂无「官方已核验」条目，已为您自动展开下方 {clueItems.length} 条实时情报线索。
                    </div>
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>重置全部筛选条件</span>
                    </button>
                  </section>
                )}

                {/* 线索分区（默认展开） */}
                {clueItems.length > 0 && (
                  <section className="mt-4">
                    <div
                      onClick={() => setClueCollapsed(!clueCollapsed)}
                      className="cursor-pointer flex items-center gap-2"
                    >
                      <h3 className="text-base font-bold text-rose-700 dark:text-rose-400 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4" />
                        <span>未核验线索，仅供参考 ({clueItems.length})</span>
                        <ChevronDown
                          className={`w-3 h-3 transition-transform ${clueCollapsed ? '' : 'rotate-180'}`}
                        />
                      </h3>
                    </div>
                    {!clueCollapsed && (
                      <div className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {clueItems.map((item) => {
                          const marks = getFreshMarks(item);
                          return (
                            <WoolCard
                              key={item.id}
                              item={item}
                              isBookmarked={bookmarkIds.includes(item.id)}
                              onToggleBookmark={handleToggleBookmark}
                              isClaimed={claimedIds.includes(item.id)}
                              onToggleClaimed={handleToggleClaimed}
                              onFilterBySource={(srcId) => setSourceIdFilter(srcId)}
                              nowIso={nowIso}
                              isNew={marks.isNew}
                              isUpdated={marks.isUpdated}
                              onViewed={markViewed}
                              onPushToFleet={handlePushToFleet}
                            />
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}

            {todaySubView === 'quotas' && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      88 家 LLM 厂商常驻免费额度全景表（同步自 free-llm-intel/quotas.json）
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      当前匹配 {filteredQuotasDirectory.length} / {quotasDirectory.length} 家厂商 · 支持一键推送至家里 PVE Fleet 台账
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-[68vh] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-300 z-10">
                      <tr>
                        <th className="p-3 border-b border-slate-200 dark:border-slate-800">厂商名称</th>
                        <th className="p-3 border-b border-slate-200 dark:border-slate-800">常驻免费额度</th>
                        <th className="p-3 border-b border-slate-200 dark:border-slate-800">有效期 / 门槛</th>
                        <th className="p-3 border-b border-slate-200 dark:border-slate-800">端点探测</th>
                        <th className="p-3 border-b border-slate-200 dark:border-slate-800 text-right">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {filteredQuotasDirectory.map((v) => {
                        const probe = matchProbeForWoolItem(
                          { title: v.name, sourceName: v.name },
                          probeResults
                        );
                        return (
                          <tr key={v.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="p-3 font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {v.name}
                            </td>
                            <td className="p-3 text-teal-800 dark:text-teal-300 font-medium max-w-md">
                              {v.freeQuota}
                            </td>
                            <td className="p-3 text-slate-600 dark:text-slate-400 max-w-xs">
                              <div>{v.validity}</div>
                              {v.preconditions && (
                                <div className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5">
                                  门槛: {v.preconditions}
                                </div>
                              )}
                            </td>
                            <td className="p-3 font-mono whitespace-nowrap">
                              {probe ? (
                                <span
                                  className={`px-2 py-0.5 rounded font-semibold ${
                                    probe.status === 'online'
                                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {probe.status === 'online'
                                    ? `🟢 ${probe.latencyMs ?? 1}ms`
                                    : '🟡 限流/离线'}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="p-3 text-right whitespace-nowrap space-x-2">
                              {v.primaryUrl && (
                                <a
                                  href={v.primaryUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-teal-600 dark:text-teal-400 hover:underline font-semibold"
                                >
                                  官网 ↗
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handlePushToFleet({
                                    id: `quota-${v.id}`,
                                    title: `${v.name} 常驻免费额度`,
                                    reward: v.freeQuota,
                                    estimatedValue: null,
                                    estimatedValueRmb: null,
                                    condition: v.preconditions || v.validity,
                                    category: 'AI 与大模型',
                                    claimMethod: '直接领取',
                                    verificationStatus: '官方已核验',
                                    verificationNote: '来自 free-llm-intel 88 家厂商常驻目录',
                                    expiresAt: null,
                                    deadline: null,
                                    publishedAt: nowIso,
                                    sourceId: `src-quota-${v.id}`,
                                    sourceName: v.name,
                                    sourceUrl: v.primaryUrl || v.homepage,
                                    steps: [],
                                    tags: ['常驻免费层'],
                                    hasOfficialLink: true,
                                  })
                                }
                                className="px-2 py-1 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 font-semibold cursor-pointer"
                              >
                                ⚡ 入库 PVE
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {todaySubView === 'news' && (
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredNewsItems.map((item) => (
                  <WoolCard
                    key={item.id}
                    item={item}
                    isBookmarked={bookmarkIds.includes(item.id)}
                    onToggleBookmark={handleToggleBookmark}
                    isClaimed={claimedIds.includes(item.id)}
                    onToggleClaimed={handleToggleClaimed}
                    nowIso={nowIso}
                    onPushToFleet={handlePushToFleet}
                  />
                ))}
              </section>
            )}
          </>
        )}

        {/* TAB 2: 日报预览 (Telegram 消息样式) */}
        {activeTab === 'digest' && (
          <TelegramDigestView
            items={allItems}
            nowIso={nowIso}
            onNavigateToFiltered={({ deadlineFilter: df, verificationStatus: vs }) => {
              handleResetFilters();
              if (df) setDeadlineFilter(df);
              if (vs) setVerificationStatus(vs);
              setActiveTab('today');
            }}
            onNavigateToBookmarks={() => setActiveTab('bookmarks')}
          />
        )}

        {/* TAB 3: 来源状态 */}
        {activeTab === 'sources' && (
          <SourcesStatusView
            items={allItems}
            channels={channels}
            onSelectSourceItems={(srcId) => {
              handleResetFilters();
              setSourceIdFilter(srcId);
              setActiveTab('today');
            }}
          />
        )}

        {/* TAB 4: 推送设置（支持 VPS 真实 Telegram Bot 投递） */}
        {activeTab === 'settings' && (
          <PushSettingsView
            settings={pushSettings}
            onSaveSettings={handleSavePushSettings}
            onResetDefaults={() => handleSavePushSettings(DEFAULT_PUSH_SETTINGS)}
            items={allItems}
            nowIso={nowIso}
            vpsConnected={vpsConnected}
            vpsTelegramMeta={vpsTelegramMeta}
            onSaveTelegramConfig={handleSaveTelegramConfig}
          />
        )}

        {/* TAB 5: 收藏 */}
        {activeTab === 'bookmarks' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Bookmark className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>我的羊毛收藏夹 ({bookmarkedItems.length})</span>
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  保存在本地浏览器的待办羊毛清单；已过期或已从来源消失的条目仍会保留并标记为已过期。
                </p>
              </div>

              {bookmarkedItems.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyBookmarksList}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {copiedBookmarks ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>已复制清单</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>导出收藏文本</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setBookmarkIds([])}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>清空收藏</span>
                  </button>
                </div>
              )}
            </div>

            {/* PVE Fleet Management (192.168.71.210:8080) 联动配置栏 */}
            <div className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/60 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-indigo-700 dark:text-indigo-300">
                  ⚡ 家里 PVE Fleet Management 台账直连 (LXC 110 · /api/v1/resources)
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  配置后点击任意卡片「⚡ 入库 PVE」即可直推至 PVE 台账并同步到 Notion
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">PVE Fleet 地址</label>
                  <input
                    type="text"
                    value={fleetConfig.serverUrl}
                    onChange={(e) =>
                      setFleetConfig(
                        saveFleetConfig({ ...fleetConfig, serverUrl: e.target.value })
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs"
                    placeholder="http://192.168.71.210:8080"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Admin Password (X-Admin-Key)</label>
                  <input
                    type="password"
                    value={fleetConfig.adminKey}
                    onChange={(e) =>
                      setFleetConfig(
                        saveFleetConfig({ ...fleetConfig, adminKey: e.target.value })
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono text-xs"
                    placeholder="留空则生成一键 cURL 命令"
                  />
                </div>
                <div>
                  <button
                    type="button"
                    disabled={bookmarkedItems.length === 0}
                    onClick={async () => {
                      for (const item of bookmarkedItems) {
                        await handlePushToFleet(item);
                      }
                    }}
                    className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold py-1.5 px-3 cursor-pointer"
                  >
                    ⚡ 批量推送全部收藏 ({bookmarkedItems.length}) 至 PVE
                  </button>
                </div>
              </div>
            </div>

            {bookmarkedItems.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {bookmarkedItems.map((item) => {
                  const marks = getFreshMarks(item);
                  return (
                    <WoolCard
                      key={item.id}
                      item={item}
                      isBookmarked={true}
                      onToggleBookmark={handleToggleBookmark}
                      isClaimed={claimedIds.includes(item.id)}
                      onToggleClaimed={handleToggleClaimed}
                      onFilterBySource={(srcId) => {
                        handleResetFilters();
                        setSourceIdFilter(srcId);
                        setActiveTab('today');
                      }}
                      nowIso={nowIso}
                      isNew={marks.isNew}
                      isUpdated={marks.isUpdated}
                      onViewed={markViewed}
                      onPushToFleet={handlePushToFleet}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                  收藏夹暂无条目
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  在「今日羊毛」卡片右上角点击「收藏」按钮，即可将需要稍后处理的羊毛保存在此处。
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('today')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors cursor-pointer"
                >
                  <span>前往今日羊毛挑选</span>
                </button>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
    </ErrorBoundary>
  );
}
