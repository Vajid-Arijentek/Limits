'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Cpu, Layers, Search, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ModelDropdown, ModelUsageDetail } from '@/components/model-selector';
import {
  LiveDelegation,
  OrchestratorSession,
  Stats,
  SubagentSession,
  aggregateModels,
  ago,
  cleanTaskText,
  collectDescendants,
  describeSubagentActivity,
  fmtTok,
  isContextEntry,
  plainTitle,
  shortId,
  statusOf,
} from '@/lib/fleet';
import { LayeredFlowChart, TokenFlowBottomCards } from '@/components/token-flow-infographics';

interface TokenFlowPanelProps {
  data: Stats;
  sessionFilter: string;
  onSelectSession: (id: string) => void;
  modelFilter: string;
  onSelectModel: (key: string) => void;
  onInspect: (kind: 'orch' | 'sub', id: string) => void;
}

export function TokenFlowPanel({
  data,
  sessionFilter,
  onSelectSession,
  modelFilter,
  onSelectModel,
  onInspect,
}: TokenFlowPanelProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [sessionSearch, setSessionSearch] = useState('');
  const [onlyWorkingDropdown, setOnlyWorkingDropdown] = useState(false);
  const [subStatusTab, setSubStatusTab] = useState<'all' | 'working' | 'done' | 'failed'>('working');
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDropdownOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [dropdownOpen]);

  const orchestrators = useMemo(() => data.orchestrators || [], [data.orchestrators]);
  const sessions = useMemo(() => data.sessions || [], [data.sessions]);
  const live = useMemo(() => data.live || [], [data.live]);

  const orchById = useMemo(() => {
    const map = new Map<string, OrchestratorSession>();
    for (const o of orchestrators) map.set(o.id, o);
    return map;
  }, [orchestrators]);

  const subById = useMemo(() => {
    const map = new Map<string, SubagentSession>();
    for (const s of sessions) map.set(s.id, s);
    return map;
  }, [sessions]);

  const runningSubCountByParent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      if (s.parent_session_id && statusOf(s) === 'running') {
        counts.set(s.parent_session_id, (counts.get(s.parent_session_id) || 0) + 1);
      }
    }
    return counts;
  }, [sessions]);

  const sortedOrchestrators = useMemo(() => {
    return [...orchestrators].sort((a, b) => {
      const aRun = (runningSubCountByParent.get(a.id) || 0) > 0 || !a.ended_at ? 1 : 0;
      const bRun = (runningSubCountByParent.get(b.id) || 0) > 0 || !b.ended_at ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      if ((a.children > 0 ? 1 : 0) !== (b.children > 0 ? 1 : 0)) return b.children - a.children;
      return (b.last_activity || b.started_at || 0) - (a.last_activity || a.started_at || 0);
    });
  }, [orchestrators, runningSubCountByParent]);

  const sortedSubagents = useMemo(() => {
    return sessions
      .filter((s) => !isContextEntry(s))
      .sort((a, b) => {
        const aRun = statusOf(a) === 'running' ? 1 : 0;
        const bRun = statusOf(b) === 'running' ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        return (b.started_at || 0) - (a.started_at || 0);
      });
  }, [sessions]);

  const q = sessionSearch.trim().toLowerCase();

  const filteredOrchs = useMemo(() => {
    return sortedOrchestrators.filter((o) => {
      const workingKids = runningSubCountByParent.get(o.id) || 0;
      const isWorking = workingKids > 0 || !o.ended_at;
      if (onlyWorkingDropdown && !isWorking) return false;
      if (!q) return true;
      const hay = `${o.title || ''} ${o.model} ${o.billing_provider || ''} ${o.id}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sortedOrchestrators, runningSubCountByParent, onlyWorkingDropdown, q]);

  const filteredSubs = useMemo(() => {
    return sortedSubagents.filter((s) => {
      const st = statusOf(s);
      if (onlyWorkingDropdown && st !== 'running') return false;
      if (!q) return true;
      const parentTitle = s.parent_session_id ? orchById.get(s.parent_session_id)?.title || '' : '';
      const hay = `${plainTitle(s)} ${s.title || ''} ${s.model} ${s.billing_provider || ''} ${s.id} ${parentTitle}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sortedSubagents, onlyWorkingDropdown, q, orchById]);

  const selectedOrch = sessionFilter ? orchById.get(sessionFilter) || null : null;
  const selectedSub = sessionFilter && !selectedOrch ? subById.get(sessionFilter) || null : null;
  const selectedExists = Boolean(selectedOrch || selectedSub);

  const descendants = useMemo(() => {
    if (!sessionFilter || !selectedExists) return [];
    return collectDescendants(sessionFilter, sessions).filter((s) => !isContextEntry(s));
  }, [sessionFilter, selectedExists, sessions]);

  const treeIds = useMemo(() => {
    const ids = new Set<string>();
    if (!sessionFilter || !selectedExists) return ids;
    ids.add(sessionFilter);
    for (const d of descendants) ids.add(d.id);
    return ids;
  }, [sessionFilter, selectedExists, descendants]);

  const matchingLiveDelegations: LiveDelegation[] = useMemo(() => {
    if (!sessionFilter || !selectedExists) return [];
    return live.filter((d) => d.parent_session_id && treeIds.has(d.parent_session_id));
  }, [live, sessionFilter, selectedExists, treeIds]);

  const labelForSessionId = (id: string): string => {
    const o = orchById.get(id);
    if (o) return `${o.title || o.model} (orch)`;
    const s = subById.get(id);
    if (s) return plainTitle(s);
    return shortId(id);
  };

  const selectedLabel = selectedOrch
    ? `${selectedOrch.title || selectedOrch.model} — ${shortId(selectedOrch.id)}`
    : selectedSub
      ? `${plainTitle(selectedSub)} — ${shortId(selectedSub.id)}`
      : null;

  const selectedIsWorking = selectedOrch
    ? (runningSubCountByParent.get(selectedOrch.id) || 0) > 0 || !selectedOrch.ended_at
    : selectedSub
      ? statusOf(selectedSub) === 'running'
      : false;

  const allModels = useMemo(() => aggregateModels(data), [data]);
  const selectedModel = useMemo(
    () => (modelFilter ? allModels.find((m) => m.key === modelFilter) || null : null),
    [allModels, modelFilter]
  );
  const selectedModelKeys = useMemo(
    () => (selectedModel ? new Set([selectedModel.model]) : undefined),
    [selectedModel]
  );

  const fleetTotals = useMemo(() => {
    let total = 0;
    let input = 0;
    let output = 0;
    let cache = 0;
    for (const m of allModels) {
      total += m.totalTokens;
      input += m.inputTokens;
      output += m.outputTokens;
      cache += m.cacheReadTokens;
    }
    return { total, input, output, cache };
  }, [allModels]);

  return (
    <div className="space-y-3.5">
      {/* Searchable Session & Model Dropdowns */}
      <div className="flex items-center gap-2.5 flex-wrap">
      <div className="relative flex items-center gap-2 flex-1 min-w-[240px]" ref={dropdownRef}>
        <div className="relative flex-1">
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            className="flex items-center gap-2 w-full px-3 py-2 rounded-xl border border-[rgba(167,139,250,.18)] bg-[#141223] text-left text-[12px] cursor-pointer hover:border-[rgba(167,139,250,.34)] transition-colors"
          >
            <Search className="w-3.5 h-3.5 text-[#7b7790] flex-shrink-0" />
            {selectedLabel ? (
              <span className="flex items-center gap-2 min-w-0 flex-1">
                <span
                  className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                    selectedIsWorking ? 'bg-[#2ee6a0] animate-breathe-fast' : 'bg-[#7872a0]'
                  }`}
                />
                <span className="text-[#e9e5f7] truncate font-medium">{selectedLabel}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.14)] text-[#c9a8f7] font-mono flex-shrink-0">
                  {selectedOrch ? 'orch' : 'sub'}
                </span>
              </span>
            ) : (
              <span className="text-[#7b7790] truncate flex-1">
                Search or select a session to isolate its flow & subagents…
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#7b7790] flex-shrink-0 transition-transform ${
                dropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {dropdownOpen && (
            <div className="absolute z-50 top-full mt-1.5 w-full min-w-[320px] rounded-xl border border-[rgba(167,139,250,.22)] bg-[#0e0d1c]/97 backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,.85)] overflow-hidden animate-dd-in">
              <div className="flex items-center gap-2 px-3 py-2 border-b border-[rgba(167,139,250,.10)]">
                <Search className="w-3.5 h-3.5 text-[#7b7790] flex-shrink-0" />
                <input
                  placeholder="Search by title, model, provider, or ID…"
                  value={sessionSearch}
                  onChange={(e) => setSessionSearch(e.target.value)}
                  autoFocus
                  className="w-full border-none bg-transparent text-[#e9e5f7] text-[12px] py-0.5 outline-none placeholder:text-[#5c5775]"
                />
                {sessionSearch && (
                  <button
                    type="button"
                    onClick={() => setSessionSearch('')}
                    className="text-[#7b7790] hover:text-[#e9e5f7] cursor-pointer"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between px-3 py-1.5 border-b border-[rgba(167,139,250,.08)] bg-[rgba(124,98,205,.04)] text-[11px]">
                <span className="text-[#7b7790]">Scope</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setOnlyWorkingDropdown(false)}
                    className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                      !onlyWorkingDropdown
                        ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold'
                        : 'text-[#7b7790] hover:text-[#e9e5f7]'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setOnlyWorkingDropdown(true)}
                    className={`px-2 py-0.5 rounded cursor-pointer transition-colors flex items-center gap-1 ${
                      onlyWorkingDropdown
                        ? 'bg-[#2ee6a0]/20 text-[#2ee6a0] border border-[#2ee6a0]/35'
                        : 'text-[#7b7790] hover:text-[#e9e5f7]'
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0]" />
                    Working only
                  </button>
                </div>
              </div>

              <div className="max-h-[340px] overflow-y-auto divide-y divide-[rgba(167,139,250,.06)]">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession('');
                    setDropdownOpen(false);
                    setSessionSearch('');
                  }}
                  className={`w-full text-left px-3.5 py-2 text-[12px] cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center justify-between ${
                    !sessionFilter ? 'text-[#e9e5f7] bg-[rgba(167,139,250,.10)] font-medium' : 'text-[#918da6]'
                  }`}
                >
                  <span>All sessions (Fleet-wide flow)</span>
                  <span className="text-[10px] font-mono text-[#7b7790]">all</span>
                </button>

                {/* Orchestrators Section */}
                {filteredOrchs.length > 0 && (
                  <div className="py-1">
                    <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#7b7790]">
                      Orchestrators ({filteredOrchs.length})
                    </div>
                    {filteredOrchs.slice(0, 25).map((o) => {
                      const workingKids = runningSubCountByParent.get(o.id) || 0;
                      const isLive = workingKids > 0 || !o.ended_at;
                      return (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => {
                            onSelectSession(o.id);
                            setSubStatusTab('working');
                            setDropdownOpen(false);
                            setSessionSearch('');
                          }}
                          className={`w-full text-left px-3.5 py-2 cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center gap-2 ${
                            sessionFilter === o.id ? 'bg-[rgba(167,139,250,.12)] text-[#e9e5f7]' : 'text-[#918da6]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                              isLive ? 'bg-[#2ee6a0] animate-breathe-fast' : 'bg-[#7872a0]/60'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-[#e9e5f7]">
                              {o.title || o.model}
                            </div>
                            <div className="text-[10px] text-[#7b7790] font-mono truncate">
                              {o.model} · {shortId(o.id)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            {workingKids > 0 && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#2ee6a0]/15 text-[#2ee6a0] border border-[#2ee6a0]/30">
                                {workingKids} working
                              </span>
                            )}
                            {o.children > 0 && (
                              <span className="text-[10px] text-[#7b7790] font-mono">
                                {o.children} sub
                              </span>
                            )}
                            <span className="text-[10.5px] text-[#c9a8f7] font-mono tabular-nums">
                              {fmtTok(o.tokens || 0)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Subagents Section */}
                {filteredSubs.length > 0 && (
                  <div className="py-1">
                    <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#7b7790]">
                      Subagents ({filteredSubs.length})
                    </div>
                    {filteredSubs.slice(0, 30).map((s) => {
                      const st = statusOf(s);
                      const tok = (s.input_tokens || 0) + (s.output_tokens || 0);
                      const parent = s.parent_session_id ? orchById.get(s.parent_session_id) : null;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            onSelectSession(s.id);
                            setSubStatusTab('working');
                            setDropdownOpen(false);
                            setSessionSearch('');
                          }}
                          className={`w-full text-left px-3.5 py-2 cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center gap-2 ${
                            sessionFilter === s.id ? 'bg-[rgba(167,139,250,.12)] text-[#e9e5f7]' : 'text-[#918da6]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                              st === 'running'
                                ? 'bg-[#2ee6a0] animate-breathe-fast'
                                : st === 'failed'
                                  ? 'bg-[#f0457a]'
                                  : st === 'done'
                                    ? 'bg-[#c9a8f7]/60'
                                    : 'bg-[#7872a0]/40'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11.5px] font-medium text-[#e9e5f7]">
                              {plainTitle(s)}
                            </div>
                            <div className="text-[10px] text-[#7b7790] font-mono truncate">
                              {s.model}
                              {parent ? ` · from ${parent.title || shortId(parent.id)}` : ''}
                            </div>
                          </div>
                          <span className="text-[10.5px] text-[#c9a8f7] font-mono flex-shrink-0 tabular-nums">
                            {fmtTok(tok)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {filteredOrchs.length === 0 && filteredSubs.length === 0 && (
                  <div className="px-4 py-6 text-center text-[12px] text-[#7b7790]">
                    No matching sessions found
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {sessionFilter && (
          <button
            type="button"
            onClick={() => onSelectSession('')}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-[rgba(167,139,250,.16)] bg-[#141223] text-[11.5px] text-[#918da6] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.32)] cursor-pointer transition-colors"
            title="Clear session filter"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">All sessions</span>
          </button>
        )}
      </div>

      {/* Model Selector Dropdown (Hermes + Antigravity) */}
      <div className="flex-1 min-w-[230px]">
        <ModelDropdown
          models={allModels}
          selectedKey={modelFilter}
          onSelect={(k) => {
            onSelectModel(k);
            if (k) onSelectSession('');
          }}
        />
      </div>
      </div>

      {/* Selected Session Scoped Flow & Subagents */}
      {sessionFilter ? (
        (() => {
          const root = selectedOrch || selectedSub;
          if (!root) {
            return (
              <div className="text-[#7b7790] text-[12.5px] text-center py-6">
                Session not found in recent history.{' '}
                <button
                  type="button"
                  onClick={() => onSelectSession('')}
                  className="underline text-[#c9a8f7] hover:text-[#e9e5f7] cursor-pointer"
                >
                  Return to all sessions
                </button>
              </div>
            );
          }

          const rootIn = root.input_tokens || 0;
          const rootOut = root.output_tokens || 0;
          const rootTotal = selectedOrch ? selectedOrch.tokens || rootIn + rootOut : rootIn + rootOut;
          const rootCache = root.cache_read_tokens || 0;

          const subIn = descendants.reduce((acc, s) => acc + (s.input_tokens || 0), 0);
          const subOut = descendants.reduce((acc, s) => acc + (s.output_tokens || 0), 0);
          const subCache = descendants.reduce((acc, s) => acc + (s.cache_read_tokens || 0), 0);
          const subTools = descendants.reduce((acc, s) => acc + (s.tool_call_count || 0), 0);
          const subApis = descendants.reduce((acc, s) => acc + (s.api_call_count || 0), 0);

          const treeIn = rootIn + subIn;
          const treeOut = rootOut + subOut;
          const treeTotal = rootTotal + subIn + subOut;
          const treeCache = rootCache + subCache;
          const treeTools = (root.tool_call_count || 0) + subTools;
          const treeApis = (root.api_call_count || 0) + subApis;
          const treeOutRatio = treeIn + treeOut > 0 ? Math.round((100 * treeOut) / (treeIn + treeOut)) : 0;

          const workingKids = descendants.filter((s) => statusOf(s) === 'running');
          const doneKids = descendants.filter((s) => statusOf(s) === 'done');
          const failedKids = descendants.filter((s) => statusOf(s) === 'failed');

          const visibleKids =
            subStatusTab === 'working'
              ? workingKids
              : subStatusTab === 'done'
                ? doneKids
                : subStatusTab === 'failed'
                  ? failedKids
                  : descendants;

          const rootStatus = selectedOrch
            ? workingKids.length > 0 || !selectedOrch.ended_at
              ? 'running'
              : 'waiting'
            : statusOf(selectedSub!);

          const parentOfSub =
            selectedSub?.parent_session_id
              ? orchById.get(selectedSub.parent_session_id) || subById.get(selectedSub.parent_session_id) || null
              : null;

          const shareEntries = [
            {
              id: root.id,
              label: selectedOrch ? `${selectedOrch.title || selectedOrch.model} (orchestrator)` : plainTitle(selectedSub!),
              tokens: rootTotal,
              inTok: rootIn,
              outTok: rootOut,
              status: rootStatus,
              isRoot: true,
            },
            ...descendants.map((s) => ({
              id: s.id,
              label: plainTitle(s),
              tokens: (s.input_tokens || 0) + (s.output_tokens || 0),
              inTok: s.input_tokens || 0,
              outTok: s.output_tokens || 0,
              status: statusOf(s),
              isRoot: false,
            })),
          ].sort((a, b) => b.tokens - a.tokens);

          const maxShareTok = Math.max(1, ...shareEntries.map((e) => e.tokens));

          return (
            <div className="space-y-4">
              {/* Session Banner */}
              <div className="flex items-start justify-between gap-3 flex-wrap p-3 rounded-xl border border-[rgba(167,139,250,.16)] bg-[rgba(124,98,205,.06)]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={rootStatus}>
                      {selectedOrch ? (rootStatus === 'running' ? 'Running' : 'Idle') : rootStatus}
                    </Badge>
                    <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.14)] text-[#c9a8f7]">
                      {selectedOrch ? 'Orchestrator' : 'Subagent'}
                    </span>
                    <h3 className="text-[14px] font-semibold text-[#e9e5f7] truncate">
                      {selectedOrch ? selectedOrch.title || selectedOrch.model : plainTitle(selectedSub!)}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap mt-1.5 text-[11px] text-[#7b7790]">
                    <span className="font-mono text-[#c9a8f7]">
                      {root.model}
                      {root.billing_provider ? ` @ ${root.billing_provider}` : ''}
                    </span>
                    <span className="font-mono text-[#6a6680]">{root.id}</span>
                    {root.started_at && <span>started {ago(root.started_at)}</span>}
                  </div>
                  {root.last_activity_description && !root.ended_at && (
                    <div className="text-[11.5px] text-[#2ee6a0] mt-1.5 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-breathe-fast flex-shrink-0" />
                      <span className="truncate">{root.last_activity_description}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {parentOfSub && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSession(parentOfSub.id);
                        setSubStatusTab('working');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.18)] bg-[rgba(124,98,205,.08)] text-[11px] text-[#c9a8f7] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.34)] cursor-pointer"
                    >
                      <span>↑ Parent: {('title' in parentOfSub && parentOfSub.title) || parentOfSub.model}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onInspect(selectedOrch ? 'orch' : 'sub', root.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.18)] bg-[rgba(124,98,205,.08)] text-[11px] text-[#c9a8f7] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.34)] cursor-pointer"
                  >
                    <span>Inspect</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Scoped Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <Card className="p-3">
                  <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Session Tree Tokens</div>
                  <div className="text-[20px] font-light tabular-nums mt-0.5 text-[#e9e5f7]">{fmtTok(treeTotal)}</div>
                  <div className="text-[10px] text-[#7b7790] mt-0.5 tabular-nums">
                    ↓{fmtTok(treeIn)} · ↑{fmtTok(treeOut)}
                  </div>
                </Card>

                <Card className="p-3">
                  <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">
                    {descendants.length > 0 ? 'Orch / Subagents' : 'Cache Read'}
                  </div>
                  {descendants.length > 0 ? (
                    <>
                      <div className="text-[20px] font-light tabular-nums mt-0.5 text-[#e9e5f7]">
                        {fmtTok(rootTotal)}
                        <span className="text-xs text-[#7b7790]"> / {fmtTok(subIn + subOut)}</span>
                      </div>
                      <div className="text-[10px] text-[#7b7790] mt-0.5 tabular-nums">
                        cache {fmtTok(treeCache)}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-[20px] font-light tabular-nums mt-0.5 text-[#e9e5f7]">{fmtTok(treeCache)}</div>
                      <div className="text-[10px] text-[#7b7790] mt-0.5">
                        {treeTotal + treeCache > 0
                          ? `${Math.round((100 * treeCache) / (treeTotal + treeCache))}% hit`
                          : 'no cache'}
                      </div>
                    </>
                  )}
                </Card>

                <Card className={`p-3 ${workingKids.length > 0 ? 'border-[#2ee6a0]/40 shadow-[0_0_20px_rgba(46,230,160,.08)]' : ''}`}>
                  <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Subagents Working</div>
                  <div className="text-[20px] font-light tabular-nums mt-0.5 text-[#e9e5f7]">
                    {workingKids.length}
                    <span className="text-xs text-[#7b7790]"> / {descendants.length}</span>
                  </div>
                  <div className="text-[10px] text-[#7b7790] mt-0.5">
                    <span className="text-[#2ee6a0]">{doneKids.length} done</span>
                    {failedKids.length ? <span className="text-[#f0457a]"> · {failedKids.length} failed</span> : ''}
                  </div>
                </Card>

                <Card className="p-3">
                  <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Tool & API Calls</div>
                  <div className="text-[20px] font-light tabular-nums mt-0.5 text-[#e9e5f7]">
                    {treeTools}
                    <span className="text-xs text-[#7b7790]"> tools</span>
                  </div>
                  <div className="text-[10px] text-[#7b7790] mt-0.5">{treeApis} api calls</div>
                </Card>
              </div>

              {/* Combined Input / Output Ratio */}
              {(treeIn > 0 || treeOut > 0) && (
                <div>
                  <div className="flex justify-between text-[10.5px] text-[#7b7790] mb-1">
                    <span>Session tree input / output ratio</span>
                    <span className="tabular-nums text-[#c9a8f7]">{treeOutRatio}% output</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-[rgba(124,98,205,.08)] overflow-hidden flex">
                    <div
                      className="h-full bg-gradient-to-r from-[#7c62cd]/75 to-[#a78bfa]/75"
                      style={{ width: `${100 - treeOutRatio}%` }}
                    />
                    <div
                      className="h-full bg-gradient-to-r from-[#2ee6a0]/65 to-[#34d399]/85"
                      style={{ width: `${treeOutRatio}%` }}
                    />
                  </div>
                  <div className="flex gap-3 mt-1 text-[10px] text-[#7b7790]">
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-[#a78bfa]/80" /> input {fmtTok(treeIn)}
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2 h-2 rounded-sm bg-[#2ee6a0]/80" /> output {fmtTok(treeOut)}
                    </span>
                  </div>
                </div>
              )}

              {/* Scoped Live Token Flow Chart (ONLY this session + its subagents) */}
              <div className="p-3 rounded-xl border border-[rgba(167,139,250,.12)] bg-[rgba(124,98,205,.03)]">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#e9e5f7]">
                    <Cpu className="w-3.5 h-3.5 text-[#c9a8f7]" />
                    <span>Live Token Flow (this session{descendants.length > 0 ? ' + subagents' : ''})</span>
                  </div>
                  <span className="text-[10px] font-mono text-[#7b7790]">15m window · 10s buckets</span>
                </div>
                <LayeredFlowChart
                  data={data}
                  series={data.series || []}
                  field="session_rate"
                  allowedKeys={treeIds}
                  labelForKey={labelForSessionId}
                  scopeTitle={fmtTok(treeTotal)}
                  scopeBadge={root.title || root.model}
                  scopeSubtitle="Live Token Flow"
                  totalTokens={treeTotal}
                  inputTokens={treeIn}
                  outputTokens={treeOut}
                  cacheTokens={treeCache}
                  emptyText="No live token deltas in the current 15m window (idle or historical session)."
                />
              </div>

              <TokenFlowBottomCards
                data={data}
                scopedTokens={{
                  input: treeIn,
                  output: treeOut,
                  cache: treeCache,
                  total: treeTotal,
                  apiCalls: treeApis,
                  toolCalls: treeTools,
                }}
                scopedDescendants={descendants}
                scopedRoot={root}
                onSelectModel={onSelectModel}
                onSelectSession={onSelectSession}
              />

              {/* Token Distribution Across Session & Subagents */}
              {shareEntries.length > 1 && (
                <div className="p-3 rounded-xl border border-[rgba(167,139,250,.12)] bg-[rgba(124,98,205,.03)] space-y-2">
                  <div className="text-[11.5px] font-semibold text-[#e9e5f7]">
                    Token Flow Breakdown ({shareEntries.length} nodes)
                  </div>
                  <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-1">
                    {shareEntries.map((entry) => {
                      const pct = Math.max(2, Math.round((entry.tokens / maxShareTok) * 100));
                      return (
                        <div key={entry.id} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[11px] gap-2">
                            <span className="truncate text-[#918da6] flex items-center gap-1.5">
                              <span
                                className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                                  entry.status === 'running'
                                    ? 'bg-[#2ee6a0] animate-breathe-fast'
                                    : entry.status === 'failed'
                                      ? 'bg-[#f0457a]'
                                      : 'bg-[#c9a8f7]/55'
                                }`}
                              />
                              <span className="truncate text-[#e9e5f7]">{entry.label}</span>
                            </span>
                            <span className="text-[10.5px] font-mono text-[#c9a8f7] tabular-nums flex-shrink-0">
                              {fmtTok(entry.tokens)}
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[rgba(124,98,205,.10)] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                entry.isRoot
                                  ? 'bg-gradient-to-r from-[#a78bfa] to-[#d8b4fe]'
                                  : entry.status === 'running'
                                    ? 'bg-[#2ee6a0]/85'
                                    : entry.status === 'failed'
                                      ? 'bg-[#f0457a]/85'
                                      : 'bg-[#c9a8f7]/65'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Subagents Working & Orchestration Flow */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#e9e5f7]">
                    <Layers className="w-3.5 h-3.5 text-[#c9a8f7]" />
                    <span>Subagents Working & Flow ({descendants.length})</span>
                  </div>

                  {descendants.length > 0 && (
                    <div className="flex gap-1 text-[10.5px]">
                      {(
                        [
                          ['working', `Working (${workingKids.length})`],
                          ['all', `All (${descendants.length})`],
                          ['done', `Done (${doneKids.length})`],
                          ['failed', `Failed (${failedKids.length})`],
                        ] as const
                      ).map(([tab, label]) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setSubStatusTab(tab)}
                          className={`px-2 py-0.5 rounded-md border cursor-pointer transition-colors ${
                            subStatusTab === tab
                              ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] border-transparent font-semibold'
                              : 'text-[#7b7790] border-transparent hover:text-[#e9e5f7]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {descendants.length === 0 ? (
                  <div className="text-[#7b7790] text-[12px] text-center py-4 border border-dashed border-[rgba(167,139,250,.14)] rounded-xl">
                    No subagents spawned by this session
                  </div>
                ) : visibleKids.length === 0 ? (
                  <div className="text-[#7b7790] text-[12px] text-center py-4 border border-dashed border-[rgba(167,139,250,.14)] rounded-xl">
                    No subagents in &ldquo;{subStatusTab}&rdquo; state
                  </div>
                ) : (
                  <div className="pl-3.5 border-l border-[rgba(167,139,250,.22)] space-y-2">
                    {visibleKids.map((k) => {
                      const kst = statusOf(k);
                      const ktin = k.input_tokens || 0;
                      const ktout = k.output_tokens || 0;
                      const kcache = k.cache_read_tokens || 0;
                      const kratio = ktin + ktout > 0 ? Math.round((100 * ktout) / (ktin + ktout)) : 0;
                      const kactivity = describeSubagentActivity(k);
                      const kgoal = cleanTaskText(k.live_goal || k.goal_preview || '');
                      const ktitle = plainTitle(k);
                      const showKGoal = Boolean(kgoal && kgoal !== ktitle && kgoal !== kactivity);

                      return (
                        <Card
                          key={k.id}
                          className={`p-3 transition-colors ${
                            kst === 'running'
                              ? 'border-[#2ee6a0]/45 shadow-[0_0_22px_rgba(46,230,160,.12)]'
                              : kst === 'failed'
                                ? 'border-[rgba(240,69,122,.45)] shadow-[0_0_20px_rgba(240,69,122,.12)]'
                                : 'hover:border-[rgba(167,139,250,.28)]'
                          }`}
                        >
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                                kst === 'running'
                                  ? 'bg-[#2ee6a0] animate-breathe-fast'
                                  : kst === 'failed'
                                    ? 'bg-[#f0457a]'
                                    : kst === 'done'
                                      ? 'bg-[#c9a8f7]/70'
                                      : 'bg-[#7872a0]/40'
                              }`}
                            />
                            <span className="text-[12.5px] font-semibold truncate max-w-[48%] text-[#e9e5f7]" title={k.title || ''}>
                              {plainTitle(k)}
                            </span>
                            <Badge variant={kst}>{kst}</Badge>
                            <span className="text-[11px] text-[#918da6] font-mono ml-auto truncate">
                              {k.model}
                            </span>
                          </div>

                          <div className="flex gap-3.5 flex-wrap mt-2 text-[11px] text-[#7b7790] tabular-nums">
                            <span>
                              ↓ <b className="text-[#c9a8f7] font-medium">{fmtTok(ktin)}</b>
                            </span>
                            <span>
                              ↑ <b className="text-[#2ee6a0] font-medium">{fmtTok(ktout)}</b>
                            </span>
                            {kcache > 0 && (
                              <span>
                                cache <b className="text-[#918da6] font-medium">{fmtTok(kcache)}</b>
                              </span>
                            )}
                            <span>
                              ⚙ <b className="text-[#e9e5f7] font-medium">{k.tool_call_count || 0}</b>
                            </span>
                            <span>
                              api <b className="text-[#e9e5f7] font-medium">{k.api_call_count || 0}</b>
                            </span>
                          </div>

                          <div className="h-[3px] rounded-full bg-[rgba(124,98,205,.10)] mt-2 overflow-hidden">
                            <div className="h-full bg-gradient-to-r from-[#a78bfa] to-[#2ee6a0]" style={{ width: `${kratio}%` }} />
                          </div>

                          {showKGoal && (
                            <div className="text-[11px] text-[#918da6] mt-1.5 line-clamp-2 leading-snug" title={kgoal}>
                              {kgoal}
                            </div>
                          )}
                          {kactivity && (
                            <div
                              className={`text-[11px] mt-2 flex gap-1.5 items-center overflow-hidden ${
                                kst === 'running'
                                  ? 'text-[#2ee6a0]'
                                  : kst === 'failed'
                                    ? 'text-[#f0457a]/90'
                                    : 'text-[#918da6]'
                              }`}
                              title={kactivity}
                            >
                              <span
                                className={`w-[5px] h-[5px] rounded-full flex-shrink-0 ${
                                  kst === 'running'
                                    ? 'bg-[#2ee6a0] animate-breathe-fast'
                                    : kst === 'failed'
                                      ? 'bg-[#f0457a]'
                                      : 'bg-[#7872a0]'
                                }`}
                              />
                              <span className="truncate">{kactivity}</span>
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 mt-2 pt-1.5 border-t border-[rgba(167,139,250,.08)]">
                            <span className="font-mono text-[10px] text-[#7b7790] truncate">
                              {shortId(k.id)} · {k.started_at ? ago(k.started_at) : ''}
                            </span>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectSession(k.id);
                                  setSubStatusTab('working');
                                }}
                                className="text-[10.5px] px-2 py-0.5 rounded bg-[rgba(167,139,250,.12)] text-[#c9a8f7] hover:text-[#e9e5f7] hover:bg-[rgba(167,139,250,.22)] cursor-pointer"
                              >
                                Focus flow
                              </button>
                              <button
                                type="button"
                                onClick={() => onInspect('sub', k.id)}
                                className="text-[10.5px] px-2 py-0.5 rounded border border-[rgba(167,139,250,.16)] text-[#918da6] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.32)] cursor-pointer"
                              >
                                Inspect
                              </button>
                            </div>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Matching Live Delegation Manifests (if any) */}
              {matchingLiveDelegations.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11.5px] font-semibold text-[#e9e5f7]">
                    Live Delegation Batches ({matchingLiveDelegations.length})
                  </div>
                  {matchingLiveDelegations.map((d) => (
                    <Card key={d.id} className="p-3 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-mono text-[#e9e5f7]">{d.id}</span>
                        <Badge variant={d.running ? 'running' : 'done'}>
                          {d.running ? 'running' : 'done'}
                        </Badge>
                      </div>
                      <div className="space-y-1.5">
                        {d.tasks.map((t) => (
                          <div
                            key={t.index}
                            className="text-[11px] p-2 rounded-lg bg-[rgba(124,98,205,.04)] border border-[rgba(167,139,250,.10)] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#e9e5f7] font-medium truncate">
                                #{t.index} {plainTitle(t)}
                              </span>
                              <span className="text-[10px] font-mono text-[#918da6]">{t.status}</span>
                            </div>
                            {t.tail && (
                              <div className="font-mono text-[10px] text-[#7b7790] truncate">{t.tail}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          );
        })()
      ) : (
        /* Selected Model Usage & Scoped Flow (or Fleet-wide Token Flow) */
        selectedModel ? (
          <div className="space-y-3.5">
            <ModelUsageDetail
              model={selectedModel}
              data={data}
              onInspect={onInspect}
              onFocusSession={(id) => {
                onSelectModel('');
                onSelectSession(id);
              }}
            />
            <LayeredFlowChart
              data={data}
              series={data.series || []}
              field="rate"
              allowedKeys={selectedModelKeys}
              scopeTitle={fmtTok(selectedModel.totalTokens)}
              scopeBadge={selectedModel.model}
              scopeSubtitle="Model Token Flow"
              totalTokens={selectedModel.totalTokens}
              inputTokens={selectedModel.inputTokens}
              outputTokens={selectedModel.outputTokens}
              cacheTokens={selectedModel.cacheReadTokens}
              emptyText={`No live token deltas for ${selectedModel.model} in the current 15m window.`}
            />
            <TokenFlowBottomCards
              data={data}
              onSelectModel={onSelectModel}
              onSelectSession={onSelectSession}
            />
          </div>
        ) : (
          <>
            <LayeredFlowChart
              data={data}
              series={data.series || []}
              field="rate"
              scopeTitle={fmtTok(fleetTotals.total)}
              scopeBadge="All Fleet"
              scopeSubtitle="Token Flow Analytics"
              totalTokens={fleetTotals.total}
              inputTokens={fleetTotals.input}
              outputTokens={fleetTotals.output}
              cacheTokens={fleetTotals.cache}
              emptyText="collecting…"
            />
            <TokenFlowBottomCards
              data={data}
              onSelectModel={onSelectModel}
              onSelectSession={onSelectSession}
            />
          </>
        )
      )}
    </div>
  );
}
