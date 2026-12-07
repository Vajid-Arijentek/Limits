'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Button } from '@/components/ui/button';
import { SidebarNav } from '@/components/sidebar-nav';
import type { NavView } from '@/components/sidebar-nav';
import { OrchestrationFlow } from '@/components/orchestration-flow';
import { TokenFlowPanel } from '@/components/token-flow-panel';
import { HistoryPanel } from '@/components/history-panel';
import { DelegationsTimeline } from '@/components/delegations-timeline';
import { ModelDropdown, ModelUsageDetail } from '@/components/model-selector';
import { AntigravityLimits } from '@/components/antigravity-limits';
import { SettingsPanel } from '@/components/settings-panel';
import { ModelHealth } from '@/components/model-health';
import { SubagentInsights } from '@/components/subagent-insights';
import {
  AnalyticsBucket,
  Stats,
  WINDOW_S,
  aggregateModels,
  ago,
  cleanTaskText,
  collectDescendants,
  describeSubagentActivity,
  fmtT,
  fmtTok,
  plainTitle,
  statusOf,
} from '@/lib/fleet';

const subscribeFleetChat = (cb: () => void) => {
  window.addEventListener('storage', cb);
  window.addEventListener('fleet-chat-change', cb);
  return () => {
    window.removeEventListener('storage', cb);
    window.removeEventListener('fleet-chat-change', cb);
  };
};
const getFleetChatSnapshot = (): string | null => {
  try { return localStorage.getItem('fleet-chat'); } catch { return null; }
};
const API = '/api/stats';
const getFleetChatServerSnapshot = (): string | null => null;

const POLL_MS = 2000;
const PAGE_SIZE = 5;

