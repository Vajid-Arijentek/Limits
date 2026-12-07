'use client';

import { useMemo } from 'react';
import { HeartPulse } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { aggregateModels, fmtTok, type AggregatedModel, type Stats } from '@/lib/fleet';

export interface ModelHealthProps {
  data: Stats;
  /** When provided, clicking a model row reports its platform:model key. */
  onSelectModel?: (key: string) => void;
}

interface OutcomeStats {
  /** Sessions recorded for this platform:model key. */
  total: number;
  /** ended_at set and end_reason is not 'error'. */
  completed: number;
  /** end_reason === 'error'. */
  failed: number;
}

interface HealthRow extends AggregatedModel {
  outcomes: OutcomeStats;
  /** Live tokens-per-minute from the series rate maps (last 60s window). */
  burnPerMin: number;
  /** Success rate in percent; null when there are no finished sessions. */
  successRate: number | null;
}

const TOP_N = 12;

export function ModelHealth({ data, onSelectModel }: ModelHealthProps) {
  const { rows, top, bestKey } = useMemo(() => {
    const agg = aggregateModels(data);

    // Outcome stats: group recorded sessions by the same platform:model key
    // derivation used by aggregateModels.
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const outcomes = new Map<string, OutcomeStats>();
    for (const s of sessions) {
      const platform: 'hermes' | 'antigravity' =
        s.platform === 'antigravity' || s.billing_provider === 'antigravity'
          ? 'antigravity'
          : 'hermes';
      const key = `${platform}:${s.model || ''}`;
      let o = outcomes.get(key);
      if (!o) {
        o = { total: 0, completed: 0, failed: 0 };
        outcomes.set(key, o);
      }
      o.total += 1;
      if (s.end_reason === 'error') o.failed += 1;
      else if (s.ended_at) o.completed += 1;
    }

    // Burn per minute: sum the rate-map values of series points whose t falls
    // within the last 60 seconds of data.ts. Rate keys are bare model names,
    // so if both platforms ever share a model name this sums both platforms'
    // rates into that shared name (accepted assumption).
    const ts = typeof data.ts === 'number' && isFinite(data.ts) ? data.ts : 0;
    const series = Array.isArray(data.series) ? data.series : [];
    const burnByName = new Map<string, number>();
    if (ts > 0) {
      const cutoff = ts - 60;
      for (const p of series) {
        if (!p || typeof p.t !== 'number' || p.t < cutoff || p.t > ts) continue;
        if (!p.rate) continue;
        for (const [name, v] of Object.entries(p.rate)) {
          if (typeof v === 'number' && isFinite(v) && v > 0) {
            burnByName.set(name, (burnByName.get(name) ?? 0) + v);
          }
        }
      }
    }

    const empty: OutcomeStats = { total: 0, completed: 0, failed: 0 };
    const enriched: HealthRow[] = agg.map((m) => {
      const o = outcomes.get(m.key) ?? empty;
      const finished = o.completed + o.failed;
      return {
        ...m,
        outcomes: o,
        burnPerMin: burnByName.get(m.model) ?? 0,
        // Em-dash when there are no finished (completed or failed) sessions,
        // i.e. no denominator for a success rate.
        successRate: finished > 0 ? (o.completed / finished) * 100 : null,
      };
    });
    enriched.sort((a, b) => b.totalTokens - a.totalTokens);
    const top = enriched.slice(0, TOP_N);

    // Single best row among the RENDERED rows: at least 3 sessions, at least
    // 1 completed, highest success rate. Picking from `top` (not all rows)
    // guarantees the 'recommended' badge is always visible; a best row below
    // the token cut-off would otherwise be hidden. Ties keep the higher-token
    // row (rows are pre-sorted).
    let best: string | null = null;
    let bestRate = -1;
    for (const m of top) {
      if (
        m.outcomes.total >= 3 &&
        m.outcomes.completed >= 1 &&
        m.successRate !== null &&
        m.successRate > bestRate
      ) {
        bestRate = m.successRate;
        best = m.key;
      }
    }

    return { rows: enriched, top, bestKey: best };
  }, [data]);

  return (
    <Card className="p-4 min-w-0">
      {/* Header: icon + label + muted model count */}
      <div className="flex items-center gap-2 mb-3">
        <HeartPulse className="h-4 w-4 text-[#c9a8f7] flex-shrink-0" />
        <span className="text-sm font-bold">Model Health and Routing</span>
        <span className="ml-auto text-[11px] text-[#7b7790] tabular-nums">
          {rows.length} models
        </span>
      </div>

      {top.length === 0 ? (
        <div className="text-[#7b7790] text-[12.5px] text-center py-6">
          No model usage recorded yet
        </div>
      ) : (
        <div className="space-y-1">
          {top.map((m) => {
            const isAgy = m.platform === 'antigravity';
            const o = m.outcomes;
            const cacheDenom = m.inputTokens + m.outputTokens + m.cacheReadTokens;
            const cachePct = cacheDenom > 0 ? (m.cacheReadTokens / cacheDenom) * 100 : null;
            const isBest = bestKey === m.key;
            const isAtRisk = o.failed >= 2 && m.successRate !== null && m.successRate < 70;
            return (
              <button
                key={m.key}
                type="button"
                onClick={onSelectModel ? () => onSelectModel(m.key) : undefined}
                className={`w-full text-left p-2 rounded-xl border border-transparent hover:border-[rgba(167,139,250,.28)] hover:bg-[rgba(124,98,205,.06)] transition-colors ${
                  onSelectModel ? 'cursor-pointer' : 'cursor-default'
                }`}
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[12.5px] font-semibold text-[#e9e5f7] truncate" title={m.model}>
                    {m.model}
                  </span>
                  <span
                    className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded flex-shrink-0 ${
                      isAgy
                        ? 'bg-[rgba(167,139,250,.14)] text-[#c9a8f7]'
                        : 'bg-[rgba(46,230,160,.10)] text-[#2ee6a0]'
                    }`}
                  >
                    {isAgy ? 'agy' : 'hermes'}
                  </span>
                  <span className="flex items-center gap-1 flex-shrink-0">
                    {m.roles.includes('orchestrator') && (
                      <span className="text-[10px] font-mono uppercase px-1 py-0.5 rounded bg-[rgba(124,98,205,.12)] text-[#918da6]">
                        orch
                      </span>
                    )}
                    {m.roles.includes('subagent') && (
                      <span className="text-[10px] font-mono uppercase px-1 py-0.5 rounded bg-[rgba(124,98,205,.12)] text-[#918da6]">
                        sub
                      </span>
                    )}
                  </span>
                  <span className="ml-auto flex items-center gap-2 flex-shrink-0 tabular-nums">
                    <span className="text-[10px] text-[#7b7790]">
                      {m.successRate === null ? '—' : `${m.successRate.toFixed(1)}%`}
                    </span>
                    {isBest && (
                      <Badge variant="running" className="text-[10px] px-1.5 py-0">
                        recommended
                      </Badge>
                    )}
                    {isAtRisk && (
                      <Badge variant="failed" className="text-[10px] px-1.5 py-0">
                        at risk
                      </Badge>
                    )}
                    <span className="text-[12px] font-semibold text-white/85">
                      {fmtTok(m.totalTokens)}
                    </span>
                  </span>
                </div>
                <div className="flex items-center gap-3 flex-wrap mt-1 text-[9.5px] text-[#6a6680] tabular-nums">
                  <span>{o.total} sessions</span>
                  <span className={m.burnPerMin > 0 ? 'text-[#2ee6a0]' : undefined}>
                    {m.burnPerMin > 0 ? `${fmtTok(m.burnPerMin)}/min` : 'idle'}
                  </span>
                  <span>
                    {cachePct === null ? '—' : `${cachePct.toFixed(0)}% cache`}
                  </span>
                  <span>{m.apiCalls} api calls</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {top.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-[rgba(167,139,250,.10)] text-[10px] text-[#7b7790]">
          Success rate covers recorded sessions only - burn rate is the live 60s token rate.
        </div>
      )}
    </Card>
  );
}

export default ModelHealth;
