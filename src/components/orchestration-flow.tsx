'use client';

import { useMemo, useState } from 'react';
import { Activity, ArrowUpRight, Check, ChevronDown, Radio } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuInput,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  LiveDelegation,
  OrchestratorSession,
  Stats,
  SubagentSession,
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

interface OrchestrationFlowProps {
  data: Stats;
  selectedChat: string | null;
  onSelectChat: (id: string) => void;
  onInspect: (kind: 'orch' | 'sub', id: string) => void;
  onOpenTokenFlow: (sessionId: string) => void;
  onOpenHistory?: () => void;
}

function sessionRate60(data: Stats, ids: string[]): number {
  const series = data.series || [];
  if (!series.length) return 0;
  const latest = series[series.length - 1].t;
  let total = 0;
  for (const s of series) {
    if (s.t < latest - 60) continue;
    const sr = s.session_rate || {};
    for (const id of ids) {
      total += sr[id] || 0;
    }
  }
  return total;
}

function FlowConnector({
  status,
  isLast,
  uid,
}: {
  status: 'running' | 'queued' | 'done' | 'failed';
  isLast: boolean;
  uid: string;
}) {
  const isLive = status === 'running';
  const isFailed = status === 'failed';
  const isQueued = status === 'queued';

  const branchPath = 'M 14 0 C 14 24, 22 28, 46 28';
  const gradId = `flow-grad-${uid}`;
  const glowId = `flow-glow-${uid}`;

  const strokeColor = isLive
    ? `url(#${gradId})`
    : isFailed
      ? 'rgba(240, 69, 122, 0.50)'
      : isQueued
        ? 'rgba(224, 179, 65, 0.45)'
        : 'rgba(167, 139, 250, 0.22)';

  const trunkColor = isLive
    ? 'rgba(201, 168, 247, 0.45)'
    : isFailed
      ? 'rgba(240, 69, 122, 0.35)'
      : 'rgba(167, 139, 250, 0.20)';

  const nodeFill = isLive
    ? '#2ee6a0'
    : isFailed
      ? '#f0457a'
      : isQueued
        ? '#e0b341'
        : '#7872a0';

  return (
    <div className="relative w-[46px] flex-shrink-0 self-stretch" aria-hidden="true">
      <svg
        className="w-full h-full overflow-visible"
        viewBox="0 0 46 100"
        preserveAspectRatio="none"
      >
        {!isLast && (
          <line
            x1="14"
            y1="0"
            x2="14"
            y2="100"
            stroke={trunkColor}
            strokeWidth="1.25"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      <svg
        className="absolute top-0 left-0 w-[46px] h-[56px] overflow-visible pointer-events-none"
        viewBox="0 0 46 56"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#c9a8f7" />
            <stop offset="100%" stopColor="#2ee6a0" />
          </linearGradient>
          <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Base curved branch */}
        <path
          d={branchPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth={isLive ? 1.75 : 1.25}
          strokeDasharray={isFailed ? '4 4' : isQueued ? '2 4' : undefined}
        />

        {/* Animated dashed flow stream ONLY when actively running */}
        {isLive && (
          <>
            <path
              d={branchPath}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="2"
              strokeDasharray="5 5"
              className="animate-dashflow"
              opacity="0.9"
            />
            {/* Dispatch packet: Orchestrator -> Subagent (lavender) */}
            <circle r="2.8" fill="#d8b4fe" filter={`url(#${glowId})`}>
              <animateMotion dur="1.45s" repeatCount="indefinite" path={branchPath} />
            </circle>
            {/* Second staggered dispatch packet */}
            <circle r="2.2" fill="#c9a8f7" opacity="0.85">
              <animateMotion
                dur="1.45s"
                begin="0.72s"
                repeatCount="indefinite"
                path={branchPath}
              />
            </circle>
            {/* Return stream packet: Subagent -> Orchestrator (mint teal) */}
            <circle r="2.5" fill="#2ee6a0" filter={`url(#${glowId})`}>
              <animateMotion
                dur="1.95s"
                repeatCount="indefinite"
                path={branchPath}
                keyPoints="1;0"
                keyTimes="0;1"
                calcMode="linear"
              />
            </circle>
          </>
        )}

        {/* Branch junction & terminal dots */}
        <circle cx="14" cy="28" r="2.3" fill={nodeFill} opacity={isLive ? 1 : 0.75} />
        <circle cx="44" cy="28" r={isLive ? 3 : 2.2} fill={nodeFill} />
      </svg>
    </div>
  );
}

export function OrchestrationFlow({
  data,
  selectedChat,
  onSelectChat,
  onInspect,
  onOpenTokenFlow,
  onOpenHistory,
}: OrchestrationFlowProps) {
  const [chatDropOpen, setChatDropOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');

  const allOrch: OrchestratorSession[] = useMemo(() => data.orchestrators || [], [data.orchestrators]);
  const subs: SubagentSession[] = useMemo(() => data.sessions || [], [data.sessions]);
  const liveDelegations: LiveDelegation[] = useMemo(() => data.live || [], [data.live]);

  const sorted = useMemo(() => {
    const active = allOrch.filter(
      (o) => subs.some((s) => s.parent_session_id === o.id && !s.ended_at) || !o.ended_at
    );
    const hasKids = allOrch.filter((o) => o.children > 0);
    return [
      ...active,
      ...hasKids.filter((o) => !active.includes(o)),
      ...allOrch.filter((o) => !active.includes(o) && !hasKids.includes(o)),
    ];
  }, [allOrch, subs]);

  const sel = sorted.find((o) => o.id === selectedChat) || sorted[0];
  const selId = sel?.id || '';

  const allDescendantKids = useMemo(() => {
    if (!selId) return [];
    const list = collectDescendants(selId, subs).filter((k) => !isContextEntry(k));
    return [...list].sort((a, b) => {
      const sa = statusOf(a);
      const sb = statusOf(b);
      const ra = sa === 'running' ? 0 : sa === 'queued' ? 1 : sa === 'failed' ? 2 : 3;
      const rb = sb === 'running' ? 0 : sb === 'queued' ? 1 : sb === 'failed' ? 2 : 3;
      if (ra !== rb) return ra - rb;
      return (b.started_at || 0) - (a.started_at || 0);
    });
  }, [subs, selId]);

  const liveKids = useMemo(
    () =>
      allDescendantKids.filter((k) => {
        const st = statusOf(k);
        return st === 'running' || st === 'queued';
      }),
    [allDescendantKids]
  );

  // Flow is strictly a live working monitor: only running/queued subagents
  // are rendered here. Completed ('done') and failed ('failed') runs live in
  // the History tab, so they are intentionally not shown in this tree.
  const kids = liveKids;

  const matchingLiveTasks = useMemo(() => {
    return liveDelegations
      .filter(
        (d) =>
          d.running &&
          ((d.parent_session_id && d.parent_session_id === selId) || !d.parent_session_id)
      )
      .flatMap((d) =>
        (d.tasks || [])
          .filter((t) => {
            const st = statusOf(t);
            return st === 'running' || st === 'queued';
          })
          .map((t) => ({ delegation: d, task: t }))
      );
  }, [liveDelegations, selId]);

  if (!sorted.length && !liveDelegations.some((d) => d.running)) {
    return <div className="text-[12.5px] text-[#7b7790] text-center py-8">no chats yet</div>;
  }

  const workingKidsCount = liveKids.length;
  const totalKidsCount = allDescendantKids.length;
  const anyLive =
    workingKidsCount > 0 ||
    (sel ? !sel.ended_at : false) ||
    matchingLiveTasks.length > 0;

  const orchTreeIds = [selId, ...allDescendantKids.map((k) => k.id)].filter(Boolean);
  const treeRate = sessionRate60(data, orchTreeIds);

  const chatQuery = chatSearch.trim().toLowerCase();
  const filteredChats = chatQuery
    ? sorted.filter((o) => `${o.title || ''} ${o.model} ${o.id}`.toLowerCase().includes(chatQuery))
    : sorted;

  return (
    <div className="space-y-3">
      {/* Chat Selector */}
      {sel && (
        <div className="flex items-center gap-2.5 flex-wrap">
          <label className="text-[11.5px] text-[#7b7790] uppercase tracking-[.08em]">Chat</label>
          <DropdownMenu
            open={chatDropOpen}
            onOpenChange={(o) => {
              setChatDropOpen(o);
              if (!o) setChatSearch('');
            }}
          >
            <DropdownMenuTrigger asChild>
              <button className="flex-1 min-w-[220px] max-w-[460px] flex items-center gap-2 bg-[#141223] border border-[rgba(167,139,250,.18)] rounded-lg px-3 py-1.5 text-[12.5px] text-[#e9e5f7] cursor-pointer outline-none hover:border-[rgba(167,139,250,.34)] text-left transition-colors">
                <span className="flex-1 truncate">
                  {sel.title || sel.model} · {sel.model} · {fmtTok(sel.tokens)} tok
                </span>
                {anyLive && (
                  <span className="flex items-center gap-1.5 flex-shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-blink shadow-[0_0_8px_rgba(46,230,160,.9)]" />
                    <span className="text-[9.5px] font-bold uppercase tracking-[.1em] text-[#2ee6a0] animate-blink">
                      live
                    </span>
                  </span>
                )}
                <ChevronDown
                  className={cn(
                    'w-3.5 h-3.5 flex-shrink-0 text-[#7b7790] transition-transform',
                    chatDropOpen && 'rotate-180'
                  )}
                />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[440px]">
              <div className="px-1.5 pb-1.5 mb-1 border-b border-[rgba(167,139,250,.10)]">
                <DropdownMenuInput
                  placeholder="Search chats…"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  autoFocus
                />
              </div>
              <div className="max-h-[300px] overflow-y-auto">
                {filteredChats.map((o) => {
                  const isLive =
                    subs.some((s) => s.parent_session_id === o.id && !s.ended_at) || !o.ended_at;
                  const selected = o.id === selId;
                  return (
                    <DropdownMenuItem
                      key={o.id}
                      onClick={() => {
                        onSelectChat(o.id);
                        setChatSearch('');
                      }}
                      className={cn(selected && 'bg-[rgba(167,139,250,.12)] text-[#e9e5f7]')}
                    >
                      <Check
                        className={cn(
                          'w-3.5 h-3.5 flex-shrink-0 text-[#c9a8f7]',
                          selected ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                      <span className="truncate flex-1 min-w-0">
                        {o.title || o.model} · {o.model} · {fmtTok(o.tokens)} tok
                      </span>
                      {o.platform === 'antigravity' && (
                        <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.14)] text-[#c9a8f7] flex-shrink-0">
                          agy
                        </span>
                      )}
                      {o.children > 0 && (
                        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0] tabular-nums flex-shrink-0">
                          {o.children} sub
                        </span>
                      )}
                      {isLive && (
                        <span className="flex items-center gap-1 flex-shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] animate-blink shadow-[0_0_8px_rgba(46,230,160,.9)]" />
                          <span className="text-[9px] font-bold uppercase tracking-[.1em] text-[#2ee6a0] animate-blink">
                            live
                          </span>
                        </span>
                      )}
                    </DropdownMenuItem>
                  );
                })}
                {filteredChats.length === 0 && (
                  <div className="px-2.5 py-3 text-[11.5px] text-[#7b7790] text-center">
                    No chats match &ldquo;{chatSearch}&rdquo;
                  </div>
                )}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="text-[11px] text-[#7b7790]">{sorted.length} chats</span>
        </div>
      )}

      {/* Selected Orchestrator + Live Curved Flow Tree */}
      {sel && (
        <div>
          <div
            className={cn(
              'relative w-full p-3.5 rounded-xl border backdrop-blur-xl transition-all',
              anyLive
                ? 'bg-[rgba(124,98,205,.10)] border-[rgba(201,168,247,.32)] shadow-[0_0_28px_rgba(167,139,250,.16),inset_0_1px_0_rgba(216,180,254,.12)]'
                : 'bg-[rgba(124,98,205,.06)] border-[rgba(167,139,250,.14)] hover:border-[rgba(167,139,250,.28)]'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <button
                type="button"
                onClick={() => onInspect('orch', selId)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <span className="font-semibold text-[13px] text-[#e9e5f7] truncate max-w-[75%]" title={sel.title || ''}>
                    {sel.title || sel.model}
                  </span>
                  {sel.platform === 'antigravity' && (
                    <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.16)] text-[#c9a8f7]">
                      antigravity
                    </span>
                  )}
                  <Badge variant={anyLive ? 'running' : 'waiting'}>
                    {anyLive ? 'Live' : 'Idle'}
                  </Badge>
                </div>
                <div className="text-[11.5px] text-[#918da6] tabular-nums truncate">
                  {sel.model} · {fmtTok(sel.tokens)} tok
                  {treeRate > 0 && (
                    <span className="ml-2 text-[#2ee6a0] font-semibold">
                      ▲ {fmtTok(treeRate)}/min
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 flex-wrap mt-1.5 text-[10.5px] text-[#7b7790]">
                  <span className="font-mono">{shortId(selId)}</span>
                  <span className="tabular-nums">
                    {workingKidsCount + matchingLiveTasks.length > 0 ? (
                      <span className="text-[#2ee6a0] font-medium">
                        {workingKidsCount + matchingLiveTasks.length} live
                        {totalKidsCount > workingKidsCount ? ` · ${totalKidsCount} total` : ''} subagent
                        {totalKidsCount !== 1 ? 's' : ''}
                      </span>
                    ) : totalKidsCount > 0 ? (
                      <span className="text-[#c9a8f7]">
                        {totalKidsCount} subagent{totalKidsCount !== 1 ? 's' : ''} in this chat
                      </span>
                    ) : (
                      <span>0 subagents spawned</span>
                    )}
                  </span>
                </div>
              </button>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                {anyLive && (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[10px] font-mono text-[#2ee6a0] px-2 py-0.5 rounded-full bg-[#2ee6a0]/10 border border-[#2ee6a0]/25">
                    <Radio className="w-3 h-3 animate-pulse" />
                    streaming
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onOpenTokenFlow(selId)}
                  className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.20)] bg-[rgba(167,139,250,.08)] text-[#c9a8f7] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.38)] cursor-pointer transition-colors"
                >
                  <Activity className="w-3 h-3" />
                  <span>Token flow</span>
                </button>
                <button
                  type="button"
                  onClick={() => onInspect('orch', selId)}
                  className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border border-[rgba(167,139,250,.14)] text-[#918da6] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.30)] cursor-pointer transition-colors"
                  title="Open inspector"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {kids.length === 0 && matchingLiveTasks.length === 0 ? (
            <div className="text-[12px] text-[#7b7790] text-center py-5 mt-2 rounded-xl border border-dashed border-[rgba(167,139,250,.14)] space-y-2">
              <div>No live subagents working on this chat right now</div>
              {onOpenHistory && (
                <button
                  type="button"
                  onClick={onOpenHistory}
                  className="text-[11px] text-[#c9a8f7] hover:text-[#e9e5f7] underline cursor-pointer"
                >
                  View previous subagent &amp; context history →
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Vertical Trunk Connector from Orchestrator to Live Subagents */}
              <div className="relative h-4" aria-hidden="true">
                <svg className="w-[46px] h-full overflow-visible" viewBox="0 0 46 16">
                  <line
                    x1="14"
                    y1="0"
                    x2="14"
                    y2="16"
                    stroke="rgba(201,168,247,.55)"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                    className="animate-dashflow"
                  />
                </svg>
              </div>

              {/* Live Subagent Rows */}
              {kids.map((s, i) => {
                const st = statusOf(s);
                const isLiveSub = st === 'running';
                const isLastSub = i === kids.length - 1 && matchingLiveTasks.length === 0;
                const tin = s.input_tokens || 0;
                const tout = s.output_tokens || 0;
                const ratio = tin + tout ? Math.round((100 * tout) / (tin + tout)) : 0;
                const subRate = sessionRate60(data, [s.id]);
                const activity = describeSubagentActivity(s);
                const taskGoal = cleanTaskText(s.live_goal || s.goal_preview || '');
                const recentSteps = (s.work_steps || []).slice(-3);
                const titleText = plainTitle(s);
                const showGoal = Boolean(taskGoal && taskGoal !== titleText && taskGoal !== activity);

                return (
                  <div key={s.id} className="flex items-stretch">
                    <FlowConnector status={st} isLast={isLastSub} uid={`sub-${i}-${s.id.slice(-6)}`} />
                    <div className="flex-1 min-w-0 pb-2.5">
                      <Card
                        onClick={() => onInspect('sub', s.id)}
                        className={cn(
                          'p-3 cursor-pointer transition-all',
                          isLiveSub
                            ? 'border-[rgba(46,230,160,.38)] bg-[rgba(46,230,160,.035)] shadow-[0_0_24px_rgba(46,230,160,.10)]'
                            : 'border-[rgba(224,179,65,.30)]'
                        )}
                      >
                        <div className="flex gap-2 items-center flex-wrap">
                          <span
                            className="font-semibold text-[12.5px] truncate max-w-[44%] text-[#e9e5f7]"
                            title={s.title || ''}
                          >
                            {titleText}
                          </span>
                          {s.platform && sel.platform && s.platform !== sel.platform && (
                            <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0]">
                              {s.platform}
                            </span>
                          )}
                          <Badge variant={st}>{st}</Badge>
                          {subRate > 0 && (
                            <span className="text-[10.5px] font-mono font-semibold text-[#2ee6a0] tabular-nums">
                              ▲ {fmtTok(subRate)}/min
                            </span>
                          )}
                          <span className="text-[11px] text-[#918da6] font-mono ml-auto">
                            {s.model}
                          </span>
                        </div>
                        <div className="flex gap-3 flex-wrap mt-2 text-[11.5px] text-[#7b7790] tabular-nums">
                          <span>
                            ↓ <b className="text-[#c9a8f7] font-medium">{fmtTok(tin)}</b>
                          </span>
                          <span>
                            ↑ <b className="text-[#2ee6a0] font-medium">{fmtTok(tout)}</b>
                          </span>
                          <span>
                            ⚙ <b className="text-[#e9e5f7] font-medium">{s.tool_call_count || 0}</b>
                          </span>
                        </div>
                        <div className="h-[3px] rounded-full bg-[rgba(124,98,205,.10)] mt-2 overflow-hidden">
                          <div
                            className="h-full transition-all duration-500 bg-gradient-to-r from-[#c9a8f7] to-[#2ee6a0]"
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                        {showGoal && (
                          <div className="text-[11px] text-[#918da6] mt-1.5 line-clamp-2 leading-snug" title={taskGoal}>
                            {taskGoal}
                          </div>
                        )}
                        {activity && (
                          <div
                            className={cn(
                              'text-[11px] mt-1.5 flex gap-1.5 items-center overflow-hidden',
                              st === 'running'
                                ? 'text-[#2ee6a0]'
                                : st === 'failed'
                                  ? 'text-[#f0457a]'
                                  : 'text-[#918da6]'
                            )}
                            title={activity}
                          >
                            <span
                              className={cn(
                                'w-[5px] h-[5px] rounded-full flex-shrink-0',
                                st === 'running'
                                  ? 'bg-[#2ee6a0] animate-breathe-fast'
                                  : st === 'failed'
                                    ? 'bg-[#f0457a]'
                                    : 'bg-[#7872a0]'
                              )}
                            />
                            <span className="truncate">{activity}</span>
                          </div>
                        )}
                        {recentSteps.length > 1 && (
                          <div className="mt-1.5 pl-3 border-l border-[rgba(167,139,250,.14)] space-y-0.5">
                            {recentSteps.slice(0, -1).map((step, si) => (
                              <div key={si} className="text-[10px] font-mono text-[#7b7790] truncate" title={step}>
                                {step}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="font-mono text-[10px] text-[#7b7790] mt-1.5">
                          {s.id} · {s.started_at ? ago(s.started_at) : ''}
                        </div>
                      </Card>
                    </div>
                  </div>
                );
              })}

              {/* Live Delegation Manifest Streams */}
              {matchingLiveTasks.map(({ delegation: d, task: t }, ti) => {
                const tst = statusOf(t);
                const isLastLive = ti === matchingLiveTasks.length - 1;
                return (
                  <div key={`${d.id}-${t.index}`} className="flex items-stretch">
                    <FlowConnector
                      status={tst}
                      isLast={isLastLive}
                      uid={`live-${d.id}-${ti}`}
                    />
                    <div className="flex-1 min-w-0 pb-2.5">
                      <Card className="p-3 transition-all border-[rgba(46,230,160,.40)] bg-[rgba(46,230,160,.04)] shadow-[0_0_24px_rgba(46,230,160,.12)]">
                        <div className="flex gap-2 items-center flex-wrap">
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0]">
                            live #{t.index}
                          </span>
                          <span className="font-semibold text-[12.5px] truncate max-w-[46%] text-[#e9e5f7]">
                            {plainTitle(t)}
                          </span>
                          <Badge variant={tst}>{tst}</Badge>
                          <span className="text-[11px] text-[#918da6] font-mono ml-auto">
                            {t.model || d.model}
                          </span>
                        </div>
                        {(t.tail || t.goal) && (
                          <div className="mt-2 space-y-0.5">
                            {t.tail && (
                              <div className="text-[11px] text-[#2ee6a0] flex items-center gap-1.5 overflow-hidden" title={t.tail}>
                                <span className="w-[5px] h-[5px] rounded-full flex-shrink-0 bg-[#2ee6a0] animate-breathe-fast" />
                                <span className="font-mono truncate">{t.tail}</span>
                              </div>
                            )}
                            {t.goal && (
                              <div className="text-[10.5px] text-[#918da6] truncate" title={t.goal}>
                                {t.goal}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="font-mono text-[10px] text-[#7b7790] mt-1.5">
                          {d.id} · {fmtTok(t.log_bytes)}B log
                        </div>
                      </Card>
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
}
