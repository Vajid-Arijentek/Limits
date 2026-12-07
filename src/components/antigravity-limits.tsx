'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { ModelUsage, Stats, fmtTok } from '@/lib/fleet';

export interface AntigravityQuotaBucket {
  id: string;
  name: string;
  description: string;
  window: string;
  remaining_fraction: number;
  reset_time: string;
}

export interface AntigravityQuotaGroup {
  name: string;
  description: string;
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityQuotaModel {
  id: string;
  label: string;
}

export interface AntigravityQuotaResponse {
  fetchedAt: number;
  description: string;
  groups: AntigravityQuotaGroup[];
  models: AntigravityQuotaModel[];
  hasGemini: boolean;
  hasClaude: boolean;
  error: string | null;
}

/**
 * The route may emit fetchedAt as epoch seconds or an ISO string depending on
 * the lib version; normalize to epoch seconds before storing.
 */
type RawQuotaPayload = Omit<AntigravityQuotaResponse, 'fetchedAt'> & {
  fetchedAt: number | string;
};

function toEpochSeconds(v: number | string): number {
  if (typeof v === 'number') return v;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

function remainingPct(fraction: number): number {
  return Math.round(fraction * 100);
}

/** >50% mint, 20–50% gold, <20% rose. */
function pctColor(pct: number): string {
  if (pct > 50) return '#2ee6a0';
  if (pct >= 20) return '#e0b341';
  return '#f0457a';
}

function barColorClass(pct: number): string {
  if (pct > 50) return '[&>div]:bg-none [&>div]:bg-[#2ee6a0]';
  if (pct >= 20) return '[&>div]:bg-none [&>div]:bg-[#e0b341]';
  return '[&>div]:bg-none [&>div]:bg-[#f0457a]';
}

interface ClaudeModelTotal {
  model: string;
  tokens: number;
  sessions: number;
  apiCalls: number;
}

function tokensOf(m: ModelUsage): number {
  return m.tokens ?? ((m.input_tokens ?? 0) + (m.output_tokens ?? 0));
}

interface AntigravityLimitsProps {
  /**
   * Optional fleet stats. When no Claude quota pool exists, Claude model token
   * totals observed in session stats are shown (never quota numbers).
   */
  stats?: Stats | null;
}

export function AntigravityLimits({ stats }: AntigravityLimitsProps) {
  const [data, setData] = useState<AntigravityQuotaResponse | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchAndSet = useCallback(async (force: boolean) => {
    const r = await fetch(
      force ? '/api/antigravity/quota?refresh=1' : '/api/antigravity/quota',
      { cache: 'no-store' },
    );
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const payload = (await r.json()) as RawQuotaPayload;
    return {
      ...payload,
      fetchedAt: toEpochSeconds(payload.fetchedAt),
    } satisfies AntigravityQuotaResponse;
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const normalized = await fetchAndSet(true);
      setData(normalized);
      setFetchError(null);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, [fetchAndSet]);

  useEffect(() => {
    let active = true;
    const tick = async () => {
      try {
        const normalized = await fetchAndSet(false);
        if (!active) return;
        setData(normalized);
        setFetchError(null);
      } catch (err) {
        if (!active) return;
        setFetchError(err instanceof Error ? err.message : String(err));
      }
    };
    void tick();
    const iv = setInterval(() => {
      void tick();
    }, 60_000);
    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [fetchAndSet]);

  const claudeTotals = useMemo<ClaudeModelTotal[]>(() => {
    if (!stats) return [];
    const map = new Map<string, ClaudeModelTotal>();
    const lists: ModelUsage[][] = [stats.parent_models ?? [], stats.models ?? []];
    for (const list of lists) {
      for (const m of list) {
        if (!/claude/i.test(m.model)) continue;
        const prev = map.get(m.model);
        if (prev) {
          prev.tokens += tokensOf(m);
          prev.sessions += m.sessions || 0;
          prev.apiCalls += m.api_calls || 0;
        } else {
          map.set(m.model, {
            model: m.model,
            tokens: tokensOf(m),
            sessions: m.sessions || 0,
            apiCalls: m.api_calls || 0,
          });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.tokens - a.tokens);
  }, [stats]);

  return (
    <Card>
      <CardHeader className="p-4 pb-2">
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="min-w-0">
            <CardTitle className="text-[13px] font-bold">Antigravity Token Limits</CardTitle>
            {data?.description ? (
              <CardDescription className="mt-1 text-[11px] leading-snug">{data.description}</CardDescription>
            ) : null}
          </div>
          <div className="flex flex-shrink-0 items-center gap-2">
            {data ? (
              <span className="font-mono text-[11px] text-[#918da6]">
                fetched {new Date(data.fetchedAt * 1000).toLocaleTimeString([], { hour12: false })}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                void handleRefresh();
              }}
              disabled={refreshing}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[rgba(167,139,250,.18)] bg-[#141223] px-2.5 py-1.5 text-[11.5px] font-medium text-[#c9a8f7] transition-colors hover:border-[rgba(167,139,250,.34)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-2">
        {fetchError && !data ? (
          <div className="rounded-xl border border-[rgba(240,69,122,.30)] bg-[rgba(240,69,122,.06)] p-4 text-[12px] text-[#f0457a]">
            Failed to load Antigravity quota: {fetchError}
          </div>
        ) : null}
        {data?.error ? (
          <div className="rounded-xl border border-[rgba(240,69,122,.30)] bg-[rgba(240,69,122,.06)] p-4 text-[12px] text-[#f0457a]">
            agy usage reported an error: {data.error}
          </div>
        ) : null}
        {!data && !fetchError ? (
          <div className="py-6 text-center text-[12.5px] text-[#7b7790]">Loading quota…</div>
        ) : null}
        {data && data.groups.length === 0 && !data.error ? (
          <div className="py-4 text-center text-[12.5px] text-[#7b7790]">
            No quota groups returned by agy usage.
          </div>
        ) : null}

        {data?.groups.map((group) => (
          <div
            key={group.name || group.description}
            className="rounded-xl border border-[rgba(167,139,250,.14)] bg-[#0e0d1c]/60 p-4"
          >
            <div className="mb-3">
              <div className="text-[13px] font-semibold text-[#e9e5f7]">{group.name}</div>
              {group.description ? (
                <div className="text-[11px] text-[#918da6]">{group.description}</div>
              ) : null}
            </div>
            <div className="space-y-3.5">
              {group.buckets.map((bucket) => {
                const pct = remainingPct(bucket.remaining_fraction);
                return (
                  <div key={bucket.id || `${bucket.name}-${bucket.window}`}>
                    <div className="mb-1 flex items-baseline justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[12px] font-medium text-[#e9e5f7]">
                          {bucket.name || bucket.id || 'Bucket'}
                        </span>
                        {bucket.window ? (
                          <span className="flex-shrink-0 rounded-full border border-[rgba(167,139,250,.18)] px-1.5 text-[9.5px] uppercase tracking-wider text-[#918da6]">
                            {bucket.window}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="flex-shrink-0 font-mono text-[12px] font-semibold"
                        style={{ color: pctColor(pct) }}
                      >
                        {pct}%
                      </span>
                    </div>
                    <Progress value={pct} className={barColorClass(pct)} />
                    {bucket.description || bucket.reset_time ? (
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-[#7b7790]">
                        {bucket.description ? (
                          <span className="min-w-0 truncate">{bucket.description}</span>
                        ) : null}
                        {bucket.reset_time ? (
                          <span className="flex-shrink-0">
                            Resets {new Date(bucket.reset_time).toLocaleString()}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {data && !data.hasClaude ? (
          <div className="rounded-xl border border-[rgba(240,69,122,.25)] bg-[#0e0d1c]/60 p-4">
            <div className="text-[13px] font-semibold text-[#f0457a]">Claude Models</div>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[#918da6]">
              No Claude quota pool is active or returned by <span className="font-mono text-[#c9a8f7]">agy usage</span> on
              this account. Claude models can still run against separate billing — no Claude quota numbers exist to show,
              so none are invented here.
            </p>
            {claudeTotals.length > 0 ? (
              <div className="mt-3 space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7b7790]">
                  Observed Claude token totals (session stats, not quota)
                </div>
                {claudeTotals.map((m) => (
                  <div
                    key={m.model}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(167,139,250,.14)] bg-[#121124]/70 px-3 py-1.5"
                  >
                    <span className="truncate font-mono text-[11.5px] text-[#e9e5f7]">{m.model}</span>
                    <span className="flex-shrink-0 text-[10.5px] text-[#918da6]">
                      {fmtTok(m.tokens)} tokens · {m.sessions} sessions · {m.apiCalls} api calls
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {data && data.models.length > 0 ? (
          <div>
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[#918da6]">
              Available models
            </div>
            <div className="flex flex-wrap gap-1.5">
              {data.models.map((m) => (
                <span
                  key={m.id}
                  title={m.id}
                  className="rounded-full border border-[rgba(167,139,250,.22)] bg-[rgba(167,139,250,.06)] px-2.5 py-0.5 text-[11px] text-[#c9a8f7]"
                >
                  {m.label || m.id}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default AntigravityLimits;