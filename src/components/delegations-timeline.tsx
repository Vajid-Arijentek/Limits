'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  Layers,
  Radio,
  Search,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DataPagination } from '@/components/ui/pagination';
import { cn } from '@/lib/utils';
import {
  OrchestratorSession,
  Stats,
  SubagentSession,
  SubagentStatus,
  clock,
  cleanTaskText,
  collectDescendants,
  describeSubagentActivity,
  fmtDuration,
  fmtT,
  fmtTok,
  isContextEntry,
  parseStarted,
  plainTitle,
  shortId,
  statusOf,
} from '@/lib/fleet';

type StatusFilter = 'all' | SubagentStatus;
type PlatformFilter = 'all' | 'cross' | 'hermes';

interface GroupRecord {
  key: string;
  orch: OrchestratorSession;
  orchPlatform: 'hermes' | 'antigravity';
  isCross: boolean;
  subs: SubagentSession[];
  running: number;
  queued: number;
  done: number;
  failed: number;
  totalTokens: number;
  minStart: number | null;
  maxEnd: number | null;
  searchText: string;
}

const BAR_STYLES: Record<SubagentStatus, string> = {
  running:
    'bg-gradient-to-r from-[#2ee6a0] to-[#c9a8f7] shadow-[0_0_10px_rgba(46,230,160,.45)]',
  queued: 'bg-[rgba(224,179,65,.35)] border border-dashed border-[rgba(224,179,65,.5)]',
  done: 'bg-[rgba(167,139,250,.55)]',
  failed: 'bg-[rgba(240,69,122,.65)]',
};

const ROW_ACCENT: Record<SubagentStatus, string> = {
  running: 'border-[rgba(46,230,160,.30)] bg-[rgba(46,230,160,.035)]',
  queued: 'border-[rgba(224,179,65,.22)]',
  done: 'border-[rgba(167,139,250,.14)]',
  failed: 'border-[rgba(240,69,122,.30)] bg-[rgba(240,69,122,.03)]',
};

