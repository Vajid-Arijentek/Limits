'use client';

import { useId, useMemo, useState } from 'react';
import { Card } from '@/components/ui/card';
import {
  BUCKET_S,
  OrchestratorSession,
  SeriesPoint,
  Stats,
  SubagentSession,
  WINDOW_S,
  aggregateModels,
  clock,
  fmtTok,
  niceCeil,
  smooth,
} from '@/lib/fleet';

/* ------------------------------------------------------------------ */
/* Palette (modern dark analytics infographic)                         */
/* ------------------------------------------------------------------ */

const CYAN = '#5cc8e0';
const MINT = '#2ee6a0';
const CORAL = '#f47296';
const ROSE = '#f0457a';
const VIOLET = '#a78bfa';
const AMBER = '#e0b341';
const SLATE = '#55506e';

const SERIES_COLORS = [CYAN, CORAL, VIOLET, MINT, AMBER, ROSE];

const DIM = '#7b7790';
const FAINT = '#918da6';
const BRIGHT = '#e9e5f7';

/* ------------------------------------------------------------------ */
/* LayeredFlowChart                                                    */
/* ------------------------------------------------------------------ */

export interface LayeredFlowChartProps {
  data: Stats;
  series: SeriesPoint[];
  field: 'rate' | 'session_rate';
  allowedKeys?: Set<string>;
  labelForKey?: (k: string) => string;
  scopeTitle: string;
  scopeBadge: string;
  scopeSubtitle: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens?: number;
  emptyText?: string;
}

interface FlowLayer {
  key: string;
  label: string;
  color: string;
  vals: number[];
  total: number;
}

interface FlowChartModel {
  labels: string[];
  layers: FlowLayer[];
  maxV: number;
  /** how many x-buckets carry at least one non-zero value */
  nonZero: number;
}

function buildLiveModel(
  series: SeriesPoint[],
  field: 'rate' | 'session_rate',
  allowedKeys?: Set<string>,
  labelForKey?: (k: string) => string
): FlowChartModel | null {
  if (!series || series.length < 2) return null;
  const now = series[series.length - 1].t;
  const tStart = Math.max(series[0].t, now - WINDOW_S);
  const win = series.filter((s) => s.t >= tStart);
  if (win.length < 2) return null;

  const buckets: Array<{ b: number; t0: number; vals: Record<string, number> }> = [];
  let cur: { b: number; t0: number; vals: Record<string, number> } | null = null;
  for (const s of win) {
    const b = Math.floor((s.t - tStart) / BUCKET_S);
    if (!cur || cur.b !== b) {
      cur = { b, t0: tStart + b * BUCKET_S, vals: {} };
      buckets.push(cur);
    }
    const src = s[field] || {};
    for (const k in src) {
      if (allowedKeys && !allowedKeys.has(k)) continue;
      const v = src[k] || 0;
      if (v > 0 || cur.vals[k] !== undefined) {
        cur.vals[k] = (cur.vals[k] || 0) + v;
      }
    }
  }

  const tot: Record<string, number> = {};
  for (const b of buckets) {
    for (const k in b.vals) tot[k] = (tot[k] || 0) + b.vals[k];
  }
  const keys = Object.keys(tot)
    .filter((k) => tot[k] > 0)
    .sort((a, b) => tot[b] - tot[a])
    .slice(0, 5);
  if (!keys.length || buckets.length < 2) return null;

  const layers: FlowLayer[] = keys.map((k, i) => ({
    key: k,
    label: labelForKey ? labelForKey(k) : k,
    color: SERIES_COLORS[i % SERIES_COLORS.length],
    vals: buckets.map((b) => b.vals[k] || 0),
    total: tot[k],
  }));

  const peakBucket = Math.max(
    10,
    ...buckets.map((b) => Math.max(...keys.map((k) => b.vals[k] || 0)))
  );
  const nonZero = buckets.filter((b) => keys.some((k) => (b.vals[k] || 0) > 0)).length;

  return {
    labels: buckets.map((b) => clock(b.t0)),
    layers,
    maxV: niceCeil(peakBucket),
    nonZero,
  };
}

