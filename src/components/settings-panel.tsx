'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Brain,
  Check,
  ChevronDown,
  Copy,
  Database,
  FolderOpen,
  HardDrive,
  Plug,
  Rocket,
  Save,
  Terminal,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/* ------------------------------------------------------------------ */
/* /api/settings contract (GET) — nullable until the route responds    */
/* ------------------------------------------------------------------ */

interface ProbeEntry {
  path?: string;
  exists?: boolean;
}

interface StateDbEntry extends ProbeEntry {
  sizeBytes?: number | null;
  sessionCount?: number | null;
}

interface DelegationsEntry extends ProbeEntry {
  batchCount?: number | null;
}

interface BrainEntry extends ProbeEntry {
  convoCount?: number | null;
}

interface SettingsPaths {
  stateDb?: StateDbEntry;
  delegationsDir?: DelegationsEntry;
  agyBrainDir?: BrainEntry;
  launchAgent?: ProbeEntry;
}

interface HermesConfigData {
  exists?: boolean;
  model?: { default?: string | null; provider?: string | null };
  terminal?: { timeout?: number | null };
}

interface OrchestratorPluginData {
  exists?: boolean;
  rulesExists?: boolean;
  model?: string | null;
  provider?: string | null;
  maxTurns?: number | null;
  runBudget?: number | null;
  rulesPreview?: string | null;
}

interface SettingsApiData {
  ts?: number;
  paths?: SettingsPaths;
  hermesConfig?: HermesConfigData;
  orchestratorPlugin?: OrchestratorPluginData;
}

interface SaveSettingsResponse {
  ok?: boolean;
  error?: string;
  orchestratorPlugin?: OrchestratorPluginData;
}

const QUICK_MODELS = ['qwen4-35b-a3b', 'qwen3.8-atlas'] as const;

/* ------------------------------------------------------------------ */
/* Small display helpers                                              */
/* ------------------------------------------------------------------ */

function fmtBytes(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function fmtCount(n: number | null | undefined): string {
  if (n == null) return '—';
  return n.toLocaleString();
}

function Dim({ children }: { children: ReactNode }) {
  return <span className="text-[rgba(207,205,218,.36)]">{children}</span>;
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10.5px] uppercase tracking-wider text-[rgba(207,205,218,.45)]">
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="px-3 py-2 rounded-lg border border-[rgba(167,139,250,.16)] bg-[#0e0d1c] text-[#e9e5f7] text-[12px] outline-none focus:border-[rgba(167,139,250,.38)] placeholder:text-[#5c5775]"
      />
    </label>
  );
}

function DiagRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-2.5 border-b border-[rgba(167,139,250,.08)] last:border-b-0">
      <Icon className="w-3.5 h-3.5 text-[#c9a8f7] flex-shrink-0" />
      <span className="w-40 text-[11.5px] text-[#918da6] shrink-0">{label}</span>
      <div className="flex items-center gap-2 flex-1 min-w-0 text-[12px] text-[#d6d2e8]">
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SettingsPanel                                                      */
/* ------------------------------------------------------------------ */