function KpiCard({
  icon,
  label,
  value,
  sub,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  tone?: 'mint' | 'rose' | 'violet';
}) {
  return (
    <Card className="p-3.5 min-w-0">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[.08em] text-[#7b7790] mb-1.5">
        <span
          className={cn(
            tone === 'mint' && 'text-[#2ee6a0]',
            tone === 'rose' && 'text-[#f0457a]',
            (!tone || tone === 'violet') && 'text-[#c9a8f7]'
          )}
        >
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </div>
      <div className="text-[24px] font-light tracking-tight tabular-nums leading-[1.1] text-[#e9e5f7]">
        {value}
      </div>
      <div className="text-[10.5px] text-[#7b7790] mt-1 truncate tabular-nums">{sub}</div>
    </Card>
  );
}

function PlatformTag({ platform, cross }: { platform: 'hermes' | 'antigravity'; cross?: boolean }) {
  const isAgy = platform === 'antigravity';
  return (
    <span
      className={cn(
        'text-[9px] font-mono uppercase px-1.5 py-0.5 rounded flex-shrink-0',
        isAgy ? 'bg-[rgba(167,139,250,.16)] text-[#c9a8f7]' : 'bg-[rgba(46,230,160,.10)] text-[#2ee6a0]'
      )}
    >
      {isAgy ? 'AGY' : 'HERMES'}
      {cross && isAgy ? ' → HERM' : ''}
    </span>
  );
}

export function DelegationsTimeline({
  data,
  onInspect,
  onOpenTokenFlow,
  pageSize = 5,
}: {
  data: Stats;
  onInspect: (kind: 'orch' | 'sub', id: string) => void;
  onOpenTokenFlow: (sessionId: string) => void;
  pageSize?: number;
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');
  const [query, setQuery] = useState('');
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [groupPage, setGroupPage] = useState(1);
  const [batchPage, setBatchPage] = useState(1);

  // Unified delegation records: every orchestrator with descendants (Hermes
  // native AND Antigravity Gemini chats launching Hermes subagents), plus
  // live manifest batches that are not already represented by a group.
  // Pure: 'now' comes from data.ts, never Date.now().
  const { groups, unreppedLive } = useMemo(() => {
    const now = data.ts;
    const sessions = data.sessions || [];
    const live = data.live || [];

    const groupList: GroupRecord[] = [];
    for (const o of data.orchestrators || []) {
      const subs = collectDescendants(o.id, sessions).filter((k) => !isContextEntry(k));
      if (!subs.length) continue;

      const orchPlatform: 'hermes' | 'antigravity' =
        o.platform === 'antigravity' ? 'antigravity' : 'hermes';
      const isCross =
        orchPlatform === 'antigravity' ||
        subs.some((s) => (s.platform ?? 'hermes') !== orchPlatform);

      let running = 0;
      let queued = 0;
      let done = 0;
      let failed = 0;
      let subTokens = 0;
      let minStart: number | null = null;
      let maxEnd: number | null = null;

      for (const s of subs) {
        const st = statusOf(s);
        if (st === 'running') running++;
        else if (st === 'queued') queued++;
        else if (st === 'failed') failed++;
        else done++;

        subTokens += (s.input_tokens || 0) + (s.output_tokens || 0);
        if (s.started_at != null && (minStart == null || s.started_at < minStart)) {
          minStart = s.started_at;
        }
        const end = s.ended_at ?? (st === 'running' || st === 'queued' ? now : null);
        if (end != null && (maxEnd == null || end > maxEnd)) maxEnd = end;
      }

      const orchTokens = o.tokens || (o.input_tokens || 0) + (o.output_tokens || 0);
      const searchText = [
        o.title || '',
        o.model,
        o.id,
        shortId(o.id),
        ...subs.map((s) =>
          [
            plainTitle(s),
            s.model,
            s.id,
            s.title || '',
            s.goal || '',
            s.live_goal || '',
            s.goal_preview || '',
            describeSubagentActivity(s),
          ].join(' ')
        ),
      ]
        .join(' ')
        .toLowerCase();

      groupList.push({
        key: o.id,
        orch: o,
        orchPlatform,
        isCross,
        subs,
        running,
        queued,
        done,
        failed,
        totalTokens: orchTokens + subTokens,
        minStart,
        maxEnd,
        searchText,
      });
    }

    groupList.sort((a, b) => {
      const ar = a.running > 0 ? 0 : 1;
      const br = b.running > 0 ? 0 : 1;
      if (ar !== br) return ar - br;
      return (b.maxEnd || 0) - (a.maxEnd || 0);
    });

    // Live manifest batches not cleanly represented by a group above.
    const representedParents = new Set(groupList.map((g) => g.key));
    const representedSubs = new Set<string>();
    for (const g of groupList) for (const s of g.subs) representedSubs.add(s.id);
    const liveRest = live.filter((d) => {
      if (d.parent_session_id && representedParents.has(d.parent_session_id)) return false;
      return !(d.tasks || []).some((t) => t.session_id && representedSubs.has(t.session_id));
    });

    return { groups: groupList, unreppedLive: liveRest };
  }, [data]);

  // KPI aggregates over the unified records.
  const kpis = useMemo(() => {
    let activeLive = 0;
    let queuedLive = 0;
    let doneAll = 0;
    let failedAll = 0;
    let durSum = 0;
    let durN = 0;

    for (const g of groups) {
      activeLive += g.running;
      queuedLive += g.queued;
      doneAll += g.done;
      failedAll += g.failed;
      for (const s of g.subs) {
        if (s.started_at && s.ended_at && s.ended_at >= s.started_at) {
          durSum += s.ended_at - s.started_at;
          durN++;
        }
      }
    }
    for (const d of unreppedLive) {
      for (const t of d.tasks || []) {
        const st = statusOf(t);
        if (st === 'running') activeLive++;
        else if (st === 'queued') queuedLive++;
        else if (st === 'failed') failedAll++;
        else if (st === 'done') doneAll++;
      }
    }

    const rate = doneAll + failedAll ? Math.round((100 * doneAll) / (doneAll + failedAll)) : null;
    return {
      groupCount: groups.length,
      batchCount: unreppedLive.length,
      activeLive,
      queuedLive,
      doneAll,
      failedAll,
      rate,
      avgDurationSec: durN ? durSum / durN : null,
      finishedRuns: durN,
    };
  }, [groups, unreppedLive]);

  const q = query.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    return groups.filter((g) => {
      if (platformFilter === 'cross' && !g.isCross) return false;
      if (platformFilter === 'hermes' && g.isCross) return false;
      if (statusFilter !== 'all' && g[statusFilter] === 0) return false;
      if (q && !g.searchText.includes(q)) return false;
      return true;
    });
  }, [groups, platformFilter, statusFilter, q]);

  const filteredLive = useMemo(() => {
    return unreppedLive.filter((d) => {
      const text = [
        d.id,
        shortId(d.id),
        d.model,
        d.provider,
        ...(d.tasks || []).map((t) => `${t.goal} ${t.model} ${t.tail}`),
      ]
        .join(' ')
        .toLowerCase();
      if (q && !text.includes(q)) return false;
      if (statusFilter !== 'all') {
        const has = (d.tasks || []).some((t) => statusOf(t) === statusFilter);
        if (!has) return false;
      }
      return true;
    });
  }, [unreppedLive, q, statusFilter]);

  const nothingShown = filteredGroups.length === 0 && filteredLive.length === 0;

  const totalGroupPages = Math.max(1, Math.ceil(filteredGroups.length / pageSize));
  const safeGroupPage = Math.min(groupPage, totalGroupPages);
  const pageGroups = filteredGroups.slice(
    (safeGroupPage - 1) * pageSize,
    safeGroupPage * pageSize
  );

  const totalBatchPages = Math.max(1, Math.ceil(filteredLive.length / pageSize));
  const safeBatchPage = Math.min(batchPage, totalBatchPages);
  const pageLive = filteredLive.slice(
    (safeBatchPage - 1) * pageSize,
    safeBatchPage * pageSize
  );

  const toggleGroup = (key: string) => {
    setExpandedOverrides((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleBatch = (id: string) => {
    const key = 'batch:' + id;
    setExpandedOverrides((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-3.5">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <KpiCard
          icon={<Layers className="w-3.5 h-3.5" />}
          label="Orchestration Groups / Batches"
          value={String(kpis.groupCount)}
          sub={`+ ${kpis.batchCount} live manifest batch${kpis.batchCount === 1 ? '' : 'es'}`}
        />
        <KpiCard
          icon={<Radio className="w-3.5 h-3.5" />}
          label="Active Live Subagents"
          value={String(kpis.activeLive)}
          sub={kpis.queuedLive ? `${kpis.queuedLive} queued behind them` : 'nothing queued'}
          tone={kpis.activeLive > 0 ? 'mint' : undefined}
        />
        <KpiCard
          icon={<Check className="w-3.5 h-3.5" />}
          label="Success Rate (done vs failed)"
          value={kpis.rate == null ? '—' : `${kpis.rate}%`}
          sub={`${kpis.doneAll} done · ${kpis.failedAll} failed`}
          tone={kpis.rate != null && kpis.rate < 80 ? 'rose' : 'mint'}
        />
        <KpiCard
          icon={<Clock className="w-3.5 h-3.5" />}
          label="Avg Subagent Duration"
          value={kpis.avgDurationSec == null ? '—' : fmtT(kpis.avgDurationSec)}
          sub={`across ${kpis.finishedRuns} finished run${kpis.finishedRuns === 1 ? '' : 's'}`}
        />
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-2.5 flex-wrap">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-[rgba(167,139,250,.14)] bg-[#121124]/80">
          {(['all', 'running', 'done', 'failed'] as const).map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={cn(
                'px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-all capitalize',
                statusFilter === val
                  ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_12px_rgba(167,139,250,.24)]'
                  : 'text-[#918da6] hover:text-[#e9e5f7]'
              )}
            >
              {val === 'all' ? 'All' : val}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-[rgba(167,139,250,.14)] bg-[#121124]/80">
          {(
            [
              ['all', 'All'],
              ['cross', 'Cross-Platform Agy → Hermes'],
              ['hermes', 'Hermes Native'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setPlatformFilter(val)}
              className={cn(
                'px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-all',
                platformFilter === val
                  ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold shadow-[0_0_12px_rgba(167,139,250,.24)]'
                  : 'text-[#918da6] hover:text-[#e9e5f7]'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="relative ml-auto">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#7b7790] pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, model, goal, id…"
            className="w-[240px] bg-[#141223] border border-[rgba(167,139,250,.18)] rounded-lg pl-8 pr-3 py-1.5 text-[12px] text-[#e9e5f7] outline-none placeholder:text-[#7b7790] focus:border-[rgba(167,139,250,.38)] transition-colors"
          />
        </div>
        <span className="text-[11px] text-[#7b7790] tabular-nums">
          {filteredGroups.length} group{filteredGroups.length === 1 ? '' : 's'} ·{' '}
          {filteredLive.length} batch{filteredLive.length === 1 ? '' : 'es'}
        </span>
      </div>

      {nothingShown && (
        <div className="text-[12.5px] text-[#7b7790] text-center py-8 rounded-xl border border-dashed border-[rgba(167,139,250,.14)]">
          No delegations match the current filters
        </div>
      )}

      {/* Orchestrator groups with relative Gantt timelines */}
      {pageGroups.map((g) => {
        const expanded = Boolean(expandedOverrides[g.key]);
        const o = g.orch;
        const isLiveGroup = g.running > 0 || g.queued > 0 || !o.ended_at;
        const span =
          g.minStart != null && g.maxEnd != null ? Math.max(1, g.maxEnd - g.minStart) : 0;

        const rows =
          statusFilter === 'all' ? g.subs : g.subs.filter((s) => statusOf(s) === statusFilter);
        const sortedRows = [...rows].sort(
          (a, b) => (a.started_at ?? Number.MAX_SAFE_INTEGER) - (b.started_at ?? Number.MAX_SAFE_INTEGER)
        );

        return (
          <Card
            key={g.key}
            className={cn(
              'overflow-hidden transition-all',
              isLiveGroup
                ? 'border-[rgba(46,230,160,.26)] shadow-[0_0_26px_rgba(46,230,160,.07)]'
                : ''
            )}
          >
            {/* Group header */}
            <div className="flex items-center gap-2.5 flex-wrap px-3.5 py-3">
              <button
                type="button"
                onClick={() => toggleGroup(g.key)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                <ChevronDown
                  className={cn(
                    'w-4 h-4 flex-shrink-0 text-[#7b7790] transition-transform',
                    !expanded && '-rotate-90'
                  )}
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 flex-wrap">
                    <span
                      className="font-semibold text-[13px] text-[#e9e5f7] truncate max-w-[360px]"
                      title={o.title || ''}
                    >
                      {o.title || o.model}
                    </span>
                    <PlatformTag platform={g.orchPlatform} cross={g.isCross} />
                    {isLiveGroup && (
                      <span className="inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[.1em] text-[#2ee6a0]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-blink shadow-[0_0_8px_rgba(46,230,160,.9)]" />
                        live
                      </span>
                    )}
                  </span>
                  <span className="block text-[11px] text-[#918da6] font-mono truncate mt-0.5">
                    {o.model} · {shortId(o.id)} · {g.subs.length} subagent
                    {g.subs.length === 1 ? '' : 's'}
                  </span>
                </span>
              </button>

              <div className="flex items-center gap-2 flex-wrap ml-auto">
                {g.running > 0 && (
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0] tabular-nums">
                    {g.running} running
                  </span>
                )}
                {g.queued > 0 && (
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[rgba(224,179,65,.10)] text-[#e0b341] tabular-nums">
                    {g.queued} queued
                  </span>
                )}
                {g.done > 0 && (
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.12)] text-[#c9a8f7] tabular-nums">
                    {g.done} done
                  </span>
                )}
                {g.failed > 0 && (
                  <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[rgba(240,69,122,.12)] text-[#f0457a] tabular-nums">
                    {g.failed} failed
                  </span>
                )}
                <span className="text-[10.5px] text-[#918da6] font-mono tabular-nums">
                  {fmtTok(g.totalTokens)} tok
                </span>
                <span className="text-[10.5px] text-[#7b7790] font-mono tabular-nums">
                  {fmtDuration(g.minStart, g.maxEnd)}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenTokenFlow(o.id)}
                  className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.20)] bg-[rgba(167,139,250,.08)] text-[#c9a8f7] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.38)] cursor-pointer transition-colors"
                >
                  <Activity className="w-3 h-3" />
                  Token Flow
                </button>
                <button
                  type="button"
                  onClick={() => onInspect('orch', o.id)}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border border-[rgba(167,139,250,.14)] text-[#918da6] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.30)] cursor-pointer transition-colors"
                  title="Open inspector"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  Inspect
                </button>
              </div>
            </div>

            {/* Expanded: relative local Gantt */}
            {expanded && (
              <div className="border-t border-[rgba(167,139,250,.10)] px-3.5 py-3 space-y-1.5">
                {span > 0 && g.minStart != null && g.maxEnd != null ? (
                  <>
                    {/* Time axis: 0s / mid / end markers */}
                    <div className="flex items-center gap-3">
                      <div className="w-[300px] flex-shrink-0 text-[9.5px] uppercase tracking-[.08em] text-[#7b7790] truncate">
                        subagent · relative time
                      </div>
                      <div className="relative flex-1 h-3.5 text-[9px] font-mono text-[#7b7790] tabular-nums">
                        <span className="absolute left-0 top-0">0s</span>
                        <span className="absolute left-1/2 -translate-x-1/2 top-0">
                          {fmtT(span / 2)}
                        </span>
                        <span className="absolute right-0 top-0">{fmtT(span)}</span>
                      </div>
                    </div>

                    {sortedRows.length === 0 && (
                      <div className="text-[11.5px] text-[#7b7790] text-center py-3">
                        no subagents match this status filter
                      </div>
                    )}

                    {sortedRows.map((s) => {
                      const st = statusOf(s);
                      const start = s.started_at ?? g.minStart ?? data.ts;
                      const end = s.ended_at ?? (st === 'done' || st === 'failed' ? start : data.ts);
                      const leftPct = Math.max(0, Math.min(100, ((start - (g.minStart ?? start)) / span) * 100));
                      const widthPct = Math.max(
                        2,
                        Math.min(100 - leftPct, ((Math.max(end, start + 1) - start) / span) * 100)
                      );
                      const title = plainTitle(s);
                      const activity =
                        describeSubagentActivity(s) ||
                        cleanTaskText(s.live_goal || s.goal_preview || s.goal || '');
                      const tokens = (s.input_tokens || 0) + (s.output_tokens || 0);
                      const subPlatform = s.platform ?? 'hermes';

                      return (
                        <div
                          key={s.id}
                          onClick={() => onInspect('sub', s.id)}
                          title="Open inspector"
                          className={cn(
                            'flex items-center gap-3 rounded-lg border px-2.5 py-2 cursor-pointer transition-colors hover:border-[rgba(167,139,250,.38)]',
                            ROW_ACCENT[st]
                          )}
                        >
                          {/* Row detail column */}
                          <div className="w-[300px] flex-shrink-0 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-[12px] text-[#e9e5f7] truncate max-w-[190px]" title={title}>
                                {title}
                              </span>
                              <Badge variant={st}>{st}</Badge>
                              <span
                                className={cn(
                                  'text-[8.5px] font-mono uppercase px-1 py-0.5 rounded',
                                  subPlatform === 'antigravity'
                                    ? 'bg-[rgba(167,139,250,.14)] text-[#c9a8f7]'
                                    : 'bg-[rgba(46,230,160,.10)] text-[#2ee6a0]'
                                )}
                              >
                                {subPlatform === 'antigravity' ? 'agy' : 'hermes'}
                              </span>
                            </div>
                            {activity && (
                              <div
                                className={cn(
                                  'text-[10.5px] truncate mt-0.5',
                                  st === 'running'
                                    ? 'text-[#2ee6a0]'
                                    : st === 'failed'
                                      ? 'text-[#f0457a]'
                                      : 'text-[#918da6]'
                                )}
                                title={activity}
                              >
                                {activity}
                              </div>
                            )}
                            <div className="flex items-center gap-2 flex-wrap text-[9.5px] font-mono text-[#7b7790] tabular-nums mt-0.5">
                              <span>{s.started_at ? clock(s.started_at) : '—'}</span>
                              <span className="text-[#918da6]">
                                {fmtDuration(s.started_at, s.ended_at ?? data.ts)}
                              </span>
                              <span>{fmtTok(tokens)} tok</span>
                              <span>{s.tool_call_count || 0} tools</span>
                              <span className="truncate max-w-[110px]" title={s.model}>
                                {s.model}
                              </span>
                            </div>
                          </div>

                          {/* Gantt track */}
                          <div className="relative flex-1 h-5 rounded-md bg-[rgba(124,98,205,.06)] min-w-[80px]">
                            <span className="absolute inset-y-0 left-0 w-px bg-[rgba(167,139,250,.12)]" aria-hidden="true" />
                            <span className="absolute inset-y-0 left-1/2 w-px bg-[rgba(167,139,250,.08)]" aria-hidden="true" />
                            <span className="absolute inset-y-0 right-0 w-px bg-[rgba(167,139,250,.12)]" aria-hidden="true" />
                            <div
                              className={cn(
                                'absolute top-1 bottom-1 rounded-full transition-all duration-500',
                                BAR_STYLES[st],
                                st === 'running' && 'animate-breathe-fast'
                              )}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </>
                ) : (
                  <div className="text-[11.5px] text-[#7b7790] text-center py-3">
                    no timed subagents to plot in this group
                  </div>
                )}
              </div>
            )}
          </Card>
        );
      })}

      {filteredGroups.length > pageSize && (
        <DataPagination
          page={safeGroupPage}
          totalItems={filteredGroups.length}
          pageSize={pageSize}
          onPageChange={setGroupPage}
        />
      )}

      {/* Live Delegation Manifest Batches */}
      {filteredLive.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-[11px] uppercase tracking-[.08em] text-[#918da6]">
            <Radio className="w-3.5 h-3.5 text-[#2ee6a0]" />
            Live Delegation Manifest Batches
            <span className="text-[#7b7790] normal-case tracking-normal">
              ({filteredLive.length})
            </span>
          </div>
          {pageLive.map((d) => {
            const tasks = d.tasks || [];
            const doneN = tasks.filter((t) => statusOf(t) === 'done').length;
            const failedN = tasks.filter((t) => statusOf(t) === 'failed').length;
            const progress = tasks.length ? ((doneN + failedN) / tasks.length) * 100 : 0;
            const startedSec = parseStarted(d.started);
            const completedSec = parseStarted(d.completed);
            const batchExpanded = Boolean(expandedOverrides['batch:' + d.id]);

            return (
              <Card
                key={d.id}
                className={cn(
                  'p-3.5',
                  d.running
                    ? 'border-[rgba(46,230,160,.34)] shadow-[0_0_24px_rgba(46,230,160,.08)]'
                    : ''
                )}
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => toggleBatch(d.id)}
                    title={batchExpanded ? 'Collapse tasks' : 'Expand tasks'}
                    className="inline-flex items-center justify-center flex-shrink-0 cursor-pointer text-[#7b7790] hover:text-[#e9e5f7] transition-colors"
                  >
                    <ChevronDown
                      className={cn('w-4 h-4 transition-transform', !batchExpanded && '-rotate-90')}
                    />
                  </button>
                  <Badge variant={d.running ? 'running' : doneN + failedN === tasks.length ? 'done' : 'waiting'}>
                    {d.running ? 'running' : 'completed'}
                  </Badge>
                  <span className="font-mono text-[11.5px] text-[#e9e5f7]" title={d.id}>
                    {shortId(d.id)}
                  </span>
                  <span className="text-[11px] text-[#918da6] font-mono truncate">
                    {d.model || '—'}
                    {d.provider ? ` @ ${d.provider}` : ''}
                  </span>
                  <span className="text-[10.5px] text-[#7b7790] font-mono tabular-nums ml-auto">
                    {startedSec ? clock(startedSec) : d.started || '—'}
                    {completedSec ? ` → ${clock(completedSec)}` : d.running ? ' → …' : ''}
                  </span>
                  <span className="text-[10.5px] text-[#918da6] font-mono tabular-nums">
                    {doneN + failedN}/{tasks.length} tasks
                  </span>
                </div>

                {/* Relative batch progress */}
                <div className="h-1.5 rounded-full bg-[rgba(124,98,205,.10)] mt-2 overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-500',
                      failedN > 0
                        ? 'bg-gradient-to-r from-[#f0457a] to-[#e0b341]'
                        : 'bg-gradient-to-r from-[#c9a8f7] to-[#2ee6a0]'
                    )}
                    style={{ width: `${Math.max(progress, tasks.length ? 2 : 0)}%` }}
                  />
                </div>

                {batchExpanded && (
                  <div className="mt-2.5 space-y-1.5">
                  {tasks.map((t) => {
                    const tst = statusOf(t);
                    const clickable = Boolean(t.session_id);
                    return (
                      <div
                        key={`${d.id}-${t.index}`}
                        onClick={clickable ? () => onInspect('sub', t.session_id as string) : undefined}
                        className={cn(
                          'rounded-lg border border-[rgba(167,139,250,.10)] bg-[rgba(124,98,205,.04)] px-2.5 py-2',
                          clickable && 'cursor-pointer hover:border-[rgba(167,139,250,.34)] transition-colors'
                        )}
                      >
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.12)] text-[#c9a8f7] flex-shrink-0">
                            #{t.index}
                          </span>
                          <span
                            className="font-semibold text-[11.5px] text-[#e9e5f7] min-w-0 flex-1"
                            title={cleanTaskText(t.goal)}
                          >
                            {plainTitle(t)}
                          </span>
                          <Badge variant={tst}>{tst}</Badge>
                          <span className="text-[10px] text-[#918da6] font-mono flex-shrink-0">
                            {t.model || d.model}
                          </span>
                          <span className="text-[9.5px] text-[#7b7790] font-mono tabular-nums flex-shrink-0">
                            {fmtTok(t.log_bytes)}B log
                          </span>
                        </div>
                        {(t.tail || t.goal) && (
                          <div className="mt-1 space-y-0.5">
                            {t.tail && (
                              <div
                                className={cn(
                                  'text-[10.5px] font-mono truncate flex items-center gap-1.5',
                                  tst === 'running' ? 'text-[#2ee6a0]' : 'text-[#918da6]'
                                )}
                                title={t.tail}
                              >
                                {tst === 'running' && (
                                  <span className="w-[5px] h-[5px] rounded-full flex-shrink-0 bg-[#2ee6a0] animate-breathe-fast" />
                                )}
                                <span className="truncate">{t.tail}</span>
                              </div>
                            )}
                            {t.goal && !t.tail && (
                              <div className="text-[10.5px] text-[#7b7790] truncate" title={t.goal}>
                                {cleanTaskText(t.goal)}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                )}
              </Card>
            );
          })}

          {filteredLive.length > pageSize && (
            <DataPagination
              page={safeBatchPage}
              totalItems={filteredLive.length}
              pageSize={pageSize}
              onPageChange={setBatchPage}
            />
          )}
        </div>
      )}
    </div>
  );
}