const esc = (s: string) =>
  (s ?? '').toString().replace(/[&<>\"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;' }[c] ?? c));

function sparkSVG(vals: number[], W: number, H: number, opacity: number) {
  if(!vals || vals.length < 2) return '';
  const mx = Math.max(1, ...vals);
  const path = vals.map((v,i) => (i?'L':'M') + (i*W/(vals.length-1)).toFixed(1) + ' ' + (H - v/mx*(H-2) - 1).toFixed(1)).join(' ');
  return `<svg width="${W}" height="${H}"><path d="${path}" fill="none" stroke="rgba(167,139,250,${opacity||.55})" stroke-width="1.3"/><circle cx="${W-1}" cy="${(H - vals[vals.length-1]/mx*(H-2) - 1).toFixed(1)}" r="2" fill="#c9a8f7"/></svg>`;
}

function AnalyticsTimeRanges({ data }: { data: Stats }) {
  const [range, setRange] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('daily');
  const analyticsData: AnalyticsBucket[] = data.analytics?.[range] || [];

  if (!analyticsData.length) {
    return <div className="text-[#7b7790] text-[12.5px] text-center py-6">No {range} data available</div>;
  }

  const maxTokens = Math.max(...analyticsData.map((d) => d.total_tokens || 0));

  return (
    <div className="space-y-4">
      {/* Range Tabs */}
      <div className="flex gap-2">
        {(['daily', 'weekly', 'monthly', 'yearly'] as const).map(r => (
          <button
            key={r}
            onClick={() => setRange(r)}
            className={`px-4 py-1.5 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
              range === r
                ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_16px_rgba(167,139,250,.28)]'
                : 'text-[#918da6] hover:text-[#e9e5f7] hover:bg-[rgba(124,98,205,.08)]'
            }`}
          >
            {r.charAt(0).toUpperCase() + r.slice(1)}
          </button>
        ))}
      </div>

      {/* Chart */}
      <div className="space-y-2">
        {analyticsData.map((item, idx) => {
          const label = range === 'daily' ? item.day : range === 'weekly' ? item.week : range === 'monthly' ? item.month : item.year;
          const tokens = item.total_tokens || 0;
          const pct = maxTokens > 0 ? (tokens / maxTokens) * 100 : 0;

          return (
            <div key={idx} className="group">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[11px] text-white/70 font-mono">{label}</span>
                <div className="flex items-center gap-3 text-[10px] text-[#837f99]">
                  <span>{item.sessions || 0} sessions</span>
                  <span>{item.api_calls || 0} API calls</span>
                  <span className="font-semibold text-white/80">{fmtTok(tokens)} tokens</span>
                </div>
              </div>
              <div className="h-2 bg-[rgba(124,98,205,.05)] rounded overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#514e63]/60 to-[#c9a8f7]/60 rounded transition-all group-hover:from-[#a78bfa]/80 group-hover:to-[#c9a8f7]/80"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {item.input_tokens !== undefined && (
                <div className="flex gap-4 mt-1 text-[9px] text-[#6a6680]">
                  <span>↓ {fmtTok(item.input_tokens || 0)} in</span>
                  <span>↑ {fmtTok(item.output_tokens || 0)} out</span>
                  {item.successful !== undefined && (
                    <span className="text-[rgba(46,230,160,.60)]">{item.successful || 0} success</span>
                  )}
                  {item.failed !== undefined && item.failed > 0 && (
                    <span className="text-[#f0457a]/60">{item.failed} failed</span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-4 gap-3 pt-4 border-t border-[rgba(167,139,250,.10)]">
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total Sessions</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7]">
            {analyticsData.reduce((sum, d) => sum + (d.sessions || 0), 0)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total Tokens</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7]">
            {fmtTok(analyticsData.reduce((sum, d) => sum + (d.total_tokens || 0), 0))}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">API Calls</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7]">
            {fmtTok(analyticsData.reduce((sum, d) => sum + (d.api_calls || 0), 0))}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Tool Calls</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7]">
            {fmtTok(analyticsData.reduce((sum, d) => sum + (d.tool_calls || 0), 0))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AnalyticsByModel({ data, onInspectModel }: { data: Stats; onInspectModel: (key: string) => void }) {
  const [platFilter, setPlatFilter] = useState<'all' | 'antigravity' | 'hermes'>('all');
  const models = aggregateModels(data);
  const shown = platFilter === 'all' ? models : models.filter((m) => m.platform === platFilter);
  const totalTokens = shown.reduce((s, m) => s + m.totalTokens, 0);
  const totalInput = shown.reduce((s, m) => s + m.inputTokens, 0);
  const totalOutput = shown.reduce((s, m) => s + m.outputTokens, 0);
  const totalApiCalls = shown.reduce((s, m) => s + m.apiCalls, 0);
  const topTokens = shown.length ? shown[0].totalTokens : 0;

  return (
    <Card className="p-4 min-w-0">
      {/* Card header: title + platform filter + totals */}
      <div className="flex items-center gap-2.5 flex-wrap mb-3">
        <span className="text-sm font-bold">Usage by Model</span>
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-[rgba(167,139,250,.14)] bg-[#121124]/80">
          {([['all', 'All'], ['antigravity', 'Antigravity'], ['hermes', 'Hermes']] as const).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setPlatFilter(val)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-all ${
                platFilter === val
                  ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_12px_rgba(167,139,250,.24)]'
                  : 'text-[#918da6] hover:text-[#e9e5f7]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-[11px] text-[#7b7790] tabular-nums">
          {shown.length} models · <span className="font-semibold text-white/80">{fmtTok(totalTokens)}</span> tokens
        </span>
      </div>

      {/* Model rows */}
      {shown.length === 0 ? (
        <div className="text-[#7b7790] text-[12.5px] text-center py-6">No model usage in this range</div>
      ) : (
        <div className="space-y-1">
          {shown.map((m) => {
            const isAgy = m.platform === 'antigravity';
            const barPct = topTokens > 0 ? (m.totalTokens / topTokens) * 100 : 0;
            const share = totalTokens > 0 ? (m.totalTokens / totalTokens) * 100 : 0;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => onInspectModel(m.key)}
                className="w-full text-left p-2 rounded-xl border border-transparent hover:border-[rgba(167,139,250,.28)] hover:bg-[rgba(124,98,205,.06)] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12.5px] font-semibold text-[#e9e5f7] truncate" title={esc(m.model)}>{esc(m.model)}</span>
                  <span className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded flex-shrink-0 ${isAgy ? 'bg-[rgba(167,139,250,.14)] text-[#c9a8f7]' : 'bg-[rgba(46,230,160,.10)] text-[#2ee6a0]'}`}>
                    {isAgy ? 'agy' : 'hermes'}
                  </span>
                  {m.providers.length > 0 && (
                    <span className="text-[10px] text-[#7b7790] font-mono truncate">
                      {m.providers.map((p) => '@' + esc(p)).join(' · ')}
                    </span>
                  )}
                  <span className="flex items-center gap-1 flex-shrink-0">
                    {m.roles.includes('orchestrator') && (
                      <span className="text-[9px] font-mono uppercase px-1 py-0.5 rounded bg-[rgba(124,98,205,.12)] text-[#918da6]">orch</span>
                    )}
                    {m.roles.includes('subagent') && (
                      <span className="text-[9px] font-mono uppercase px-1 py-0.5 rounded bg-[rgba(124,98,205,.12)] text-[#918da6]">sub</span>
                    )}
                  </span>
                  <span className="ml-auto flex items-center gap-2.5 flex-shrink-0 tabular-nums">
                    <span className="text-[10px] text-[#7b7790]">{share >= 10 ? share.toFixed(0) : share.toFixed(1)}%</span>
                    <span className="text-[12px] font-semibold text-white/85">{fmtTok(m.totalTokens)}</span>
                  </span>
                </div>
                <div className="h-1.5 bg-[rgba(124,98,205,.05)] rounded overflow-hidden mt-1.5">
                  <div
                    className={`h-full rounded transition-all ${isAgy ? 'bg-gradient-to-r from-[#2ee6a0] to-[#a78bfa]' : 'bg-gradient-to-r from-[#a78bfa] to-[#c9a8f7]'}`}
                    style={{ width: `${Math.max(barPct, m.totalTokens > 0 ? 1.5 : 0)}%` }}
                  />
                </div>
                <div className="flex items-center gap-3 flex-wrap mt-1 text-[9.5px] text-[#6a6680] tabular-nums">
                  <span>↓ {fmtTok(m.inputTokens)} in</span>
                  <span>↑ {fmtTok(m.outputTokens)} out</span>
                  {m.cacheReadTokens > 0 && (
                    <span className="text-[#c9a8f7]/70">⚡ {fmtTok(m.cacheReadTokens)} cache</span>
                  )}
                  <span>{m.apiCalls} api calls</span>
                  <span>{m.sessions} sessions</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Summary footer */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3.5 mt-2.5 border-t border-[rgba(167,139,250,.10)]">
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total Models</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7] tabular-nums">{shown.length}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total Model Tokens</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7] tabular-nums">{fmtTok(totalTokens)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total Input / Output</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7] tabular-nums">
            {fmtTok(totalInput)} <span className="text-[11px] font-normal text-[#7b7790]">in /</span> {fmtTok(totalOutput)} <span className="text-[11px] font-normal text-[#7b7790]">out</span>
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#6a6680] uppercase">Total API Calls</div>
          <div className="text-[14px] font-semibold text-[#e9e5f7] tabular-nums">{fmtTok(totalApiCalls)}</div>
        </div>
      </div>
    </Card>
  );
}

const VIEW_META: Record<NavView, { title: string; subtitle: string }> = {
  flow: { title: 'Orchestration Flow', subtitle: 'Live view of orchestrators, subagents & token streams' },
  history: { title: 'History', subtitle: 'Completed & errored sessions and their outcomes' },
  tokens: { title: 'Token Flow', subtitle: 'Per-session token movement across models' },
  timeline: { title: 'Delegations', subtitle: 'Gantt timeline of running & finished delegations' },
  models: { title: 'Models', subtitle: 'Model overview, usage detail & live burn rates' },
  limits: { title: 'Quotas & Limits', subtitle: 'Antigravity quota consumption and limits' },
  analytics: { title: 'Analytics', subtitle: 'Aggregate token, session & call statistics' },
  orchestrator: { title: 'Orchestrator', subtitle: 'Delegation config, model health and subagent intelligence' },
};

export default function Dashboard() {
  const [data, setData] = useState<Stats | null>(null);
  const [flowView, setFlowView] = useState<NavView>('flow');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'hermes' | 'antigravity'>('all');
  const [modelTab, setModelTab] = useState('all');
  const [inspector, setInspector] = useState<{kind: string, id: string} | null>(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [overviewScope, setOverviewScope] = useState<'chat' | 'fleet'>('chat');
  const selectedChat = useSyncExternalStore(
    subscribeFleetChat,
    getFleetChatSnapshot,
    getFleetChatServerSnapshot
  );
  const [updated, setUpdated] = useState('connecting…');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setInspector(null);
        setCopilotOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const pickChat = (id: string) => {
    try {
      localStorage.setItem('fleet-chat', id);
      window.dispatchEvent(new Event('fleet-chat-change'));
    } catch {}
  };

  useEffect(() => {
    const tick = async () => {
      try {
        const r = await fetch(`${API}?source=${sourceFilter}`, {cache:'no-store'});
        const d = await r.json();
        setData(d);
      } catch {}
    };
    tick();
    const iv = setInterval(tick, POLL_MS);
    return () => clearInterval(iv);
  }, [sourceFilter]);

  useEffect(() => {
    if(!data) return;
    const iv = setInterval(() => {
      const s = Math.max(0, Math.round(Date.now()/1000 - data.ts));
      setUpdated('updated ' + (s < 60 ? s + 's ago' : Math.floor(s/60) + 'm ago'));
    }, 1000);
    return () => clearInterval(iv);
  }, [data]);

  if(!data) return <div className="text-[#7b7790] text-sm p-10 text-center">loading…</div>;

  const now = data.ts;
  const live = data.live || [];
  const running = live.filter(l => l.running);
  const sessions = data.sessions || [];
  const orch = data.orchestrators || [];
  const workingSubs = sessions.filter(s => !s.ended_at);
  const agyOrch = orch.filter(o => o.platform === 'antigravity');
  const workingAgyOrch = agyOrch.filter(o => !o.ended_at);
  const anyFleetWorking = running.length > 0 || workingSubs.length > 0 || workingAgyOrch.length > 0;

  const done = sessions.filter(s => s.ended_at && s.end_reason !== 'error').length
    + live.reduce((s,l)=>s+(l.tasks||[]).filter((t)=>t.status==='completed').length,0)
    + agyOrch.filter(o => o.ended_at && o.end_reason !== 'error').length;
  const failed = sessions.filter(s => s.end_reason === 'error').length
    + live.reduce((s,l)=>s+(l.tasks||[]).filter((t)=>t.status==='failed'||t.status==='error').length,0)
    + agyOrch.filter(o => o.end_reason === 'error').length;
  const totalRuns = sessions.length + live.length + agyOrch.length;
  const agyParentModels = (data.parent_models || []).filter(m => m.platform === 'antigravity');
  const apiCalls = (data.models||[]).reduce((s,m)=>s+m.api_calls,0)
    + live.reduce((s,l)=>s+l.task_count,0)
    + agyParentModels.reduce((s,m)=>s+m.api_calls,0);
  const tokens = (data.models||[]).reduce((s,m)=>s+(m.input_tokens||0)+(m.output_tokens||0),0)
    + agyParentModels.reduce((s,m)=>s+(m.tokens||(m.input_tokens||0)+(m.output_tokens||0)),0);
  const toolCalls = sessions.reduce((s,x)=>s+(x.tool_call_count||0),0)
    + agyOrch.reduce((s,x)=>s+(x.tool_call_count||0),0);
  const cacheRead = (data.models||[]).reduce((s,m)=>s+(m.cache_read_tokens||0),0)
    + agyParentModels.reduce((s,m)=>s+(m.cache_read_tokens||0),0);
  const liveFor = data.series && data.series.length ? Math.max(0, now - data.series[0].t) : 0;
  const success = (done + failed) ? Math.round(100 * done / (done + failed)) : 100;
  const activeOrch = orch.filter(o =>
    sessions.some(s => s.parent_session_id === o.id && !s.ended_at) ||
    (o.platform === 'antigravity' && !o.ended_at)
  ).length;

  const seriesVals = (field: 'rate' | 'rate_calls', model?: string) => {
    const s = data.series || [];
    const latest = s.length ? s[s.length-1].t : 0;
    return s.filter(x => x.t >= latest - WINDOW_S).map(x => model ? (x[field]||{})[model] || 0 : Object.values(x[field]||{}).reduce((a,b)=>a+b,0));
  };

  const rate60 = () => {
    const s = data.series || [];
    const latest = s.length ? s[s.length-1].t : 0;
    let r = 0;
    s.filter(x => x.t >= latest - 60).forEach(x => { for(const m in (x.rate||{})) r += x.rate[m]; });
    return r;
  };

  const biggest = (data.parent_models||[])[0] || (data.models||[])[0];
  const activeFlowOrch =
    orch.find((o) => o.id === selectedChat) ||
    orch.find((o) => sessions.some((s) => s.parent_session_id === o.id && !s.ended_at) || !o.ended_at) ||
    orch.find((o) => o.children > 0) ||
    orch[0] ||
    null;
  const subModels = (data.models || []).map(m => ({ ...m, _src: 'sub' as const }));
  const orchModels = (data.parent_models || []).map(m => ({ ...m, _src: 'orch' as const }));
  const shown = modelTab === 'sub' ? subModels : modelTab === 'orch' ? orchModels : [...subModels, ...orchModels];
  const allAggModels = aggregateModels(data);
  const selectedAggModel = modelFilter ? allAggModels.find((m) => m.key === modelFilter) || null : null;
  const runningCount = workingSubs.length + running.length + workingAgyOrch.length;

  // Chat-scoped overview metrics: selected chat orchestrator + all its descendants
  const scopedSubs = activeFlowOrch ? collectDescendants(activeFlowOrch.id, sessions) : [];
  const scopedIds = new Set(activeFlowOrch ? [activeFlowOrch.id, ...scopedSubs.map((s) => s.id)] : []);
  const scopedWorkingSubs = scopedSubs.filter((s) => !s.ended_at);
  const scopedRunningLive = running.filter((d) => d.parent_session_id && scopedIds.has(d.parent_session_id));
  const scopedRunningCount = activeFlowOrch
    ? scopedWorkingSubs.length + scopedRunningLive.length + (!activeFlowOrch.ended_at ? 1 : 0)
    : 0;
  const scopedTokens = activeFlowOrch
    ? (activeFlowOrch.tokens || 0) + scopedSubs.reduce((sum, s) => sum + (s.input_tokens || 0) + (s.output_tokens || 0), 0)
    : 0;
  const scopedCache = activeFlowOrch
    ? (activeFlowOrch.cache_read_tokens || 0) + scopedSubs.reduce((sum, s) => sum + (s.cache_read_tokens || 0), 0)
    : 0;
  const scopedTools = activeFlowOrch
    ? (activeFlowOrch.tool_call_count || 0) + scopedSubs.reduce((sum, s) => sum + (s.tool_call_count || 0), 0)
    : 0;
  const scopedApis = activeFlowOrch
    ? (activeFlowOrch.api_call_count || 0) + scopedSubs.reduce((sum, s) => sum + (s.api_call_count || 0), 0)
    : 0;
  const scopedDone = scopedSubs.filter((s) => s.ended_at && s.end_reason !== 'error').length
    + (activeFlowOrch && activeFlowOrch.ended_at && activeFlowOrch.end_reason !== 'error' ? 1 : 0);
  const scopedFailed = scopedSubs.filter((s) => s.end_reason === 'error').length
    + (activeFlowOrch && activeFlowOrch.end_reason === 'error' ? 1 : 0);
  const scopedSuccess = (scopedDone + scopedFailed) ? Math.round(100 * scopedDone / (scopedDone + scopedFailed)) : 100;
  const scopedRate60 = (() => {
    const series = data.series || [];
    const latestT = series.length ? series[series.length - 1].t : 0;
    let total = 0;
    for (const point of series) {
      if (point.t < latestT - 60) continue;
      const sr = point.session_rate || {};
      for (const id of scopedIds) total += sr[id] || 0;
    }
    return total;
  })();
  const scopedBusiestModel = (() => {
    if (!activeFlowOrch) return null;
    const candidates = [
      { model: activeFlowOrch.model, tokens: activeFlowOrch.tokens || 0 },
      ...scopedSubs.map((s) => ({ model: s.model, tokens: (s.input_tokens || 0) + (s.output_tokens || 0) })),
    ];
    candidates.sort((a, b) => b.tokens - a.tokens);
    return candidates[0] || null;
  })();

  // Overview display values: chat-scoped when scope = 'chat' and a chat is active, else fleet-wide
  const useChatScope = overviewScope === 'chat' && Boolean(activeFlowOrch);
  const ovRunning = useChatScope ? scopedRunningCount : runningCount;
  const ovTotalRuns = useChatScope ? 1 + scopedSubs.length + scopedRunningLive.length : totalRuns;
  const ovActiveOrch = useChatScope ? (!activeFlowOrch?.ended_at || scopedWorkingSubs.length > 0 || scopedRunningLive.length > 0 ? 1 : 0) : activeOrch;
  const ovTokens = useChatScope ? scopedTokens : tokens;
  const ovRate60 = useChatScope ? scopedRate60 : rate60();
  const ovTools = useChatScope ? scopedTools : toolCalls;
  const ovApis = useChatScope ? scopedApis : apiCalls;
  const ovDone = useChatScope ? scopedDone : done;
  const ovFailed = useChatScope ? scopedFailed : failed;
  const ovSuccess = useChatScope ? scopedSuccess : success;
  const ovCacheRead = useChatScope ? scopedCache : cacheRead;
  const ovAnyWorking = useChatScope ? scopedRunningCount > 0 : anyFleetWorking;
  const ovWorkingAgyOrch = useChatScope ? (activeFlowOrch && activeFlowOrch.platform === 'antigravity' && !activeFlowOrch.ended_at ? [activeFlowOrch] : []) : workingAgyOrch;
  const ovWorkingSubs = useChatScope ? scopedWorkingSubs : workingSubs;
  const ovRunningLive = useChatScope ? scopedRunningLive : running;
  const ovBusiestLabel = useChatScope
    ? (scopedBusiestModel ? `${scopedBusiestModel.model} · ${fmtTok(scopedBusiestModel.tokens)} tok` : '—')
    : (biggest ? `${biggest.model} · ${fmtTok(biggest.tokens || ((biggest.input_tokens || 0) + (biggest.output_tokens || 0)))} tok` : '—');

  const meta = VIEW_META[flowView];

  return (
    <div className="relative z-10 grid grid-cols-[72px_1fr] lg:grid-cols-[248px_1fr] min-h-screen">
      {/* Sidebar */}
      <SidebarNav
        activeView={flowView}
        onSelectView={setFlowView}
        anyFleetWorking={anyFleetWorking}
        runningCount={runningCount}
        orchCount={activeOrch}
        failedCount={failed}
        liveFor={liveFor}
        hasInspectorTarget={orch.length > 0}
        onOpenInspector={() => orch[0] && setInspector({ kind: 'orch', id: orch[0].id })}
        onOpenSearch={() => setPaletteOpen(true)}
        onOpenCopilot={() => setCopilotOpen(true)}
      />

      {/* Main workspace */}
      <main className="min-w-0 p-4">
        {/* Top Header Bar */}
        <header className="flex items-end gap-3 flex-wrap border-b border-[rgba(167,139,250,.10)] pb-3.5 mb-3.5">
          <div className="min-w-0">
            <h1 className="text-[17px] font-bold text-[#f2f0fb] leading-tight">{meta.title}</h1>
            <p className="text-[11.5px] text-[#7b7790] truncate">{meta.subtitle}</p>
          </div>
          <div className="ml-auto flex items-center gap-2.5 flex-wrap">
            {/* Source Switcher: All / Hermes / Antigravity */}
            <div className="inline-flex items-center gap-1 p-1 rounded-xl border border-[rgba(167,139,250,.14)] bg-[#121124]/80">
              {(
                [
                  ['all', 'All', (data.sources?.hermes || 0) + (data.sources?.antigravity || 0)],
                  ['hermes', 'Hermes', data.sources?.hermes || 0],
                  ['antigravity', 'Antigravity', data.sources?.antigravity || 0],
                ] as const
              ).map(([val, label, count]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setSourceFilter(val);
                    setSessionFilter('');
                    setModelFilter('');
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-all flex items-center gap-1.5 ${
                    sourceFilter === val
                      ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_12px_rgba(167,139,250,.24)]'
                      : 'text-[#918da6] hover:text-[#e9e5f7]'
                  }`}
                >
                  <span>{label}</span>
                  <span className={`text-[10px] font-mono tabular-nums ${sourceFilter === val ? 'text-[#090a16]/75' : 'text-[#7b7790]'}`}>
                    {count}
                  </span>
                </button>
              ))}
            </div>

            <button onClick={() => setPaletteOpen(true)} className="flex items-center gap-2 border border-[rgba(167,139,250,.14)] rounded-xl px-3 py-1.5 bg-[#121124]/80 text-[#7b7790] text-[12.5px] hover:border-[rgba(167,139,250,.32)] hover:text-[#c9a8f7] cursor-pointer transition-colors">
              <span>Search fleet</span>
              <span className="font-mono text-[10.5px] border border-[rgba(167,139,250,.16)] rounded px-1">⌘K</span>
            </button>

            <Button
              onClick={() => setCopilotOpen(true)}
              className="gap-2 bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold border-transparent hover:opacity-95 shadow-[0_0_22px_rgba(167,139,250,.28)]"
            >
              ✦ Fleet Copilot
            </Button>

            <span className="text-[11.5px] text-[#7b7790] tabular-nums">{updated}</span>
          </div>
        </header>

        {/* Flow View */}
        {flowView === 'flow' && (
          <div className="space-y-3.5">
            {/* Overview scope bar */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-[10.5px] text-[#7b7790] uppercase tracking-[.08em]">Overview scope</span>
              <span className="text-[12.5px] font-semibold text-[#e9e5f7] truncate max-w-[300px]" title={activeFlowOrch ? (activeFlowOrch.title || activeFlowOrch.model) : undefined}>
                {activeFlowOrch ? (activeFlowOrch.title || activeFlowOrch.model) : 'No chat selected'}
              </span>
              <div className="ml-auto inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-[rgba(167,139,250,.14)] bg-[#121124]/80">
                {([['chat', 'Selected Chat'], ['fleet', 'All Fleet']] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setOverviewScope(val)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-all ${
                      overviewScope === val
                        ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_12px_rgba(167,139,250,.24)]'
                        : 'text-[#918da6] hover:text-[#e9e5f7]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <Card className={`p-3 relative overflow-hidden ${ovAnyWorking ? 'border-[rgba(46,230,160,.34)] shadow-[inset_0_1px_0_rgba(46,230,160,.10),0_0_26px_rgba(46,230,160,.10),0_10px_34px_rgba(0,0,0,.45)]' : ''}`}>
                <div className="text-[26px] font-light tracking-tight tabular-nums leading-[1.1]">{ovRunning}<span className="text-xs font-normal text-[#2ee6a0]"> running</span></div>
                <div className="text-[10.5px] text-[#7b7790] mt-1 uppercase tracking-[.08em]">{sourceFilter === 'antigravity' ? 'antigravity' : 'live'} · {ovTotalRuns} total</div>
                <div className="text-[11px] text-[#7b7790] mt-0.5">{ovActiveOrch} active · {fmtTok(ovTokens)} tok</div>
              </Card>
              <Card className="p-3 relative overflow-hidden">
                <div className="text-[26px] font-light tracking-tight tabular-nums leading-[1.1]">{fmtTok(ovRate60)}<span className="text-xs font-normal text-[#7b7790]"> /min</span></div>
                <div className="text-[10.5px] text-[#7b7790] mt-1 uppercase tracking-[.08em]">token rate · 60s</div>
              </Card>
              <Card className="p-3 relative overflow-hidden">
                <div className="text-[26px] font-light tracking-tight tabular-nums leading-[1.1]">{ovTools}<span className="text-xs font-normal text-[#7b7790]"> tools</span></div>
                <div className="text-[10.5px] text-[#7b7790] mt-1 uppercase tracking-[.08em]">tool & api calls</div>
                <div className="text-[11px] text-[#7b7790] mt-0.5">{ovApis} api calls</div>
              </Card>
              <Card className={`p-3 relative overflow-hidden ${ovFailed ? 'border-[rgba(240,69,122,.40)] shadow-[inset_0_1px_0_rgba(167,139,250,.06),0_0_26px_rgba(240,69,122,.12),0_10px_34px_rgba(0,0,0,.45)]' : ''}`}>
                <div className={`text-[26px] font-light tracking-tight tabular-nums leading-[1.1] ${ovFailed ? 'text-[#f0457a]' : ''}`}>{ovFailed}</div>
                <div className="text-[10.5px] text-[#7b7790] mt-1 uppercase tracking-[.08em]">failures</div>
                <div className="text-[11px] text-[#7b7790] mt-0.5">{ovFailed ? 'needs attention' : '✓ all clear'}</div>
              </Card>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-3.5">
              {/* Flow Canvas */}
              <Card className="p-4 min-h-[320px] min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap mb-2.5">
                  <span className="text-sm font-bold">Orchestration Flow</span>
                  {activeFlowOrch ? (
                    <span className="flex items-center gap-1.5 text-[13px] font-mono tabular-nums">
                      {esc(activeFlowOrch.model)} · {fmtTok(activeFlowOrch.tokens)} tok
                      <span className="text-[9px] font-mono uppercase px-1 rounded border border-[rgba(167,139,250,.16)] text-[#7b7790]">
                        {activeFlowOrch.platform === 'antigravity' ? 'agy' : 'hermes'}
                      </span>
                    </span>
                  ) : biggest ? (
                    <span className="text-[13px] font-mono tabular-nums">{esc(biggest.model)} · {fmtTok(biggest.tokens || ((biggest.input_tokens||0)+(biggest.output_tokens||0)))} tok</span>
                  ) : null}
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setFlowView('models')}>
                    All Models →
                  </Button>
                </div>
                <OrchestrationFlow
                  data={data}
                  selectedChat={selectedChat}
                  onSelectChat={pickChat}
                  onInspect={(kind, id) => setInspector({ kind, id })}
                  onOpenTokenFlow={(id) => {
                    setSessionFilter(id);
                    setFlowView('tokens');
                  }}
                  onOpenHistory={() => setFlowView('history')}
                />
              </Card>

              {/* Right Rail */}
              <div className="flex flex-col gap-3 min-w-0">
                <Card className="p-4 text-center">
                  <div className={`w-[74px] h-[74px] rounded-full mx-auto mb-2.5 relative ${ovAnyWorking ? 'bg-[radial-gradient(circle_at_38%_34%,rgba(46,230,160,.90),rgba(167,139,250,.28)_55%,rgba(120,98,195,.05)_75%)] shadow-[0_0_36px_rgba(46,230,160,.40),inset_0_0_22px_rgba(255,255,255,.18)] animate-breathe-fast' : 'bg-[radial-gradient(circle_at_38%_34%,rgba(201,168,247,.85),rgba(167,139,250,.20)_55%,rgba(120,98,195,.04)_75%)] shadow-[0_0_30px_rgba(167,139,250,.35),inset_0_0_22px_rgba(255,255,255,.15)] animate-breathe'}`} />
                  <div className="text-xs text-[#918da6] mb-1">
                    {ovAnyWorking ? `${ovRunning} active stream${ovRunning !== 1 ? 's' : ''} working` : (useChatScope ? 'Chat standing by' : 'Fleet standing by')}
                  </div>
                  <div className="text-[10.5px] text-[#7b7790] tabular-nums">{fmtTok(ovRate60)}/min · {ovActiveOrch} active orch</div>

                  {(ovWorkingSubs.length > 0 || ovRunningLive.length > 0 || ovWorkingAgyOrch.length > 0) && (
                    <div className="mt-3 pt-2.5 border-t border-[rgba(167,139,250,.10)] space-y-1.5 text-left">
                      {ovWorkingAgyOrch.slice(0, 3).map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => setInspector({ kind: 'orch', id: o.id })}
                          className="w-full text-left p-1.5 rounded-lg bg-[rgba(167,139,250,.08)] border border-[rgba(167,139,250,.22)] hover:border-[rgba(167,139,250,.40)] cursor-pointer transition-colors"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#e9e5f7]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-breathe-fast flex-shrink-0" />
                            <span className="text-[9px] font-mono uppercase px-1 rounded bg-[rgba(167,139,250,.18)] text-[#c9a8f7]">agy</span>
                            <span className="truncate flex-1">{o.title || o.model}</span>
                          </div>
                          {o.last_activity_description && (
                            <div className="text-[10px] text-[#2ee6a0]/90 truncate pl-3 mt-0.5">{o.last_activity_description}</div>
                          )}
                        </button>
                      ))}
                      {ovWorkingSubs.slice(0, 5).map((s) => {
                        const act = describeSubagentActivity(s);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setInspector({ kind: 'sub', id: s.id })}
                            className="w-full text-left p-1.5 rounded-lg bg-[rgba(46,230,160,.05)] border border-[rgba(46,230,160,.16)] hover:border-[rgba(46,230,160,.36)] cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#e9e5f7]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-breathe-fast flex-shrink-0" />
                              <span className="truncate flex-1">{plainTitle(s)}</span>
                              <span className="text-[9.5px] font-mono text-[#7b7790] flex-shrink-0">{s.model}</span>
                            </div>
                            {act && (
                              <div className="text-[10px] text-[#2ee6a0]/90 truncate pl-3 mt-0.5">{act}</div>
                            )}
                          </button>
                        );
                      })}
                      {ovRunningLive.flatMap((d) => (d.tasks || []).filter((t) => t.status !== 'completed')).slice(0, 3).map((t, idx) => (
                        <div
                          key={`rail-live-${idx}`}
                          className="p-1.5 rounded-lg bg-[rgba(46,230,160,.05)] border border-[rgba(46,230,160,.16)]"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#e9e5f7]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-breathe-fast flex-shrink-0" />
                            <span className="truncate flex-1">{plainTitle(t)}</span>
                          </div>
                          {(t.tail || t.goal) && (
                            <div className="text-[10px] text-[#2ee6a0]/90 truncate pl-3 mt-0.5">{t.tail || t.goal}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
                <Card className="p-4">
                  <div className="text-[13px] font-bold mb-2">Fleet Health</div>
                  <div className="space-y-2 mt-2">
                    <div>
                      <div className="flex justify-between text-[11.5px] text-[#918da6] tabular-nums mb-1"><span>Success rate</span><span>{ovSuccess}%</span></div>
                      <Progress value={ovSuccess} variant={ovSuccess < 80 ? 'fail' : 'default'} />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11.5px] text-[#918da6] tabular-nums mb-1"><span>Cache-read ratio</span><span>{ovTokens ? Math.round(100*ovCacheRead/(ovCacheRead+ovTokens)) : 0}%</span></div>
                      <Progress value={ovTokens ? Math.round(100*ovCacheRead/(ovCacheRead+ovTokens)) : 0} />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11.5px] text-[#918da6] tabular-nums mb-1"><span>Live</span><span>{fmtT(liveFor)}</span></div>
                      <Progress value={Math.min(100, liveFor/60)} />
                    </div>
                  </div>
                </Card>
                <Card className="p-4 flex flex-col">
                  <div className="text-sm font-bold mb-2.5">Fleet Insight</div>
                  <div className="space-y-2">
                    <div className="flex gap-2 text-xs text-[#918da6] leading-relaxed"><span className="text-[#7b7790]">●</span><span><b className="text-[#e9e5f7] font-semibold">Now:</b> {ovActiveOrch} orchestrator{ovActiveOrch!==1?'s':''} active, {ovWorkingSubs.length + ovRunningLive.length} subagent{ovWorkingSubs.length + ovRunningLive.length!==1?'s':''} running</span></div>
                    <div className="flex gap-2 text-xs text-[#918da6] leading-relaxed"><span className="text-[#7b7790]">◷</span><span><b className="text-[#e9e5f7] font-semibold">Recent:</b> {ovDone} task{ovDone!==1?'s':''} completed{ovFailed ? <>, <b className="text-[#e9e5f7] font-semibold">{ovFailed} failed</b></> : ''}</span></div>
                    <div className="flex gap-2 text-xs text-[#918da6] leading-relaxed"><span className="text-[#7b7790]">◆</span><span><b className="text-[#e9e5f7] font-semibold">Busiest:</b> {ovBusiestLabel}</span></div>
                  </div>
                </Card>
                {sourceFilter !== 'hermes' && <AntigravityLimits stats={data} />}
              </div>
            </div>
          </div>
        )}

        {/* History View */}
        {flowView === 'history' && (
          <Card className="p-4 min-w-0">
            <HistoryPanel
              data={data}
              pageSize={PAGE_SIZE}
              onInspect={(kind, id) => setInspector({ kind, id })}
              onOpenTokenFlow={(id) => {
                setSessionFilter(id);
                setFlowView('tokens');
              }}
            />
          </Card>
        )}

        {/* Token Flow View */}
        {flowView === 'tokens' && (
          <Card className="p-4 min-w-0">
            <TokenFlowPanel
              data={data}
              sessionFilter={sessionFilter}
              onSelectSession={setSessionFilter}
              modelFilter={modelFilter}
              onSelectModel={setModelFilter}
              onInspect={(kind, id) => setInspector({ kind, id })}
            />
          </Card>
        )}

        {/* Timeline / Gantt View */}
        {flowView === 'timeline' && (
          <Card className="p-4 min-w-0">
            <DelegationsTimeline
              data={data}
              pageSize={PAGE_SIZE}
              onInspect={(kind, id) => setInspector({ kind, id })}
              onOpenTokenFlow={(id) => {
                setSessionFilter(id);
                setFlowView('tokens');
              }}
            />
          </Card>
        )}

        {/* Models View */}
        {flowView === 'models' && (
          <Card className="p-4 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap mb-3">
              <span className="text-[13px] font-bold">Model Overview</span>
              <div className="w-full sm:w-[290px]">
                <ModelDropdown
                  models={allAggModels}
                  selectedKey={modelFilter}
                  onSelect={setModelFilter}
                  placeholder="Filter Hermes & Antigravity models…"
                />
              </div>
              <div className="flex gap-1 ml-auto">
                {[['sub','Subagents'],['orch','Orchestrators'],['all','All']].map(([v,l]) => (
                  <button key={v} onClick={() => setModelTab(v)} className={`text-[11.5px] font-semibold px-3 py-1 rounded-lg border cursor-pointer transition-all ${modelTab===v ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] border-transparent shadow-[0_0_12px_rgba(167,139,250,.24)]' : 'text-[#7b7790] border-transparent hover:text-[#e9e5f7]'}`}>{l}</button>
                ))}
              </div>
            </div>
            {selectedAggModel ? (
              <ModelUsageDetail
                model={selectedAggModel}
                data={data}
                onInspect={(kind, id) => setInspector({ kind, id })}
                onFocusSession={(id) => {
                  setSessionFilter(id);
                  setFlowView('tokens');
                }}
                onOpenTokenFlow={() => {
                  setSessionFilter('');
                  setFlowView('tokens');
                }}
              />
            ) : (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(158px,1fr))] gap-3">
                {shown.slice(0,12).map(m => {
                  const tok = m.tokens != null ? m.tokens : (m.input_tokens||0)+(m.output_tokens||0);
                  const r = seriesVals('rate', m.model).slice(-45);
                  const now2 = r.length ? r[r.length-1] : 0;
                  const aggKey = `${m.platform === 'antigravity' || m.billing_provider === 'antigravity' ? 'antigravity' : 'hermes'}:${m.model}`;
                  return (
                    <Card
                      key={`${m._src}-${m.platform || 'h'}-${m.model}-${m.billing_provider || ''}`}
                      onClick={() => setModelFilter(aggKey)}
                      className="p-3 cursor-pointer hover:border-[rgba(167,139,250,.32)] transition-colors"
                    >
                      <div className="flex items-center gap-1.5 justify-between">
                        <div className="text-[12.5px] font-semibold truncate" title={esc(m.model)}>{esc(m.model)}</div>
                        {m.platform === 'antigravity' && (
                          <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.14)] text-[#c9a8f7] flex-shrink-0">agy</span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-[#7b7790] font-mono mt-0.5">@{esc(m.billing_provider||'')}</div>
                      <div className="text-[19px] font-light tabular-nums mt-2">{fmtTok(tok)}</div>
                      <div className={`text-[10.5px] font-bold mt-0.5 tabular-nums ${now2>0?'text-[#57eeb4]':'text-[#7b7790] font-normal'}`}>{now2>0?'▲ '+fmtTok(now2)+'/min':'idle'}</div>
                      <div className="mt-1.5" dangerouslySetInnerHTML={{__html: sparkSVG(r, 120, 22, .55)}} />
                    </Card>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {/* Limits View */}
        {flowView === 'limits' && (
          <Card className="p-4 min-w-0 space-y-4">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-sm font-bold">Quotas & Limits</span>
              {sourceFilter === 'hermes' && (
                <span className="text-[11.5px] text-[#7b7790]">
                  Hermes source selected — limits are only tracked for Antigravity. Switch to All or Antigravity to view quotas.
                </span>
              )}
            </div>
            <AntigravityLimits stats={data} />
          </Card>
        )}

        {/* Analytics View */}
        {flowView === 'analytics' && (
          <div className="space-y-3.5">
            {/* Overall Totals */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="p-3">
                <div className="text-[10.5px] text-[#7b7790] uppercase tracking-[.08em] mb-1">Total Tokens</div>
                <div className="text-[22px] font-light tabular-nums">{fmtTok(data.analytics?.totals?.total_tokens || 0)}</div>
                <div className="text-[10.5px] text-[#7b7790] mt-1">↓{fmtTok(data.analytics?.totals?.total_input_tokens || 0)} ↑{fmtTok(data.analytics?.totals?.total_output_tokens || 0)}</div>
              </Card>
              <Card className="p-3">
                <div className="text-[10.5px] text-[#7b7790] uppercase tracking-[.08em] mb-1">Total Sessions</div>
                <div className="text-[22px] font-light tabular-nums">{data.analytics?.totals?.total_sessions || 0}</div>
                <div className="text-[10.5px] text-[#7b7790] mt-1">Avg {fmtTok(data.analytics?.totals?.avg_tokens_per_session || 0)}/session</div>
              </Card>
              <Card className="p-3">
                <div className="text-[10.5px] text-[#7b7790] uppercase tracking-[.08em] mb-1">API Calls</div>
                <div className="text-[22px] font-light tabular-nums">{fmtTok(data.analytics?.totals?.total_api_calls || 0)}</div>
                <div className="text-[10.5px] text-[#7b7790] mt-1">{fmtTok(data.analytics?.totals?.total_tool_calls || 0)} tool calls</div>
              </Card>
              <Card className="p-3">
                <div className="text-[10.5px] text-[#7b7790] uppercase tracking-[.08em] mb-1">Active Period</div>
                <div className="text-[22px] font-light tabular-nums">
                  {data.analytics?.totals?.earliest_session ? Math.round((now - data.analytics.totals.earliest_session) / 86400) : 0}d
                </div>
                <div className="text-[10.5px] text-[#7b7790] mt-1">since first session</div>
              </Card>
            </div>

            {/* Time Range Tabs */}
            <Card className="p-4 min-w-0">
              <AnalyticsTimeRanges data={data} />
            </Card>

            {/* Usage by Model */}
            <AnalyticsByModel
              data={data}
              onInspectModel={(key) => {
                setModelFilter(key);
                setFlowView('models');
              }}
            />
          </div>
        )}

        {/* Orchestrator View */}
        {flowView === 'orchestrator' && (
          <div className="space-y-5">
            <SettingsPanel />
            <ModelHealth
              data={data}
              onSelectModel={(key) => {
                setModelFilter(key);
                setFlowView('models');
              }}
            />
            <SubagentInsights
              data={data}
              onInspectSub={(id) => setInspector({ kind: 'sub', id })}
            />
          </div>
        )}

      </main>

      {/* Inspector */}
      {inspector && (
        <div className="fixed inset-0 z-50 flex justify-end" onClick={() => setInspector(null)}>
          <div className="absolute inset-0 bg-[#0b0a17]/60 backdrop-blur-sm" />
          <Card className="relative w-[min(400px,90vw)] h-full rounded-r-none p-5 overflow-y-auto animate-slidein" onClick={e => e.stopPropagation()}>
            <button className="absolute top-3 right-3.5 text-[#7b7790] text-lg px-2 py-1 hover:text-[#e9e5f7] cursor-pointer" onClick={() => setInspector(null)}>×</button>
            {inspector.kind === 'sub' ? (() => {
              const s = sessions.find(x => x.id === inspector.id);
              if(!s) return null;
              const act = describeSubagentActivity(s);
              const goal = cleanTaskText(s.live_goal || s.goal_preview || '');
              const steps = s.work_steps || [];
              return (<>
                <h3 className="text-[15px] font-semibold mb-2.5 pr-10">{plainTitle(s)}</h3>
                <Badge variant={statusOf(s)} className="mb-3">{statusOf(s)}</Badge>
                {goal && (
                  <div className="text-[11.5px] text-[#918da6] mb-2.5 leading-snug">
                    <div className="text-[10px] uppercase tracking-wider text-[#7b7790] mb-0.5">Task</div>
                    {goal}
                  </div>
                )}
                {act && (
                  <div className={`text-[11.5px] mb-3 p-2.5 rounded-lg border ${statusOf(s) === 'running' ? 'text-[#2ee6a0] bg-[rgba(46,230,160,.06)] border-[rgba(46,230,160,.25)]' : 'text-[#918da6] bg-[rgba(124,98,205,.05)] border-[rgba(167,139,250,.12)]'}`}>
                    {act}
                  </div>
                )}
                {steps.length > 0 && (
                  <div className="mb-3 space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-[#7b7790]">Recent Work Steps</div>
                    <div className="pl-2.5 border-l border-[rgba(167,139,250,.18)] space-y-1">
                      {steps.map((step, i) => (
                        <div key={i} className="text-[11px] font-mono text-[#918da6] break-words">
                          {step}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-0">
                  {[['Model', `${esc(s.model)} @ ${esc(s.billing_provider||'')}`], ['Context in ↓', fmtTok(s.input_tokens||0)], ['Results out ↑', fmtTok(s.output_tokens||0)], ['Tool calls', s.tool_call_count||0], ['Session', esc(s.id)]].map(([k,v]) => (
                    <div key={k as string} className="flex justify-between gap-3 py-2 border-b border-[rgba(167,139,250,.06)] text-[12.5px]">
                      <span className="text-[#7b7790]">{k}</span>
                      <span className={`text-right tabular-nums ${k==='Session'?'font-mono text-[11px] break-all':''}`}>{v}</span>
                    </div>
                  ))}
                </div>
                <Button size="sm" className="w-full mt-4" onClick={() => { setSessionFilter(s.id); setFlowView('tokens'); setInspector(null); }}>
                  Open in Token Flow
                </Button>
              </>);
            })() : (() => {
              const o = orch.find(x => x.id === inspector.id);
              if(!o) return null;
              const anyLive = sessions.some(s => s.parent_session_id === inspector.id && !s.ended_at);
              return (<>
                <h3 className="text-[15px] font-semibold mb-2.5 pr-10">{esc(o.title || o.model)}</h3>
                <Badge variant={anyLive ? 'running' : 'waiting'} className="mb-3">{anyLive ? 'Running' : 'Idle'}</Badge>
                <div className="space-y-0">
                  {[['Model', `${esc(o.model)} @ ${esc(o.billing_provider||'')}`], ['Tokens', fmtTok(o.tokens)], ['API calls', o.api_call_count], ['Subagents', o.children], ['Session', esc(o.id)]].map(([k,v]) => (
                    <div key={k as string} className="flex justify-between gap-3 py-2 border-b border-[rgba(167,139,250,.06)] text-[12.5px]">
                      <span className="text-[#7b7790]">{k}</span>
                      <span className={`text-right tabular-nums ${k==='Session'?'font-mono text-[11px] break-all':''}`}>{v}</span>
                    </div>
                  ))}
                </div>
                <Button size="sm" className="w-full mt-4" onClick={() => { setSessionFilter(o.id); setFlowView('tokens'); setInspector(null); }}>
                  Open in Token Flow
                </Button>
              </>);
            })()}
          </Card>
        </div>
      )}

      {/* Live Fleet Copilot Diagnostics */}
      {copilotOpen && (
        <div className="fixed inset-0 z-50 flex justify-end" onClick={() => setCopilotOpen(false)}>
          <div className="absolute inset-0 bg-[#0b0a17]/65 backdrop-blur-sm" />
          <Card className="relative w-[min(440px,92vw)] h-full rounded-r-none p-5 overflow-y-auto animate-slidein space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[#c9a8f7]">✦</span>
                <h3 className="text-[15px] font-semibold text-[#e9e5f7]">Live Fleet Diagnostics</h3>
              </div>
              <button className="text-[#7b7790] text-lg px-2 py-1 hover:text-[#e9e5f7] cursor-pointer" onClick={() => setCopilotOpen(false)}>×</button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <Card className="p-3">
                <div className="text-[10px] text-[#7b7790] uppercase tracking-wider">Active Now</div>
                <div className="text-[20px] font-light tabular-nums text-[#2ee6a0]">{workingSubs.length + running.length}</div>
                <div className="text-[10.5px] text-[#7b7790]">{activeOrch} orchestrator{activeOrch !== 1 ? 's' : ''}</div>
              </Card>
              <Card className="p-3">
                <div className="text-[10px] text-[#7b7790] uppercase tracking-wider">Burn Rate (60s)</div>
                <div className="text-[20px] font-light tabular-nums text-[#c9a8f7]">{fmtTok(rate60())}/min</div>
                <div className="text-[10.5px] text-[#7b7790]">Success {success}%</div>
              </Card>
            </div>

            {/* Active Working Subagents */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#918da6]">
                Currently Working ({workingSubs.length})
              </div>
              {workingSubs.length === 0 ? (
                <div className="text-[12px] text-[#7b7790] p-3 rounded-xl border border-dashed border-[rgba(167,139,250,.14)] text-center">
                  No active subagents right now
                </div>
              ) : (
                workingSubs.slice(0, 12).map((s) => {
                  const act = describeSubagentActivity(s);
                  return (
                  <Card key={s.id} className="p-2.5 space-y-1 border-[#2ee6a0]/30">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#e9e5f7] truncate">{plainTitle(s)}</span>
                      <span className="text-[10px] font-mono text-[#2ee6a0]">{s.model}</span>
                    </div>
                    {act && (
                      <div className="text-[11px] text-[#2ee6a0]/90 truncate" title={act}>{act}</div>
                    )}
                    <div className="flex items-center justify-between pt-1 text-[10.5px] text-[#7b7790]">
                      <span>↓{fmtTok(s.input_tokens || 0)} ↑{fmtTok(s.output_tokens || 0)}</span>
                      <button
                        type="button"
                        onClick={() => { setSessionFilter(s.parent_session_id || s.id); setFlowView('tokens'); setCopilotOpen(false); }}
                        className="text-[#c9a8f7] hover:underline cursor-pointer"
                      >
                        Focus flow →
                      </button>
                    </div>
                  </Card>
                  );
                })
              )}
            </div>

            {/* Recent Failures */}
            {failed > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#f0457a]">
                  Recent Failures ({sessions.filter(s => s.end_reason === 'error').length})
                </div>
                {sessions.filter(s => s.end_reason === 'error').slice(0, 6).map((s) => (
                  <Card
                    key={s.id}
                    onClick={() => { setInspector({ kind: 'sub', id: s.id }); setCopilotOpen(false); }}
                    className="p-2.5 cursor-pointer border-[#f0457a]/35 hover:border-[#f0457a]/60"
                  >
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <span className="text-[#e9e5f7] truncate font-medium">{plainTitle(s)}</span>
                      <span className="text-[10px] font-mono text-[#f0457a]">{s.model}</span>
                    </div>
                    <div className="text-[10px] text-[#7b7790] font-mono mt-0.5">
                      {s.id} · {s.started_at ? ago(s.started_at) : ''}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Palette */}
      {paletteOpen && (
        <div className="fixed inset-0 z-[300] flex items-start justify-center pt-[72px] bg-[#0b0a17]/70 backdrop-blur-sm" onClick={() => setPaletteOpen(false)}>
          <Card className="w-[min(560px,92vw)] rounded-2xl border-[rgba(167,139,250,.26)] bg-[#0e0d1c]/95 backdrop-blur-3xl shadow-[0_30px_80px_rgba(0,0,0,.7)] overflow-hidden" onClick={e => e.stopPropagation()}>
            <input placeholder="Type to search…" value={search} onChange={e => setSearch(e.target.value)} autoFocus className="w-full border-none bg-transparent text-[#e9e5f7] text-sm px-4.5 py-4 outline-none placeholder:text-[#7b7790]" />
            <div className="max-h-[60vh] overflow-y-auto border-t border-[rgba(167,139,250,.10)]">
              {[...(data.orchestrators||[]).map(o => ({k:'orchestrator', t: o.title || o.model, sub: `${o.model} · ${fmtTok(o.tokens)} tok`, id: o.id})),
                ...(data.sessions||[]).map(s => ({k:'subagent', t: plainTitle(s), sub: `${s.model} · ${fmtTok(s.input_tokens||0)} in`, id: s.id}))
              ].filter(i => !search || (i.t + ' ' + i.sub).toLowerCase().includes(search.toLowerCase())).slice(0, 24).map((i, n) => (
                <div key={n} onClick={() => { setInspector({kind: i.k === 'orchestrator' ? 'orch' : 'sub', id: i.id}); setPaletteOpen(false); }}
                  className="flex gap-2.5 items-center px-4.5 py-2.5 text-[12.5px] text-[#918da6] cursor-pointer hover:bg-[rgba(124,98,205,.07)] hover:text-[#e9e5f7]">
                  <span className="text-[10px] border border-[rgba(167,139,250,.10)] rounded px-1.5 py-0.5 text-[#7b7790] font-mono">{i.k}</span>
                  <span>{esc(i.t)}</span>
                  <span className="ml-auto text-[11px] text-[#7b7790]">{esc(i.sub)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