export function SettingsPanel() {
  const [settings, setSettings] = useState<SettingsApiData | null>(null);
  const [syncState, setSyncState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [syncError, setSyncError] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [plugin, setPlugin] = useState({ model: '', provider: '', maxTurns: '', runBudget: '' });
  const hydrated = useRef(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setSyncState('loading');
      try {
        const res = await fetch('/api/settings', { cache: 'no-store' });
        const json: unknown = await res.json();
        if (typeof json !== 'object' || json === null) {
          throw new Error('Malformed response from /api/settings');
        }
        const data = json as SettingsApiData & { error?: string };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (cancelled) return;
        setSettings(data);
        setSyncState('ready');
        if (!hydrated.current && data.orchestratorPlugin) {
          hydrated.current = true;
          const o = data.orchestratorPlugin;
          setPlugin({
            model: o.model ?? '',
            provider: o.provider ?? '',
            maxTurns: o.maxTurns == null ? '' : String(o.maxTurns),
            runBudget: o.runBudget == null ? '' : String(o.runBudget),
          });
        }
      } catch (e) {
        if (!cancelled) {
          setSyncState('error');
          setSyncError(e instanceof Error ? e.message : 'Failed to load settings');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (saveState !== 'saved') return;
    const t = window.setTimeout(() => setSaveState('idle'), 2500);
    return () => window.clearTimeout(t);
  }, [saveState]);

  const pluginState = settings?.orchestratorPlugin;
  const paths = settings?.paths;
  const hermesConfig = settings?.hermesConfig;

  async function handleSavePlugin() {
    const maxTurns = plugin.maxTurns.trim() === '' ? null : Number(plugin.maxTurns);
    const runBudget = plugin.runBudget.trim() === '' ? null : Number(plugin.runBudget);
    if (
      (maxTurns != null && Number.isNaN(maxTurns)) ||
      (runBudget != null && Number.isNaN(runBudget))
    ) {
      setSaveState('error');
      return;
    }
    setSaveState('saving');
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: plugin.model.trim(),
          provider: plugin.provider.trim(),
          maxTurns,
          runBudget,
        }),
      });
      const data = (await res.json()) as SaveSettingsResponse & { error?: string };
      if (!res.ok || data.ok !== true) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (data.orchestratorPlugin) {
        setSettings((prev) =>
          prev
            ? { ...prev, orchestratorPlugin: data.orchestratorPlugin }
            : prev
        );
      }
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }

  function diagLabel(
    entry: ProbeEntry | undefined,
    value: ReactNode
  ): ReactNode {
    if (syncState === 'loading') return <Dim>Scanning…</Dim>;
    if (syncState === 'error') return <span className="text-[#f0457a]">Unreachable — {syncError}</span>;
    if (!entry) return <Dim>Not reported</Dim>;
    if (!entry.exists) return <Dim>Missing — {entry.path ?? 'path unknown'}</Dim>;
    return value;
  }

  const hermesConfigValue: ReactNode = (() => {
    if (syncState === 'loading') return <Dim>Scanning…</Dim>;
    if (syncState === 'error') return <span className="text-[#f0457a]">Unreachable — {syncError}</span>;
    if (!hermesConfig?.exists) return <Dim>config.yaml not found</Dim>;
    const model = hermesConfig.model?.default;
    const provider = hermesConfig.model?.provider;
    const timeout = hermesConfig.terminal?.timeout;
    return (
      <span className="font-mono text-[12px] truncate">
        {model || '—'}
        <span className="text-[rgba(207,205,218,.40)]"> · </span>
        {provider || '—'}
        <span className="text-[rgba(207,205,218,.40)]"> · </span>
        timeout {timeout == null ? '—' : `${timeout}s`}
      </span>
    );
  })();

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-xl font-semibold text-[#f2f0fb] tracking-tight">Orchestrator</h2>
        <p className="text-[12px] text-[rgba(207,205,218,.50)]">
          Hermes orchestrator delegation config and system diagnostics.
        </p>
      </header>

      {/* (1) Global Hermes Orchestrator Plugin */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 flex-wrap">
            <Plug className="w-4 h-4 text-[#c9a8f7]" />
            <CardTitle className="text-[15px]">Global Hermes Orchestrator Plugin</CardTitle>
            {pluginState ? (
              pluginState.exists ? (
                <Badge variant="running">Active</Badge>
              ) : (
                <Badge variant="failed">Missing</Badge>
              )
            ) : syncState === 'error' ? (
              <Badge variant="failed">Unreachable</Badge>
            ) : (
              <Badge variant="queued">…</Badge>
            )}
            {pluginState?.rulesExists && <Badge>AGENTS.md</Badge>}
          </div>
          <CardDescription>
            Delegation defaults for subagent runs, read from and written to the orchestrator plugin.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {syncState === 'error' && (
            <p className="text-[12px] text-[#f0457a]">
              Could not reach /api/settings — {syncError}. Fields show last known values.
            </p>
          )}
          <div>
            <div className="text-[10.5px] uppercase tracking-wider text-[rgba(207,205,218,.45)] mb-2">
              Healthy quick-select
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {QUICK_MODELS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPlugin((p) => ({ ...p, model: m }))}
                  className={cn(
                    'px-3 py-1 rounded-lg border text-[11px] font-mono transition-colors cursor-pointer',
                    plugin.model === m
                      ? 'border-[rgba(46,230,160,.45)] bg-[rgba(46,230,160,.10)] text-[#43eca8]'
                      : 'border-[rgba(167,139,250,.16)] text-[#a6a0c8] hover:border-[rgba(167,139,250,.34)]'
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field
              label="Model"
              value={plugin.model}
              onChange={(v) => setPlugin((p) => ({ ...p, model: v }))}
              placeholder="e.g. qwen4-35b-a3b"
            />
            <Field
              label="Provider"
              value={plugin.provider}
              onChange={(v) => setPlugin((p) => ({ ...p, provider: v }))}
              placeholder="e.g. hermes-isofiniti"
            />
            <Field
              label="Max turns"
              value={plugin.maxTurns}
              onChange={(v) => setPlugin((p) => ({ ...p, maxTurns: v }))}
              placeholder="e.g. 24"
            />
            <Field
              label="Run budget"
              value={plugin.runBudget}
              onChange={(v) => setPlugin((p) => ({ ...p, runBudget: v }))}
              placeholder="e.g. 180"
            />
          </div>
          <DelegationCommandPreview plugin={plugin} />
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              size="md"
              disabled={saveState === 'saving'}
              onClick={() => void handleSavePlugin()}
              className="gap-2"
            >
              <Save className="w-3.5 h-3.5" />
              {saveState === 'saving' ? 'Saving…' : 'Save'}
            </Button>
            {saveState === 'saved' && (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-[#43eca8]">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
            {saveState === 'error' && (
              <span className="text-[12px] text-[#f0457a]">
                Save failed — check the orchestrator endpoint.
              </span>
            )}
          </div>
          <div className="rounded-lg border border-[rgba(167,139,250,.08)] bg-[#0e0d1c]/60">
            <button
              type="button"
              onClick={() => setRulesOpen((v) => !v)}
              className="flex items-center gap-2 w-full px-4 py-2.5 text-left text-[11px] uppercase tracking-wider text-[#918da6] cursor-pointer hover:text-[#d6d2e8] transition-colors"
            >
              <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', rulesOpen && 'rotate-180')} />
              AGENTS.md preview
              {pluginState?.rulesExists ? (
                <Badge variant="queued" className="ml-auto">present</Badge>
              ) : syncState === 'ready' ? (
                <Badge className="ml-auto">absent</Badge>
              ) : null}
            </button>
            {rulesOpen && (
              <div className="px-4 pb-3">
                {pluginState?.rulesPreview ? (
                  <pre className="max-h-56 overflow-auto rounded-md border border-[rgba(167,139,250,.10)] bg-[#0b0a15] p-3 text-[11px] leading-relaxed font-mono text-[#c9c5e0] whitespace-pre-wrap">
                    {pluginState.rulesPreview}
                  </pre>
                ) : (
                  <p className="text-[12px] text-[rgba(207,205,218,.36)]">
                    No AGENTS.md preview available from /api/settings.
                  </p>
                )}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* (2) System & Data Sources Diagnostics */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#c9a8f7]" />
            <CardTitle className="text-[15px]">System &amp; Data Sources Diagnostics</CardTitle>
            <span className="ml-auto text-[10.5px] text-[rgba(207,205,218,.36)] font-mono">
              {settings?.ts
                ? `synced ${new Date(settings.ts).toLocaleTimeString([], { hour12: false })}`
                : syncState === 'loading'
                  ? 'syncing…'
                  : 'not synced'}
            </span>
          </div>
          <CardDescription>
            Read-only probe of local state files and Hermes config — values come from /api/settings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DiagRow icon={Database} label="Hermes state.db">
            {diagLabel(
              paths?.stateDb,
              <span className="font-mono">
                {fmtBytes(paths?.stateDb?.sizeBytes)}
                <span className="text-[rgba(207,205,218,.40)]"> · </span>
                {fmtCount(paths?.stateDb?.sessionCount)} sessions
              </span>
            )}
          </DiagRow>
          <DiagRow icon={FolderOpen} label="Delegations">
            {diagLabel(
              paths?.delegationsDir,
              <span className="font-mono">
                {fmtCount(paths?.delegationsDir?.batchCount)} batches
              </span>
            )}
          </DiagRow>
          <DiagRow icon={Brain} label="Antigravity brain">
            {diagLabel(
              paths?.agyBrainDir,
              <span className="font-mono">
                {fmtCount(paths?.agyBrainDir?.convoCount)} conversations
              </span>
            )}
          </DiagRow>
          <DiagRow icon={Rocket} label="LaunchAgent">
            {diagLabel(
              paths?.launchAgent,
              <Badge variant="done">Loaded</Badge>
            )}
          </DiagRow>
          <DiagRow icon={Terminal} label="Hermes config">
            {hermesConfigValue}
          </DiagRow>
        </CardContent>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* DelegationCommandPreview — live hermes-chat command rebuilt from     */
/* the orchestrator plugin fields above                                 */
/* ------------------------------------------------------------------ */

function DelegationCommandPreview({
  plugin,
}: {
  plugin: { model: string; provider: string; maxTurns: string; runBudget: string };
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // Mirror the /api/settings validation (SAFE_TOKEN, integers 1-30 / 30-600)
  // so the previewed command is always well-formed and safely copyable;
  // out-of-range or unsafe values fall back to the plugin defaults.
  const SAFE_TOKEN = /^[a-zA-Z0-9._:/-]+$/;
  const modelRaw = plugin.model.trim();
  const providerRaw = plugin.provider.trim();
  const model = SAFE_TOKEN.test(modelRaw) ? modelRaw : 'qwen4-35b-a3b';
  const provider = SAFE_TOKEN.test(providerRaw) ? providerRaw : 'hermes-isofiniti';
  const turns = Number(plugin.maxTurns.trim());
  const maxTurns =
    Number.isInteger(turns) && turns >= 1 && turns <= 30 ? String(turns) : '8';
  const budget = Number(plugin.runBudget.trim());
  const runBudget =
    Number.isInteger(budget) && budget >= 30 && budget <= 600 ? String(budget) : '180';
  const parts = [
    'hermes chat --oneshot -Q',
    `--max-turns ${maxTurns}`,
    `--run-budget ${runBudget}`,
    `--provider ${provider}`,
    `-m ${model}`,
    '--in "<ACTIVE_WORKSPACE_PATH>"',
    '-q "<exact files, task scope, and constraints>"',
  ];
  const display = parts.join(' \\\n  ');
  const flat = parts.join(' ');

  async function copy() {
    try {
      await navigator.clipboard.writeText(flat);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable (e.g. non-secure context) */
      setCopyFailed(true);
      window.setTimeout(() => setCopyFailed(false), 1800);
    }
  }

  return (
    <div className="rounded-lg border border-[rgba(167,139,250,.08)] bg-[#0e0d1c]/60 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[10.5px] uppercase tracking-wider text-[rgba(207,205,218,.45)]">
          Delegation command preview
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void copy()}
          className="h-6 gap-1.5 px-2 text-[10.5px]"
        >
          {copied ? (
            <Check className="w-3 h-3 text-[#43eca8]" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          <span className={copyFailed ? 'text-[#f0457a]' : undefined}>
            {copied ? 'Copied' : copyFailed ? 'Copy failed' : 'Copy'}
          </span>
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-md border border-[rgba(167,139,250,.10)] bg-[#0b0a15] p-3 text-[11px] leading-relaxed font-mono text-[#c9c5e0] whitespace-pre">
        {display}
      </pre>
      <p className="mt-2 text-[10.5px] text-[rgba(207,205,218,.36)]">
        The exact command the orchestrator runs for each delegated subagent —
        rebuilt live from the fields above.
      </p>
    </div>
  );
}
