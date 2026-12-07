'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Cpu, Search, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  AggregatedModel,
  Stats,
  ago,
  fmtDuration,
  fmtTok,
  plainTitle,
  shortId,
  statusOf,
} from '@/lib/fleet';

interface ModelDropdownProps {
  models: AggregatedModel[];
  selectedKey: string;
  onSelect: (key: string) => void;
  placeholder?: string;
}

export function ModelDropdown({
  models,
  selectedKey,
  onSelect,
  placeholder = 'Select Hermes or Antigravity model…',
}: ModelDropdownProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [platformScope, setPlatformScope] = useState<'all' | 'antigravity' | 'hermes'>('all');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const selected = models.find((m) => m.key === selectedKey) || null;

  const q = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    return models.filter((m) => {
      if (platformScope !== 'all' && m.platform !== platformScope) return false;
      if (!q) return true;
      const hay = `${m.model} ${m.platform} ${m.providers.join(' ')} ${m.roles.join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [models, platformScope, q]);

  const agyModels = filtered.filter((m) => m.platform === 'antigravity');
  const hermesModels = filtered.filter((m) => m.platform === 'hermes');

  return (
    <div className="relative flex items-center gap-1.5" ref={containerRef}>
      <div className="relative flex-1 min-w-[230px]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 w-full px-3 py-2 rounded-xl border border-[rgba(167,139,250,.18)] bg-[#141223] text-left text-[12px] cursor-pointer hover:border-[rgba(167,139,250,.34)] transition-colors"
        >
          <Cpu className="w-3.5 h-3.5 text-[#c9a8f7] flex-shrink-0" />
          {selected ? (
            <span className="flex items-center gap-2 min-w-0 flex-1">
              <span className="text-[#e9e5f7] truncate font-medium font-mono">
                {selected.model}
              </span>
              <span
                className={`text-[9.5px] px-1.5 py-0.5 rounded font-mono uppercase flex-shrink-0 ${
                  selected.platform === 'antigravity'
                    ? 'bg-[rgba(167,139,250,.18)] text-[#c9a8f7]'
                    : 'bg-[rgba(46,230,160,.12)] text-[#2ee6a0]'
                }`}
              >
                {selected.platform === 'antigravity' ? 'agy' : 'hermes'}
              </span>
              <span className="text-[10.5px] text-[#918da6] font-mono tabular-nums ml-auto flex-shrink-0">
                {fmtTok(selected.totalTokens)}
              </span>
            </span>
          ) : (
            <span className="text-[#7b7790] truncate flex-1">{placeholder}</span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-[#7b7790] flex-shrink-0 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>

        {open && (
          <div className="absolute z-50 top-full mt-1.5 w-full min-w-[320px] rounded-xl border border-[rgba(167,139,250,.22)] bg-[#0e0d1c]/97 backdrop-blur-2xl shadow-[0_24px_64px_rgba(0,0,0,.85)] overflow-hidden animate-dd-in">
            <div className="flex items-center gap-2 px-3 py-2 border-b border-[rgba(167,139,250,.10)]">
              <Search className="w-3.5 h-3.5 text-[#7b7790] flex-shrink-0" />
              <input
                placeholder="Search Hermes & Antigravity models…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
                className="w-full border-none bg-transparent text-[#e9e5f7] text-[12px] py-0.5 outline-none placeholder:text-[#5c5775]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="text-[#7b7790] hover:text-[#e9e5f7] cursor-pointer"
                  aria-label="Clear model search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between px-3 py-1.5 border-b border-[rgba(167,139,250,.08)] bg-[rgba(124,98,205,.04)] text-[10.5px]">
              <span className="text-[#7b7790]">Platform</span>
              <div className="flex gap-1">
                {(
                  [
                    ['all', `All (${models.length})`],
                    ['antigravity', 'Antigravity'],
                    ['hermes', 'Hermes'],
                  ] as const
                ).map(([p, lbl]) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPlatformScope(p)}
                    className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                      platformScope === p
                        ? 'bg-gradient-to-r from-[#d8b4fe] to-[#a78bfa] text-[#090a16] font-semibold'
                        : 'text-[#7b7790] hover:text-[#e9e5f7]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[340px] overflow-y-auto divide-y divide-[rgba(167,139,250,.06)]">
              <button
                type="button"
                onClick={() => {
                  onSelect('');
                  setOpen(false);
                  setSearch('');
                }}
                className={`w-full text-left px-3.5 py-2 text-[12px] cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center justify-between ${
                  !selectedKey ? 'text-[#e9e5f7] bg-[rgba(167,139,250,.10)] font-medium' : 'text-[#918da6]'
                }`}
              >
                <span>All models</span>
                <span className="text-[10px] font-mono text-[#7b7790]">{models.length} models</span>
              </button>

              {agyModels.length > 0 && (
                <div className="py-1">
                  <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#c9a8f7]">
                    Antigravity Models ({agyModels.length})
                  </div>
                  {agyModels.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        onSelect(m.key);
                        setOpen(false);
                        setSearch('');
                      }}
                      className={`w-full text-left px-3.5 py-2 cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center gap-2 ${
                        selectedKey === m.key ? 'bg-[rgba(167,139,250,.12)] text-[#e9e5f7]' : 'text-[#918da6]'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#c9a8f7] flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium font-mono text-[#e9e5f7]">
                          {m.model}
                        </div>
                        <div className="text-[10px] text-[#7b7790] truncate">
                          {m.sessions} session{m.sessions !== 1 ? 's' : ''} · {m.apiCalls} api · {m.roles.join(', ')}
                        </div>
                      </div>
                      <span className="text-[10.5px] text-[#c9a8f7] font-mono tabular-nums flex-shrink-0">
                        {fmtTok(m.totalTokens)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {hermesModels.length > 0 && (
                <div className="py-1">
                  <div className="px-3.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#2ee6a0]">
                    Hermes Models ({hermesModels.length})
                  </div>
                  {hermesModels.map((m) => (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        onSelect(m.key);
                        setOpen(false);
                        setSearch('');
                      }}
                      className={`w-full text-left px-3.5 py-2 cursor-pointer hover:bg-[rgba(167,139,250,.08)] flex items-center gap-2 ${
                        selectedKey === m.key ? 'bg-[rgba(167,139,250,.12)] text-[#e9e5f7]' : 'text-[#918da6]'
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#2ee6a0] flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[12px] font-medium font-mono text-[#e9e5f7]">
                          {m.model}
                        </div>
                        <div className="text-[10px] text-[#7b7790] truncate">
                          @{m.providers.join(', ') || 'hermes'} · {m.sessions} sess · {m.roles.join(', ')}
                        </div>
                      </div>
                      <span className="text-[10.5px] text-[#2ee6a0] font-mono tabular-nums flex-shrink-0">
                        {fmtTok(m.totalTokens)}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {agyModels.length === 0 && hermesModels.length === 0 && (
                <div className="px-4 py-6 text-center text-[12px] text-[#7b7790]">
                  No matching models found
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {selectedKey && (
        <button
          type="button"
          onClick={() => onSelect('')}
          className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-[rgba(167,139,250,.16)] bg-[#141223] text-[11.5px] text-[#918da6] hover:text-[#e9e5f7] hover:border-[rgba(167,139,250,.32)] cursor-pointer transition-colors"
          title="Clear model filter"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

interface ModelUsageDetailProps {
  model: AggregatedModel;
  data: Stats;
  onInspect: (kind: 'orch' | 'sub', id: string) => void;
  onFocusSession?: (id: string) => void;
  onOpenTokenFlow?: () => void;
}

export function ModelUsageDetail({
  model,
  data,
  onInspect,
  onFocusSession,
  onOpenTokenFlow,
}: ModelUsageDetailProps) {
  const outRatio =
    model.inputTokens + model.outputTokens > 0
      ? Math.round((100 * model.outputTokens) / (model.inputTokens + model.outputTokens))
      : 0;
  const cacheHit =
    model.totalTokens + model.cacheReadTokens > 0
      ? Math.round((100 * model.cacheReadTokens) / (model.totalTokens + model.cacheReadTokens))
      : 0;

  const matchingOrchs = useMemo(() => {
    return (data.orchestrators || []).filter((o) => {
      const plat = o.platform === 'antigravity' ? 'antigravity' : 'hermes';
      return o.model === model.model && plat === model.platform;
    });
  }, [data.orchestrators, model.model, model.platform]);

  const matchingSubs = useMemo(() => {
    return (data.sessions || []).filter((s) => {
      const plat = s.platform === 'antigravity' ? 'antigravity' : 'hermes';
      return s.model === model.model && plat === model.platform;
    });
  }, [data.sessions, model.model, model.platform]);

  return (
    <div className="space-y-3.5">
      {/* Model Banner */}
      <div className="flex items-start justify-between gap-3 flex-wrap p-3 rounded-xl border border-[rgba(167,139,250,.18)] bg-[rgba(124,98,205,.06)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[14px] font-semibold font-mono text-[#e9e5f7]">
              {model.model}
            </span>
            <span
              className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                model.platform === 'antigravity'
                  ? 'bg-[rgba(167,139,250,.18)] text-[#c9a8f7]'
                  : 'bg-[rgba(46,230,160,.14)] text-[#2ee6a0]'
              }`}
            >
              {model.platform}
            </span>
            {model.roles.map((r) => (
              <span
                key={r}
                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.10)] text-[#918da6]"
              >
                {r}
              </span>
            ))}
          </div>
          <div className="text-[11px] text-[#7b7790] font-mono mt-1">
            providers: {model.providers.join(', ') || model.platform} · {model.sessions} sessions ·{' '}
            {model.apiCalls} api calls
          </div>
        </div>

        {onOpenTokenFlow && (
          <button
            type="button"
            onClick={onOpenTokenFlow}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[rgba(167,139,250,.22)] bg-[rgba(167,139,250,.10)] text-[11px] text-[#c9a8f7] hover:text-[#e9e5f7] cursor-pointer"
          >
            <span>Open in Token Flow</span>
            <ArrowUpRight className="w-3 h-3" />
          </button>
        )}
      </div>

      {/* Model KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Total Tokens</div>
          <div className="text-[20px] font-light tabular-nums text-[#e9e5f7] mt-0.5">
            {fmtTok(model.totalTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {model.sessions} sessions
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Input ↓</div>
          <div className="text-[20px] font-light tabular-nums text-[#c9a8f7] mt-0.5">
            {fmtTok(model.inputTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {100 - outRatio}% of total
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Output ↑</div>
          <div className="text-[20px] font-light tabular-nums text-[#2ee6a0] mt-0.5">
            {fmtTok(model.outputTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {outRatio}% of total
          </div>
        </Card>

        <Card className="p-3">
          <div className="text-[10px] text-[#7b7790] uppercase tracking-[.08em]">Cache &amp; Calls</div>
          <div className="text-[20px] font-light tabular-nums text-[#e9e5f7] mt-0.5">
            {fmtTok(model.cacheReadTokens)}
          </div>
          <div className="text-[10px] text-[#7b7790] mt-0.5">
            {cacheHit}% cache · {model.apiCalls} api
          </div>
        </Card>
      </div>

      {/* I/O Bar */}
      {(model.inputTokens > 0 || model.outputTokens > 0) && (
        <div>
          <div className="flex justify-between text-[10.5px] text-[#7b7790] mb-1">
            <span>Input / Output ratio</span>
            <span className="tabular-nums text-[#c9a8f7]">{outRatio}% output</span>
          </div>
          <div className="h-2 rounded-full bg-[rgba(124,98,205,.08)] overflow-hidden flex">
            <div
              className="h-full bg-gradient-to-r from-[#7c62cd]/75 to-[#a78bfa]/75"
              style={{ width: `${100 - outRatio}%` }}
            />
            <div
              className="h-full bg-gradient-to-r from-[#2ee6a0]/65 to-[#34d399]/85"
              style={{ width: `${outRatio}%` }}
            />
          </div>
        </div>
      )}

      {/* Sessions Using This Model */}
      {(matchingOrchs.length > 0 || matchingSubs.length > 0) && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#918da6]">
            Recent Sessions Using {model.model} ({matchingOrchs.length + matchingSubs.length})
          </div>
          <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1">
            {matchingOrchs.slice(0, 12).map((o) => (
              <div
                key={`mo-${o.id}`}
                className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-[rgba(167,139,250,.12)] bg-[#0e0d1c]/70 text-[11.5px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(167,139,250,.14)] text-[#c9a8f7]">
                      orch
                    </span>
                    <span className="font-medium text-[#e9e5f7] truncate">
                      {o.title || o.model}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#7b7790] font-mono mt-0.5">
                    {shortId(o.id)} · {o.started_at ? ago(o.started_at) : ''} · {o.api_call_count || 0} api
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="font-mono text-[#c9a8f7] tabular-nums">
                    {fmtTok(o.tokens || 0)}
                  </span>
                  {onFocusSession && (
                    <button
                      type="button"
                      onClick={() => onFocusSession(o.id)}
                      className="text-[10.5px] text-[#c9a8f7] hover:underline cursor-pointer"
                    >
                      Flow
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onInspect('orch', o.id)}
                    className="text-[10.5px] text-[#918da6] hover:text-[#e9e5f7] cursor-pointer"
                  >
                    Inspect
                  </button>
                </div>
              </div>
            ))}

            {matchingSubs.slice(0, 12).map((s) => {
              const st = statusOf(s);
              const tok = (s.input_tokens || 0) + (s.output_tokens || 0);
              return (
                <div
                  key={`ms-${s.id}`}
                  className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-[rgba(167,139,250,.12)] bg-[#0e0d1c]/70 text-[11.5px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded bg-[rgba(46,230,160,.12)] text-[#2ee6a0]">
                        sub
                      </span>
                      <span className="font-medium text-[#e9e5f7] truncate">
                        {plainTitle(s)}
                      </span>
                      <Badge variant={st} className="text-[9px] px-1.5 py-0">
                        {st}
                      </Badge>
                    </div>
                    <div className="text-[10px] text-[#7b7790] font-mono mt-0.5">
                      {shortId(s.id)} · {fmtDuration(s.started_at, s.ended_at)} · {s.tool_call_count || 0} tools
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="font-mono text-[#2ee6a0] tabular-nums">{fmtTok(tok)}</span>
                    {onFocusSession && (
                      <button
                        type="button"
                        onClick={() => onFocusSession(s.id)}
                        className="text-[10.5px] text-[#c9a8f7] hover:underline cursor-pointer"
                      >
                        Flow
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspect('sub', s.id)}
                      className="text-[10.5px] text-[#918da6] hover:text-[#e9e5f7] cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