function buildDailyModel(data: Stats): FlowChartModel | null {
  const rows = (data.analytics?.daily || []).filter((d) => d.day);
  if (rows.length < 2) return null;
  const sorted = [...rows]
    .sort((a, b) => String(a.day).localeCompare(String(b.day)))
    .slice(-30);

  const mk = (
    key: string,
    label: string,
    color: string,
    get: (d: (typeof sorted)[number]) => number
  ): FlowLayer => ({
    key,
    label,
    color,
    vals: sorted.map(get),
    total: sorted.reduce((acc, d) => acc + get(d), 0),
  });

  const layers: FlowLayer[] = [
    mk('total', 'Total tokens', VIOLET, (d) => d.total_tokens || 0),
    mk('input', 'Input tokens', CYAN, (d) => d.input_tokens || 0),
    mk('output', 'Output tokens', CORAL, (d) => d.output_tokens || 0),
  ];

  const peak = Math.max(10, ...layers.flatMap((l) => l.vals));
  return {
    labels: sorted.map((d) => String(d.day).slice(5)),
    layers,
    maxV: niceCeil(peak),
    nonZero: sorted.length,
  };
}

function FlowLayersSvg({ model }: { model: FlowChartModel }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const W = 820;
  const H = 250;
  const PAD = { l: 48, r: 18, t: 22, b: 26 };
  const n = model.labels.length;
  const base = H - PAD.b;

  const xAt = (i: number) => (n <= 1 ? PAD.l : PAD.l + (i * (W - PAD.l - PAD.r)) / (n - 1));
  const yAt = (v: number) => PAD.t + (1 - Math.min(1, v / model.maxV)) * (H - PAD.t - PAD.b);

  const gridVals = [0, 1, 2, 3, 4].map((g) => (model.maxV * g) / 4);
  const xTickIdx = [0, 1, 2, 3].map((g) => Math.round((g * (n - 1)) / 3));

  return (
    <svg className="w-full h-auto" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Token flow layers">
      <defs>
        {model.layers.map((l, i) => (
          <linearGradient key={l.key} id={`${uid}-g${i}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={l.color} stopOpacity="0.30" />
            <stop offset="70%" stopColor={l.color} stopOpacity="0.08" />
            <stop offset="100%" stopColor={l.color} stopOpacity="0.01" />
          </linearGradient>
        ))}
      </defs>

      {/* dashed gridlines */}
      {gridVals.map((v, g) => {
        const y = yAt(v);
        return (
          <g key={g}>
            <line
              x1={PAD.l}
              y1={y}
              x2={W - PAD.r}
              y2={y}
              stroke="rgba(167,139,250,.12)"
              strokeDasharray="3 5"
            />
            <text
              x={PAD.l - 7}
              y={y + 3.5}
              textAnchor="end"
              fill="rgba(145,141,166,.62)"
              fontSize="10"
            >
              {g ? fmtTok(Math.round(v)) : '0'}
            </text>
          </g>
        );
      })}

      {/* x-axis labels */}
      {Array.from(new Set(xTickIdx)).map((idx) => (
        <text
          key={idx}
          x={xAt(idx)}
          y={H - 8}
          textAnchor="middle"
          fill="rgba(145,141,166,.62)"
          fontSize="10"
        >
          {model.labels[idx]}
        </text>
      ))}

      {/* layered gradient area curves (largest first, behind) */}
      {model.layers.map((l, i) => {
        const pts = l.vals.map((v, xi) => [xAt(xi), yAt(v)]);
        const line = smooth(pts, PAD.t, base);
        const area = `${line} L ${xAt(n - 1).toFixed(1)} ${base.toFixed(1)} L ${xAt(0).toFixed(
          1
        )} ${base.toFixed(1)} Z`;
        return (
          <g key={l.key}>
            <path d={area} fill={`url(#${uid}-g${i})`} />
            <path
              d={line}
              fill="none"
              stroke={l.color}
              strokeWidth={i === 0 ? 2.4 : 1.7}
              strokeOpacity={0.92}
            />
          </g>
        );
      })}

      {/* peak callout annotations on the top 2 series */}
      {model.layers.slice(0, 2).map((l) => {
        let pi = 0;
        for (let i = 1; i < l.vals.length; i++) if (l.vals[i] > l.vals[pi]) pi = i;
        const v = l.vals[pi];
        if (v <= 0 || n < 2) return null;
        const px = xAt(pi);
        const py = yAt(v);
        const down = py < H * 0.55;
        const stemEnd = down ? Math.min(py + 20, base - 4) : Math.max(py - 20, PAD.t + 4);
        const dir = px > W - 200 ? -1 : 1;
        const elbowEnd = px + dir * 30;
        const label = l.label.length > 22 ? l.label.slice(0, 21) + '…' : l.label;
        return (
          <g key={`peak-${l.key}`}>
            <circle
              cx={px}
              cy={py}
              r={8.5}
              fill="none"
              stroke={l.color}
              strokeOpacity={0.22}
              strokeWidth={1.5}
            />
            <circle cx={px} cy={py} r={4.5} fill="none" stroke={l.color} strokeWidth={2} />
            <line
              x1={px}
              y1={down ? py + 7 : py - 7}
              x2={px}
              y2={stemEnd}
              stroke={l.color}
              strokeOpacity={0.55}
              strokeWidth={1}
            />
            <line
              x1={px}
              y1={stemEnd}
              x2={elbowEnd}
              y2={stemEnd}
              stroke={l.color}
              strokeOpacity={0.55}
              strokeWidth={1}
            />
            <text
              x={elbowEnd + dir * 5}
              y={down ? stemEnd + 3.5 : stemEnd - 5}
              textAnchor={dir > 0 ? 'start' : 'end'}
              fill={l.color}
              fontSize="11"
              fontWeight={700}
            >
              {fmtTok(v)}
            </text>
            <text
              x={elbowEnd + dir * 5}
              y={down ? stemEnd + 14.5 : stemEnd - 16}
              textAnchor={dir > 0 ? 'start' : 'end'}
              fill="rgba(180,176,204,.72)"
              fontSize="9"
            >
              Peak {label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function LayeredFlowChart(props: LayeredFlowChartProps) {
  const {
    data,
    series,
    field,
    allowedKeys,
    labelForKey,
    scopeTitle,
    scopeBadge,
    scopeSubtitle,
    totalTokens,
    inputTokens,
    outputTokens,
    cacheTokens,
    emptyText = 'No token flow data yet — waiting for sessions…',
  } = props;

  const liveModel = useMemo(
    () => buildLiveModel(series, field, allowedKeys, labelForKey),
    [series, field, allowedKeys, labelForKey]
  );
  const dailyModel = useMemo(() => buildDailyModel(data), [data]);

  // Auto-select Daily 30d when the live series is too thin for a rich graph.
  const liveRich = (liveModel?.nonZero ?? 0) >= 2;
  const [userMode, setUserMode] = useState<'live' | 'daily' | null>(null);
  const mode: 'live' | 'daily' = userMode === 'daily' && dailyModel ? 'daily' : liveRich ? 'live' : dailyModel ? 'daily' : 'live';
  const model = mode === 'live' ? liveModel : dailyModel;

  const miniStats = [
    { label: 'Input', value: inputTokens, color: CYAN },
    { label: 'Output', value: outputTokens, color: MINT },
    cacheTokens != null
      ? { label: 'Cache', value: cacheTokens, color: VIOLET }
      : { label: 'Total', value: totalTokens, color: AMBER },
  ];

  return (
    <Card className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5 p-5">
      {/* Left: scope summary */}
      <div className="flex flex-col justify-center gap-4 min-w-0">
        <div className="min-w-0">
          <span
            className="inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.14em] text-[#0a0f14] shadow-[0_0_18px_rgba(92,200,224,.25)]"
            style={{ background: `linear-gradient(90deg, ${CYAN}, ${MINT})` }}
          >
            {scopeBadge}
          </span>
          <div className="mt-2.5 text-[34px] leading-none font-bold tracking-tight tabular-nums text-[#f2f0fb] truncate">
            {scopeTitle}
          </div>
          <div className="mt-1.5 text-[12px] leading-snug" style={{ color: FAINT }}>
            {scopeSubtitle}
          </div>
        </div>

        <div className="space-y-2">
          {miniStats.map((s) => (
            <div
              key={s.label}
              className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(167,139,250,.10)] bg-[#141223]/70 px-3 py-2"
            >
              <span className="flex items-center gap-2 text-[10.5px] uppercase tracking-[.1em]" style={{ color: DIM }}>
                <span className="w-2 h-2 rounded-[3px] flex-shrink-0" style={{ backgroundColor: s.color }} />
                {s.label}
              </span>
              <span className="text-[14px] font-bold tabular-nums" style={{ color: s.color }}>
                {fmtTok(s.value)}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Right: layered chart with Live/Daily toggle */}
      <div className="min-w-0 flex flex-col">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-[11px] font-semibold uppercase tracking-[.12em]" style={{ color: DIM }}>
            Token Flow Layers
          </div>
          <div className="flex items-center gap-1 rounded-full border border-[rgba(167,139,250,.16)] bg-[#141223] p-0.5">
            {(
              [
                ['live', 'Live 15m', Boolean(liveModel)],
                ['daily', 'Daily 30d', Boolean(dailyModel)],
              ] as const
            ).map(([m, label, enabled]) => (
              <button
                key={m}
                type="button"
                disabled={!enabled}
                onClick={() => setUserMode(m)}
                className={`px-2.5 py-1 rounded-full text-[10.5px] font-semibold cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-default ${
                  mode === m
                    ? 'text-[#0a0f14]'
                    : 'text-[#918da6] hover:text-[#e9e5f7]'
                }`}
                style={
                  mode === m
                    ? { background: `linear-gradient(90deg, ${CYAN}, ${VIOLET})` }
                    : undefined
                }
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {model ? (
          <>
            {/* square swatch legend */}
            <div className="flex gap-3.5 flex-wrap pt-2.5 pb-1">
              {model.layers.map((l) => (
                <span
                  key={l.key}
                  className="inline-flex items-center gap-1.5 text-[11px] tabular-nums min-w-0"
                  style={{ color: FAINT }}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-[3px] inline-block flex-shrink-0"
                    style={{ backgroundColor: l.color }}
                  />
                  <b className="font-semibold truncate max-w-[160px]" style={{ color: BRIGHT }}>
                    {l.label}
                  </b>
                  {fmtTok(l.total)}
                </span>
              ))}
            </div>
            <FlowLayersSvg model={model} />
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-center py-10 text-[12.5px]" style={{ color: DIM }}>
            {emptyText}
          </div>
        )}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* TokenFlowBottomCards                                                */
/* ------------------------------------------------------------------ */

export interface TokenFlowBottomCardsProps {
  data: Stats;
  scopedTokens?: {
    input: number;
    output: number;
    cache: number;
    total: number;
    apiCalls: number;
    toolCalls: number;
  };
  scopedDescendants?: SubagentSession[];
  scopedRoot?: OrchestratorSession | SubagentSession | null;
  onSelectModel?: (modelKey: string) => void;
  onSelectSession?: (sessionId: string) => void;
}

interface DonutSlice {
  label: string;
  value: number;
  color: string;
  modelKey?: string;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function slicePath(
  cx: number,
  cy: number,
  r0: number,
  r1: number,
  a0: number,
  a1: number
): string {
  const [x0, y0] = polar(cx, cy, r1, a0);
  const [x1, y1] = polar(cx, cy, r1, a1);
  const [x2, y2] = polar(cx, cy, r0, a1);
  const [x3, y3] = polar(cx, cy, r0, a0);
  const la = a1 - a0 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r1} ${r1} 0 ${la} 1 ${x1.toFixed(2)} ${y1.toFixed(
    2
  )} L${x2.toFixed(2)} ${y2.toFixed(2)} A${r0} ${r0} 0 ${la} 0 ${x3.toFixed(2)} ${y3.toFixed(2)} Z`;
}

function TokenSourcesDonut({
  slices,
  onSliceClick,
}: {
  slices: DonutSlice[];
  onSliceClick?: (s: DonutSlice) => void;
}) {
  const sum = slices.reduce((acc, s) => acc + s.value, 0);
  if (sum <= 0) {
    return (
      <div className="flex items-center justify-center py-10 text-[12px]" style={{ color: DIM }}>
        No token usage recorded yet.
      </div>
    );
  }

  const CX = 100;
  const CY = 100;
  const R_IN = 42;
  const STAGGER = [0, -7, 4, -3, 7, 2];
  const GAP = 3;

  const arcs = slices.map((s, i) => {
    const startFrac = slices.slice(0, i).reduce((a, x) => a + x.value / sum, 0);
    const frac = s.value / sum;
    const span = frac * 360;
    const acc = startFrac * 360;
    const a0 = acc + (slices.length > 1 ? GAP / 2 : 0);
    const a1 = acc + span - (slices.length > 1 ? GAP / 2 : 0);
    return { s, i, a0, a1: Math.max(a0 + 0.5, a1), frac, rOut: 74 + STAGGER[i % STAGGER.length] };
  });

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="0 0 200 200" className="w-[178px] h-[178px]" role="img" aria-label="Token sources">
        {/* crisp glowing inner core ring */}
        <circle cx={CX} cy={CY} r={38} fill="none" stroke="rgba(92,200,224,.14)" strokeWidth={5} />
        <circle cx={CX} cy={CY} r={33} fill="#141223" stroke="rgba(92,200,224,.55)" strokeWidth={1.5} />
        <text x={CX} y={CY - 2} textAnchor="middle" fill={BRIGHT} fontSize="15" fontWeight={700}>
          {fmtTok(sum)}
        </text>
        <text x={CX} y={CY + 12} textAnchor="middle" fill={DIM} fontSize="8.5" letterSpacing="1.5">
          TOKENS
        </text>

        {arcs.map(({ s, i, a0, a1, frac, rOut }) => {
          const clickable = Boolean(onSliceClick && s.modelKey);
          return (
            <g
              key={s.label + i}
              onClick={clickable ? () => onSliceClick?.(s) : undefined}
              className={clickable ? 'cursor-pointer' : undefined}
            >
              <title>{`${s.label} — ${fmtTok(s.value)} (${Math.round(frac * 100)}%)`}</title>
              <path d={slicePath(CX, CY, R_IN, rOut, a0, a1)} fill={s.color} fillOpacity={0.88} />
              {frac >= 0.06 &&
                (() => {
                  const mid = (a0 + a1) / 2;
                  const rMid = R_IN + (rOut - R_IN) * 0.55;
                  const [tx, ty] = polar(CX, CY, rMid, mid);
                  return (
                    <text
                      x={tx}
                      y={ty + 3}
                      textAnchor="middle"
                      fill="#0c0b1a"
                      fontSize="9.5"
                      fontWeight={700}
                      pointerEvents="none"
                    >
                      {Math.round(frac * 100)}%
                    </text>
                  );
                })()}
            </g>
          );
        })}
      </svg>

      {/* square legend */}
      <div className="w-full grid grid-cols-2 gap-x-3 gap-y-1.5 mt-3">
        {arcs.map(({ s, i, frac }) => (
          <button
            key={s.label + i}
            type="button"
            disabled={!onSliceClick || !s.modelKey}
            onClick={s.modelKey && onSliceClick ? () => onSliceClick(s) : undefined}
            className={`flex items-center gap-1.5 min-w-0 text-left text-[10.5px] ${
              onSliceClick && s.modelKey ? 'cursor-pointer hover:opacity-80' : 'cursor-default'
            }`}
          >
            <span
              className="w-2 h-2 rounded-[2px] flex-shrink-0"
              style={{ backgroundColor: s.color }}
            />
            <span className="truncate" style={{ color: FAINT }}>
              {s.label}
            </span>
            <span className="ml-auto tabular-nums flex-shrink-0" style={{ color: DIM }}>
              {Math.round(frac * 100)}%
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function FlowBar({
  label,
  display,
  pct,
  from,
  to,
}: {
  label: string;
  display: string;
  pct: number;
  from: string;
  to: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="w-[74px] flex-shrink-0 text-[10px] uppercase tracking-[.08em] text-right"
        style={{ color: DIM }}
      >
        {label}
      </span>
      <div className="flex-1 h-2 rounded-full bg-[rgba(124,98,205,.10)] overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(1.5, Math.min(100, pct * 100))}%`,
            background: `linear-gradient(90deg, ${from}, ${to})`,
          }}
        />
      </div>
      <span
        className="w-[52px] flex-shrink-0 text-[11px] font-semibold tabular-nums text-right"
        style={{ color: BRIGHT }}
      >
        {display}
      </span>
    </div>
  );
}

export function TokenFlowBottomCards(props: TokenFlowBottomCardsProps) {
  const { data, scopedTokens, scopedDescendants, scopedRoot, onSelectModel, onSelectSession } = props;

  const models = useMemo(() => aggregateModels(data), [data]);

  /* ---------------- Card 1: Token Sources ---------------- */

  const isScoped = Boolean(scopedRoot);
  const donutSlices = useMemo<DonutSlice[]>(() => {
    if (isScoped && scopedRoot) {
      const rootTok =
        'tokens' in scopedRoot && scopedRoot.tokens != null
          ? scopedRoot.tokens
          : (scopedRoot.input_tokens || 0) + (scopedRoot.output_tokens || 0);
      const subTok = (scopedDescendants || []).reduce(
        (acc, s) => acc + (s.input_tokens || 0) + (s.output_tokens || 0),
        0
      );
      const out: DonutSlice[] = [];
      if (rootTok > 0) out.push({ label: 'Orchestrator', value: rootTok, color: CYAN });
      if (subTok > 0) out.push({ label: 'Subagents', value: subTok, color: CORAL });
      return out;
    }
    const top = models.slice(0, 4);
    const other = models.slice(4).reduce((acc, m) => acc + m.totalTokens, 0);
    const out: DonutSlice[] = top
      .filter((m) => m.totalTokens > 0)
      .map((m, i) => ({ label: m.model, value: m.totalTokens, color: SERIES_COLORS[i % SERIES_COLORS.length], modelKey: m.key }));
    if (other > 0) out.push({ label: 'Other', value: other, color: SLATE });
    return out;
  }, [isScoped, scopedRoot, scopedDescendants, models]);

  /* ---------------- Card 2: How Tokens Flowed ---------------- */

  const totals = useMemo(() => {
    if (scopedTokens) return scopedTokens;
    let input = 0;
    let output = 0;
    let cache = 0;
    let api = 0;
    let tool = 0;
    for (const o of data.orchestrators || []) {
      input += o.input_tokens || 0;
      output += o.output_tokens || 0;
      cache += o.cache_read_tokens || 0;
      api += o.api_call_count || 0;
      tool += o.tool_call_count || 0;
    }
    for (const s of data.sessions || []) {
      input += s.input_tokens || 0;
      output += s.output_tokens || 0;
      cache += s.cache_read_tokens || 0;
      api += s.api_call_count || 0;
      tool += s.tool_call_count || 0;
    }
    return { input, output, cache, total: input + output, apiCalls: api, toolCalls: tool };
  }, [scopedTokens, data]);

  const tokMax = Math.max(1, totals.input, totals.cache, totals.output);
  const callMax = Math.max(1, totals.apiCalls, totals.toolCalls);
  const cacheHitPct =
    totals.cache > 0 ? Math.round((100 * totals.cache) / Math.max(1, totals.total + totals.cache)) : 0;
  const ioDen = totals.input + totals.output;
  const outputPct = ioDen > 0 ? Math.round((100 * totals.output) / ioDen) : 0;
  const headline = totals.cache > 0 ? `${cacheHitPct}%` : `${outputPct}%`;
  const headlineColor = totals.cache > 0 ? MINT : CYAN;
  const headlineCaption =
    totals.cache > 0
      ? 'cache-hit rate — prompt tokens served from cache instead of fresh context'
      : 'of generated tokens were model output (vs fresh input context)';

  const flowRows = [
    { label: 'Input', display: fmtTok(totals.input), pct: totals.input / tokMax, from: CYAN, to: VIOLET },
    { label: 'Cache', display: fmtTok(totals.cache), pct: totals.cache / tokMax, from: VIOLET, to: ROSE },
    { label: 'Output', display: fmtTok(totals.output), pct: totals.output / tokMax, from: CORAL, to: AMBER },
    { label: 'API Calls', display: String(totals.apiCalls), pct: totals.apiCalls / callMax, from: AMBER, to: MINT },
    { label: 'Tool Calls', display: String(totals.toolCalls), pct: totals.toolCalls / callMax, from: MINT, to: CYAN },
  ];

  /* ---------------- Card 3: Top Models ---------------- */

  const grandTotal = models.reduce((acc, m) => acc + m.totalTokens, 0);
  const top3 = models.slice(0, 3);
  const rest = models.slice(3, 10);
  const TOP_COLORS = [CYAN, CORAL, VIOLET];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
      {/* Card 1 — Token Sources */}
      <Card className="p-4 flex flex-col">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.12em]" style={{ color: DIM }}>
          <span className="w-2 h-2 rounded-[3px]" style={{ backgroundColor: CYAN }} />
          Token Sources
        </div>
        <div className="flex-1 flex flex-col justify-center pt-2">
          <TokenSourcesDonut
            slices={donutSlices}
            onSliceClick={
              onSelectModel
                ? (s) => {
                    if (s.modelKey) onSelectModel(s.modelKey);
                  }
                : undefined
            }
          />
          {isScoped && scopedRoot && onSelectSession && (
            <button
              type="button"
              onClick={() => onSelectSession(scopedRoot.id)}
              className="mt-3 self-center text-[10.5px] px-2.5 py-1 rounded-full border border-[rgba(92,200,224,.35)] text-[#5cc8e0] hover:bg-[rgba(92,200,224,.10)] cursor-pointer transition-colors"
            >
              Focus session
            </button>
          )}
        </div>
      </Card>

      {/* Card 2 — How Tokens Flowed */}
      <Card className="p-4 flex flex-col">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.12em]" style={{ color: DIM }}>
          <span className="w-2 h-2 rounded-[3px]" style={{ backgroundColor: CORAL }} />
          How Tokens Flowed
        </div>
        <div className="flex-1 flex flex-col justify-center pt-2">
          <div className="text-[40px] leading-none font-bold tabular-nums" style={{ color: headlineColor }}>
            {headline}
          </div>
          <div className="mt-1.5 text-[11px] leading-snug" style={{ color: FAINT }}>
            {headlineCaption}
          </div>
          <div className="mt-4 space-y-2.5">
            {flowRows.map((r) => (
              <FlowBar key={r.label} label={r.label} display={r.display} pct={r.pct} from={r.from} to={r.to} />
            ))}
          </div>
        </div>
      </Card>

      {/* Card 3 — Top Models */}
      <Card className="p-4 flex flex-col">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.12em]" style={{ color: DIM }}>
          <span className="w-2 h-2 rounded-[3px]" style={{ backgroundColor: VIOLET }} />
          Top Models
        </div>
        <div className="flex-1 flex flex-col justify-center pt-2">
          {top3.length === 0 ? (
            <div className="text-[12px] py-6 text-center" style={{ color: DIM }}>
              No model usage recorded yet.
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {top3.map((m, i) => {
                  const pct = grandTotal > 0 ? Math.round((100 * m.totalTokens) / grandTotal) : 0;
                  const Row = onSelectModel ? 'button' : 'div';
                  return (
                    <Row
                      key={m.key}
                      {...(onSelectModel
                        ? { type: 'button' as const, onClick: () => onSelectModel(m.key), title: m.model }
                        : {})}
                      className={`w-full flex items-baseline gap-2 text-left ${
                        onSelectModel ? 'cursor-pointer hover:opacity-80' : ''
                      }`}
                    >
                      <span className="text-[12px] font-bold tabular-nums flex-shrink-0" style={{ color: TOP_COLORS[i] }}>
                        #{i + 1}
                      </span>
                      <span
                        className="text-[14.5px] font-bold truncate max-w-[46%]"
                        style={{ color: TOP_COLORS[i] }}
                      >
                        {m.model}
                      </span>
                      <span
                        className="flex-1 border-b border-dotted mb-[3px]"
                        style={{ borderColor: 'rgba(145,141,166,.35)' }}
                      />
                      <span className="text-[12px] font-semibold tabular-nums flex-shrink-0" style={{ color: BRIGHT }}>
                        {fmtTok(m.totalTokens)}
                      </span>
                      <span className="text-[10.5px] tabular-nums flex-shrink-0 w-8 text-right" style={{ color: DIM }}>
                        {pct}%
                      </span>
                    </Row>
                  );
                })}
              </div>

              {rest.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-[rgba(167,139,250,.10)] space-y-1">
                  {rest.map((m, i) => {
                    const pct = grandTotal > 0 ? Math.round((100 * m.totalTokens) / grandTotal) : 0;
                    const Row = onSelectModel ? 'button' : 'div';
                    return (
                      <Row
                        key={m.key}
                        {...(onSelectModel
                          ? { type: 'button' as const, onClick: () => onSelectModel(m.key), title: m.model }
                          : {})}
                        className={`w-full flex items-baseline gap-2 text-left ${
                          onSelectModel ? 'cursor-pointer hover:opacity-80' : ''
                        }`}
                      >
                        <span className="text-[10px] tabular-nums flex-shrink-0 w-5" style={{ color: DIM }}>
                          #{i + 4}
                        </span>
                        <span className="text-[11px] truncate max-w-[46%]" style={{ color: FAINT }}>
                          {m.model}
                        </span>
                        <span
                          className="flex-1 border-b border-dotted mb-[3px]"
                          style={{ borderColor: 'rgba(145,141,166,.22)' }}
                        />
                        <span className="text-[10.5px] tabular-nums flex-shrink-0" style={{ color: FAINT }}>
                          {fmtTok(m.totalTokens)}
                        </span>
                        <span className="text-[10px] tabular-nums flex-shrink-0 w-8 text-right" style={{ color: DIM }}>
                          {pct}%
                        </span>
                      </Row>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}