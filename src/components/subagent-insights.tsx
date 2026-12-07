'use client';

import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, Gauge, GitBranch, Hourglass } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Stats,
  SubagentSession,
  ago,
  describeSubagentActivity,
  fmtT,
  fmtTok,
  plainTitle,
} from '@/lib/fleet';

const EM_DASH = '—';

function truncate(s: string, max: number): string {
  const t = (s || '').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

function num(v: number | null | undefined): number {
  return typeof v === 'number' && isFinite(v) ? v : 0;
}

function failureDetail(s: SubagentSession): string {
  const desc = (s.last_activity_description || '').trim();
  return desc || plainTitle(s);
}

interface FailureGroup {
  model: string;
  count: number;
  latestEndedAt: number;
  /** Activity detail of the most recent failure (end_reason is always 'error'). */
  latestDetail: string;
}

interface StalledWorker {
  session: SubagentSession;
  idleSeconds: number;
}

function computeTreeDepth(sessions: SubagentSession[]): number {
  const byId = new Map<string, SubagentSession>();
  for (const s of sessions) byId.set(s.id, s);
  let maxDepth = 0;
  for (const s of sessions) {
    const visited = new Set<string>([s.id]);
    let current = s;
    let hops = 0;
    while (hops < 10) {
      const parentId = current.parent_session_id;
      if (!parentId) break;
      const parent = byId.get(parentId);
      if (!parent || visited.has(parent.id)) break;
      visited.add(parent.id);
      current = parent;
      hops += 1;
    }
    if (hops > maxDepth) maxDepth = hops;
  }
  return maxDepth;
}

function CardLabel({
  icon,
  label,
  iconClass,
}: {
  icon: ReactNode;
  label: string;
  iconClass: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className={iconClass}>{icon}</span>
      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[#918da6]">
        {label}
      </span>
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[rgba(167,139,250,.12)] bg-[#0e0d1c]/60 px-3 py-2.5">
      <div className="text-[9.5px] font-medium uppercase tracking-wide text-[#7b7790]">
        {label}
      </div>
      <div className="mt-1 text-[17px] font-light leading-none tabular-nums text-[#e9e5f7]">
        {value}
      </div>
    </div>
  );
}

function EfficiencyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-1">
      <span className="text-[11px] text-[#918da6]">{label}</span>
      <span className="text-[12px] font-medium tabular-nums text-[#e9e5f7]">{value}</span>
    </div>
  );
}

interface SubagentInsightsProps {
  data: Stats;
  onInspectSub?: (id: string) => void;
}

export function SubagentInsights({ data, onInspectSub }: SubagentInsightsProps) {
  const sessions = useMemo<SubagentSession[]>(() => data.sessions || [], [data.sessions]);
  const orchestrators = useMemo(() => data.orchestrators || [], [data.orchestrators]);
  const now = useMemo(() => num(data.ts), [data.ts]);

  // ---- Card 1: Failure Patterns ----
  const failureGroups = useMemo<FailureGroup[]>(() => {
    const map = new Map<string, FailureGroup>();
    for (const s of sessions) {
      if (s.end_reason !== 'error') continue;
      const model = s.model || 'unknown';
      const existing = map.get(model);
      const detail = failureDetail(s);
      if (!existing) {
        map.set(model, {
          model,
          count: 1,
          latestEndedAt: num(s.ended_at),
          latestDetail: detail,
        });
      } else {
        existing.count += 1;
        if (num(s.ended_at) > existing.latestEndedAt) {
          existing.latestEndedAt = num(s.ended_at);
          existing.latestDetail = detail;
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [sessions]);

  const failureTotal = useMemo(
    () => failureGroups.reduce((acc, g) => acc + g.count, 0),
    [failureGroups],
  );

  // ---- Card 2: Stalled Workers ----
  const stalled = useMemo<StalledWorker[]>(() => {
    const result: StalledWorker[] = [];
    for (const s of sessions) {
      if (s.ended_at) continue;
      // /api/stats emits last_activity_at for subagent rows; fall back to
      // started_at, but skip sessions with no usable timestamp — a 0 base
      // would compute an absurd multi-decade "idle" duration.
      const base = num(s.last_activity_at) || num(s.started_at);
      if (base <= 0) continue;
      const idleSeconds = now - base;
      if (idleSeconds > 600) result.push({ session: s, idleSeconds });
    }
    return result.sort((a, b) => b.idleSeconds - a.idleSeconds);
  }, [sessions, now]);

  // ---- Card 3: Fleet Shape ----
  const fleetShape = useMemo(() => {
    let running = 0;
    let completed = 0;
    let failed = 0;
    let durSum = 0;
    let durCount = 0;
    for (const s of sessions) {
      if (!s.ended_at) {
        running += 1;
        continue;
      }
      if (s.end_reason === 'error') failed += 1;
      else completed += 1;
      const started = num(s.started_at);
      if (started > 0 && s.ended_at > started) {
        durSum += s.ended_at - started;
        durCount += 1;
      }
    }
    const childrenCounts = orchestrators.map((o) => num(o.children)).filter((c) => c > 0);
    const maxFanout = orchestrators.length
      ? Math.max(...orchestrators.map((o) => num(o.children)))
      : 0;
    const avgFanout = childrenCounts.length
      ? (childrenCounts.reduce((a, b) => a + b, 0) / childrenCounts.length).toFixed(1)
      : EM_DASH;
    const treeDepth = computeTreeDepth(sessions);
    return {
      total: sessions.length,
      running,
      completed,
      failed,
      maxFanout,
      avgFanout,
      avgDuration: durCount > 0 ? fmtT(durSum / durCount) : EM_DASH,
      treeDepth,
    };
  }, [sessions, orchestrators]);

  // ---- Card 4: Efficiency ----
  const efficiency = useMemo(() => {
    const done = sessions.filter((s) => s.ended_at && s.end_reason !== 'error');
    if (done.length === 0) {
      return { hasData: false, avgIn: EM_DASH, avgOut: EM_DASH, avgTools: EM_DASH, avgApis: EM_DASH, cacheRatio: EM_DASH };
    }
    let sumIn = 0;
    let sumOut = 0;
    let sumCache = 0;
    let sumTools = 0;
    let sumApis = 0;
    for (const s of done) {
      sumIn += num(s.input_tokens);
      sumOut += num(s.output_tokens);
      sumCache += num(s.cache_read_tokens);
      sumTools += num(s.tool_call_count);
      sumApis += num(s.api_call_count);
    }
    const n = done.length;
    const denom = sumIn + sumOut + sumCache;
    return {
      hasData: true,
      avgIn: fmtTok(sumIn / n),
      avgOut: fmtTok(sumOut / n),
      avgTools: (sumTools / n).toFixed(1),
      avgApis: (sumApis / n).toFixed(1),
      cacheRatio: denom > 0 ? ((sumCache / denom) * 100).toFixed(1) + '%' : EM_DASH,
    };
  }, [sessions]);

  return (
    <div className="space-y-3.5">
      {/* Card 1 — Failure Patterns */}
      <Card>
        <CardContent className="p-4">
          <CardLabel
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            iconClass="text-[#f0457a]"
            label="Failure Patterns"
          />
          <div className="mt-3">
            {failureGroups.length === 0 ? (
              <div className="py-2 text-[11.5px] text-[#7b7790]">No failed sessions recorded</div>
            ) : (
              <div className="space-y-1.5">
                {failureGroups.map((g) => {
                  const pct = failureTotal > 0 ? ((g.count / failureTotal) * 100).toFixed(1) : '0.0';
                  return (
                    <div
                      key={g.model}
                      className="rounded-lg border border-[rgba(240,69,122,.16)] bg-[#0e0d1c]/60 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-[11px] text-[#e9e5f7]">
                          {g.model}
                        </span>
                        <div className="flex flex-shrink-0 items-center gap-2">
                          <span className="text-[10.5px] tabular-nums text-[#918da6]">
                            {g.count}× · {pct}%
                          </span>
                          <span className="text-[10px] tabular-nums text-[#7b7790]">
                            {g.latestEndedAt > 0 ? ago(g.latestEndedAt) : EM_DASH}
                          </span>
                        </div>
                      </div>
                      {g.latestDetail ? (
                        <div className="mt-0.5 truncate text-[10px] text-[#7b7790]">
                          {truncate(g.latestDetail, 48)}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Card 2 — Stalled Workers */}
      <Card>
        <CardContent className="p-4">
          <CardLabel
            icon={<Hourglass className="h-3.5 w-3.5" />}
            iconClass="text-[#c9a8f7]"
            label="Stalled Workers"
          />
          <div className="mt-3">
            {stalled.length === 0 ? (
              <div className="py-2 text-[11.5px] text-[#7b7790]">
                No stalled workers - fleet is moving
              </div>
            ) : (
              <div className="space-y-1.5">
                {stalled.map(({ session: s, idleSeconds }) => {
                  const activity = describeSubagentActivity(s);
                  return (
                    <div
                      key={s.id}
                      className="rounded-lg border border-[rgba(167,139,250,.14)] bg-[#0e0d1c]/60 px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[11.5px] font-medium text-[#e9e5f7]">
                              {plainTitle(s)}
                            </span>
                            <span className="flex-shrink-0 font-mono text-[10px] text-[#918da6]">
                              {s.model}
                            </span>
                          </div>
                          {activity ? (
                            <div className="mt-0.5 truncate text-[10px] text-[#7b7790]">
                              {truncate(activity, 70)}
                            </div>
                          ) : null}
                        </div>
                        <div className="flex flex-shrink-0 items-center gap-1.5">
                          <span className="font-mono text-[11px] tabular-nums text-[#f0457a]">
                            {fmtT(idleSeconds)}
                          </span>
                          {onInspectSub ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-[10px]"
                              onClick={() => onInspectSub(s.id)}
                            >
                              Inspect
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Card 3 — Fleet Shape */}
      <Card>
        <CardContent className="p-4">
          <CardLabel
            icon={<GitBranch className="h-3.5 w-3.5" />}
            iconClass="text-[#c9a8f7]"
            label="Fleet Shape"
          />
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <StatTile label="Total Sessions" value={String(fleetShape.total)} />
            <StatTile label="Running" value={String(fleetShape.running)} />
            <StatTile label="Completed" value={String(fleetShape.completed)} />
            <StatTile label="Failed" value={String(fleetShape.failed)} />
            <StatTile label="Max Fan-out" value={String(fleetShape.maxFanout)} />
            <StatTile label="Avg Fan-out" value={fleetShape.avgFanout} />
            <StatTile label="Avg Duration" value={fleetShape.avgDuration} />
            <StatTile label="Tree Depth" value={String(fleetShape.treeDepth)} />
          </div>
        </CardContent>
      </Card>

      {/* Card 4 — Efficiency */}
      <Card>
        <CardContent className="p-4">
          <CardLabel
            icon={<Gauge className="h-3.5 w-3.5" />}
            iconClass="text-[#2ee6a0]"
            label="Efficiency"
          />
          <div className="mt-2 divide-y divide-[rgba(167,139,250,.08)]">
            <EfficiencyRow label="Avg Input Tokens" value={efficiency.avgIn} />
            <EfficiencyRow label="Avg Output Tokens" value={efficiency.avgOut} />
            <EfficiencyRow label="Avg Tool Calls" value={efficiency.avgTools} />
            <EfficiencyRow label="Avg API Calls" value={efficiency.avgApis} />
            <EfficiencyRow label="Cache Read Ratio" value={efficiency.cacheRatio} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default SubagentInsights;
