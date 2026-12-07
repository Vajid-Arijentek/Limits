'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Cpu,
  History,
  Layers,
  Search,
  X,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DataPagination } from '@/components/ui/pagination';
import {
  OrchestratorSession,
  Stats,
  SubagentSession,
  ago,
  cleanTaskText,
  collectDescendants,
  describeSubagentActivity,
  fmtDuration,
  fmtT,
  fmtTok,
  isContextEntry,
  plainTitle,
  shortId,
  statusOf,
} from '@/lib/fleet';

interface HistoryPanelProps {
  data: Stats;
  onInspect: (kind: 'orch' | 'sub', id: string) => void;
  onOpenTokenFlow: (sessionId: string) => void;
  pageSize?: number;
}

interface ChatHistoryEntry {
  orch: OrchestratorSession;
  descendants: SubagentSession[];
  subModels: string[];
  orchTokens: number;
  orchIn: number;
  orchOut: number;
  subTokens: number;
  subIn: number;
  subOut: number;
  subCache: number;
  grandTotal: number;
  subDurationSec: number;
  orchSpanSec: number | null;
}

export function HistoryPanel({
  data,
  onInspect,
  onOpenTokenFlow,
  pageSize = 5,
}: HistoryPanelProps) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'with_subs' | 'all'>('with_subs');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);

  const entries: ChatHistoryEntry[] = useMemo(() => {
    const orchestrators = data.orchestrators || [];
    const sessions = data.sessions || [];

    return [...orchestrators]
      .sort(
        (a, b) =>
          (b.last_activity || b.started_at || 0) - (a.last_activity || a.started_at || 0)
      )
      .map((o) => {
        const descendants = collectDescendants(o.id, sessions).sort(
          (a, b) => (b.started_at || 0) - (a.started_at || 0)
        );
        const orchIn = o.input_tokens || 0;
        const orchOut = o.output_tokens || 0;
        const orchTokens = o.tokens || orchIn + orchOut;

        let subIn = 0;
        let subOut = 0;
        let subCache = 0;
        let subDurationSec = 0;
        const modelSet = new Set<string>();

        for (const s of descendants) {
          subIn += s.input_tokens || 0;
          subOut += s.output_tokens || 0;
          subCache += s.cache_read_tokens || 0;
          if (s.model) modelSet.add(s.model);
          if (s.started_at && s.ended_at && s.ended_at >= s.started_at) {
            subDurationSec += s.ended_at - s.started_at;
          }
        }

        const subTokens = subIn + subOut;
        const grandTotal = orchTokens + subTokens;
        const endTs = o.ended_at || o.last_activity || null;
        const orchSpanSec =
          o.started_at && endTs && endTs >= o.started_at ? endTs - o.started_at : null;

        return {
          orch: o,
          descendants,
          subModels: Array.from(modelSet),
          orchTokens,
          orchIn,
          orchOut,
          subTokens,
          subIn,
          subOut,
          subCache,
          grandTotal,
          subDurationSec,
          orchSpanSec,
        };
      });
  }, [data.orchestrators, data.sessions]);

  const withSubsCount = useMemo(
    () => entries.filter((e) => e.descendants.length > 0).length,
    [entries]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (scope === 'with_subs' && withSubsCount > 0 && e.descendants.length === 0) {
        return false;
      }
      if (!q) return true;
      const orchHay = `${e.orch.title || ''} ${e.orch.model} ${e.orch.billing_provider || ''} ${e.orch.id}`.toLowerCase();
      if (orchHay.includes(q)) return true;
      return e.descendants.some((s) =>
        `${plainTitle(s)} ${s.title || ''} ${s.model} ${s.id} ${s.goal_preview || ''}`
          .toLowerCase()
          .includes(q)
      );
    });
  }, [entries, scope, withSubsCount, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageEntries = filtered.slice(
    (safePage - 1) * pageSize,
    safePage * pageSize
  );

  const summary = useMemo(() => {
    let totalSubs = 0;
    let totalTokens = 0;
    let totalOrchTokens = 0;
    let totalSubTokens = 0;
    let totalSubTime = 0;

    for (const e of filtered) {
      totalSubs += e.descendants.length;
      totalTokens += e.grandTotal;
      totalOrchTokens += e.orchTokens;
      totalSubTokens += e.subTokens;
      totalSubTime += e.subDurationSec;
    }
    return {
      chats: filtered.length,
      totalSubs,
      totalTokens,
      totalOrchTokens,
      totalSubTokens,
      totalSubTime,
    };
  }, [filtered]);

  const isExpanded = (id: string) => Boolean(expandedIds[id]);

  const toggleExpand = (id: string, current: boolean) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !current }));
  };

  return (
    <div className="space-y-3.5">
      {/* Search & Scope Bar */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative flex-1 min-w-[220px] max-w-[420px] flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[rgba(167,139,250,.18)] bg-[#141223]">
          <Search className="w-3.5 h-3.5 text-[#7b7790] flex-shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chat, context, orchestrator or subagent model…"
            className="w-full border-none bg-transparent text-[#e9e5f7] text-[12px] py-0.5 outline-none placeholder:text-[#5c5775]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-[#7b7790] hover:text-[#e9e5f7] cursor-pointer"
              aria-label="Clear history search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => setScope('with_subs')}
            className={`px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
              scope === 'with_subs'
                ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] border-transparent font-semibold'
                : 'border-[rgba(167,139,250,.14)] bg-[#141223] text-[#918da6] hover:text-[#e9e5f7]'
            }`}
          >
            With subagents ({withSubsCount})
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
              scope === 'all'
                ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] border-transparent font-semibold'
                : 'border-[rgba(167,139,250,.14)] bg-[#141223] text-[#918da6] hover:text-[#e9e5f7]'
            }`}
          >
            All chats ({entries.length})
          </button>
        </div>
      </div>

      {/* Grand Totals Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Chats / Runs</div>
          <div className="text-[20px] font-light tabular-nums text-[#e9e5f7] mt-0.5">
            {summary.chats}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {summary.totalSubs} subagents &amp; contexts
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Grand Total Tokens</div>
          <div className="text-[20px] font-light tabular-nums text-[#c9a8f7] mt-0.5">
            {fmtTok(summary.totalTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5 tabular-nums">
            Orch {fmtTok(summary.totalOrchTokens)} · Subs {fmtTok(summary.totalSubTokens)}
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Subagents Tokens</div>
          <div className="text-[20px] font-light tabular-nums text-[#2ee6a0] mt-0.5">
            {fmtTok(summary.totalSubTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {summary.totalTokens > 0
              ? `${Math.round((100 * summary.totalSubTokens) / summary.totalTokens)}% of total`
              : '0% of total'}
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Subagent Compute Time</div>
          <div className="text-[20px] font-light tabular-nums text-[#e9e5f7] mt-0.5">
            {fmtT(summary.totalSubTime)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">cumulative result time</div>
        </Card>
      </div>

      {/* History List */}
      {filtered.length === 0 ? (
        <div className="text-[12.5px] text-[#7b7790] text-center py-8 border border-dashed border-[rgba(167,139,250,.14)] rounded-xl">
          No matching history runs found
        </div>
      ) : (
        <div className="space-y-3">
          {pageEntries.map((entry) => {
            const {
              orch,
              descendants,
              subModels,
              orchTokens,
              orchIn,
              orchOut,
              subTokens,
              subIn,
              subOut,
              grandTotal,
              subDurationSec,
              orchSpanSec,
            } = entry;
            const expanded = isExpanded(orch.id);
            const orchSharePct =
              grandTotal > 0 ? Math.round((100 * orchTokens) / grandTotal) : 100;
            const subSharePct = 100 - orchSharePct;

            return (
              <Card
                key={orch.id}
                className="p-3.5 border-[rgba(167,139,250,.16)] hover:border-[rgba(167,139,250,.28)] transition-colors space-y-3"
              >
                {/* Orchestrator / Chat Header */}
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <History className="w-3.5 h-3.5 text-[#c9a8f7] flex-shrink-0" />
                      <h4
                        className="text-[13.5px] font-semibold text-[#e9e5f7] truncate max-w-[520px]"
                        title={orch.title || orch.model}
                      >
                        {orch.title || orch.model}
                      </h4>
                      {orch.platform === 'antigravity' && (
                        <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.16)] text-[#c9a8f7]">
                          antigravity
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-[#7b7790]">
                        {shortId(orch.id)}
                      </span>
                      {orch.started_at && (
                        <span className="text-[10.5px] text-[#7b7790]">
                          · {ago(orch.started_at)}
                        </span>
                      )}
                    </div>

                    {/* Model Roles: Orchestrator vs Subagent Models */}
                    <div className="flex items-center gap-2 flex-wrap text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[rgba(167,139,250,.14)] border border-[rgba(167,139,250,.25)] text-[#e9e5f7] font-mono">
                        <Cpu className="w-3 h-3 text-[#c9a8f7]" />
                        <span>Orchestrator: {orch.model}</span>
                        {orch.billing_provider && (
                          <span className="text-[#918da6]">@{orch.billing_provider}</span>
                        )}
                      </span>

                      {subModels.length > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[rgba(46,230,160,.10)] border border-[rgba(46,230,160,.24)] text-[#2ee6a0] font-mono">
                          <Layers className="w-3 h-3" />
                          <span>
                            Subagents ({descendants.length}): {subModels.join(', ')}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[10.5px] text-[#7b7790]">No subagents spawned</span>
                      )}
                    </div>
                  </div>

                  {/* Quick Actions */}
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenTokenFlow(orch.id)}
                      className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.18)] bg-[rgba(167,139,250,.08)] text-[#c9a8f7] hover:text-[#e9e5f7] cursor-pointer"
                    >
                      <Activity className="w-3 h-3" />
                      <span>Token flow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspect('orch', orch.id)}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border border-[rgba(167,139,250,.14)] text-[#918da6] hover:text-[#e9e5f7] cursor-pointer"
                      title="Inspect orchestrator"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Token & Time Summary Strip for this Chat */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-xl bg-[rgba(124,98,205,.05)] border border-[rgba(167,139,250,.10)]">
                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-[#7b7790]">
                      Total Used (All)
                    </div>
                    <div className="text-[16px] font-semibold tabular-nums text-[#e9e5f7]">
                      {fmtTok(grandTotal)}
                    </div>
                    <div className="text-[10px] text-[#7b7790] tabular-nums">
                      ↓{fmtTok(orchIn + subIn)} · ↑{fmtTok(orchOut + subOut)}
                    </div>
                  </div>

                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-[#7b7790]">
                      Orchestrator Used
                    </div>
                    <div className="text-[16px] font-light tabular-nums text-[#c9a8f7]">
                      {fmtTok(orchTokens)}
                    </div>
                    <div className="text-[10px] text-[#7b7790] tabular-nums">
                      {orchSharePct}% · {orch.api_call_count || 0} api
                    </div>
                  </div>

                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-[#7b7790]">
                      Subagents Used
                    </div>
                    <div className="text-[16px] font-light tabular-nums text-[#2ee6a0]">
                      {fmtTok(subTokens)}
                    </div>
                    <div className="text-[10px] text-[#7b7790] tabular-nums">
                      {subSharePct}% across {descendants.length} runs
                    </div>
                  </div>

                  <div>
                    <div className="text-[9.5px] uppercase tracking-wider text-[#7b7790]">
                      Time Taken
                    </div>
                    <div className="text-[16px] font-light tabular-nums text-[#e9e5f7] flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#918da6]" />
                      <span>
                        {subDurationSec > 0
                          ? fmtT(subDurationSec)
                          : orchSpanSec != null
                            ? fmtT(orchSpanSec)
                            : '—'}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#7b7790] tabular-nums">
                      {orchSpanSec != null ? `chat span ${fmtT(orchSpanSec)}` : 'subagent compute'}
                    </div>
                  </div>
                </div>

                {/* Orchestrator vs Subagents Token Split Bar */}
                {grandTotal > 0 && descendants.length > 0 && (
                  <div className="space-y-1">
                    <div className="h-1.5 rounded-full bg-[rgba(124,98,205,.10)] overflow-hidden flex">
                      <div
                        className="h-full bg-[#c9a8f7]/80"
                        style={{ width: `${orchSharePct}%` }}
                        title={`Orchestrator: ${fmtTok(orchTokens)} (${orchSharePct}%)`}
                      />
                      <div
                        className="h-full bg-[#2ee6a0]/80"
                        style={{ width: `${subSharePct}%` }}
                        title={`Subagents: ${fmtTok(subTokens)} (${subSharePct}%)`}
                      />
                    </div>
                  </div>
                )}

                {/* Expandable Subagent & Context Breakdown */}
                {descendants.length > 0 && (
                  <div>
                    <button
                      type="button"
                      onClick={() => toggleExpand(orch.id, expanded)}
                      className="flex items-center gap-1.5 text-[11px] font-medium text-[#c9a8f7] hover:text-[#e9e5f7] cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                      <span>
                        {expanded ? 'Hide' : 'Show'} {descendants.length} subagent &amp; context run
                        {descendants.length !== 1 ? 's' : ''}
                      </span>
                    </button>

                    {expanded && (
                      <div className="mt-2.5 pl-3 border-l border-[rgba(167,139,250,.20)] space-y-2">
                        {descendants.map((s) => {
                          const st = statusOf(s);
                          const isCtx = isContextEntry(s);
                          const sIn = s.input_tokens || 0;
                          const sOut = s.output_tokens || 0;
                          const sTot = sIn + sOut;
                          const sCache = s.cache_read_tokens || 0;
                          const sPct =
                            grandTotal > 0 ? Math.round((100 * sTot) / grandTotal) : 0;
                          const dur =
                            st === 'running'
                              ? s.started_at
                                ? `running (${ago(s.started_at)})`
                                : 'running'
                              : fmtDuration(s.started_at, s.ended_at);
                          const goal = cleanTaskText(s.live_goal || s.goal_preview || '');
                          const act = describeSubagentActivity(s);
                          const title = plainTitle(s);

                          return (
                            <div
                              key={s.id}
                              className="p-2.5 rounded-xl border border-[rgba(167,139,250,.12)] bg-[#0e0d1c]/70 hover:border-[rgba(167,139,250,.26)] transition-colors space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="text-[12px] font-semibold text-[#e9e5f7] truncate max-w-[260px]"
                                    title={s.title || ''}
                                  >
                                    {title}
                                  </span>
                                  <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.12)] text-[#918da6]">
                                    {isCtx ? 'context' : 'subagent'}
                                  </span>
                                  {s.platform && orch.platform && s.platform !== orch.platform && (
                                    <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0]">
                                      {s.platform}
                                    </span>
                                  )}
                                  <Badge variant={st} className="text-[9.5px] px-2 py-0">
                                    {st}
                                  </Badge>
                                </div>

                                <div className="flex items-center gap-2.5 text-[11px] font-mono">
                                  <span className="text-[#c9a8f7]">
                                    {s.model}
                                    {s.billing_provider ? `@${s.billing_provider}` : ''}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[#e9e5f7] tabular-nums">
                                    <Clock className="w-3 h-3 text-[#918da6]" />
                                    {dur}
                                  </span>
                                </div>
                              </div>

                              {/* Per-context token usage */}
                              <div className="flex items-center justify-between gap-3 flex-wrap text-[11px] tabular-nums">
                                <div className="flex items-center gap-3 flex-wrap text-[#7b7790]">
                                  <span>
                                    Total:{' '}
                                    <b className="text-[#e9e5f7] font-semibold">
                                      {fmtTok(sTot)}
                                    </b>{' '}
                                    <span className="text-[10px]">({sPct}% of chat)</span>
                                  </span>
                                  <span>
                                    ↓ <b className="text-[#c9a8f7] font-medium">{fmtTok(sIn)}</b>
                                  </span>
                                  <span>
                                    ↑ <b className="text-[#2ee6a0] font-medium">{fmtTok(sOut)}</b>
                                  </span>
                                  {sCache > 0 && (
                                    <span>
                                      cache{' '}
                                      <b className="text-[#918da6] font-medium">
                                        {fmtTok(sCache)}
                                      </b>
                                    </span>
                                  )}
                                  <span>
                                    ⚙{' '}
                                    <b className="text-[#918da6] font-medium">
                                      {s.tool_call_count || 0}
                                    </b>
                                  </span>
                                  <span>
                                    api{' '}
                                    <b className="text-[#918da6] font-medium">
                                      {s.api_call_count || 0}
                                    </b>
                                  </span>
                                </div>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onOpenTokenFlow(s.id)}
                                    className="text-[10.5px] text-[#c9a8f7] hover:underline cursor-pointer"
                                  >
                                    Token flow
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onInspect('sub', s.id)}
                                    className="text-[10.5px] text-[#918da6] hover:text-[#e9e5f7] hover:underline cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                </div>
                              </div>

                              {/* Task & Output Summary */}
                              {(goal || act) && (
                                <div className="text-[11px] text-[#918da6] space-y-0.5 pt-0.5">
                                  {goal && goal !== title && (
                                    <div className="truncate" title={goal}>
                                      <span className="text-[#7b7790]">Task: </span>
                                      {goal}
                                    </div>
                                  )}
                                  {act && act !== goal && (
                                    <div className="truncate text-[#8a86a4]" title={act}>
                                      <span className="text-[#7b7790]">Result: </span>
                                      {act}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
          <DataPagination
            page={safePage}
            totalItems={filtered.length}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      )}
    </div>
  );
}
