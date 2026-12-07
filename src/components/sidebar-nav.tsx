'use client';

import type { ComponentType, ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Cpu,
  Gauge,
  GitBranch,
  History,
  LayoutGrid,
  Rocket,
  Search,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { fmtT } from '@/lib/fleet';
import { cn } from '@/lib/utils';

export type NavView =
  | 'flow'
  | 'history'
  | 'tokens'
  | 'timeline'
  | 'models'
  | 'limits'
  | 'analytics'
  | 'orchestrator';

export interface SidebarNavProps {
  activeView: NavView;
  onSelectView: (view: NavView) => void;
  anyFleetWorking: boolean;
  runningCount: number;
  orchCount: number;
  failedCount: number;
  liveFor: number;
  hasInspectorTarget: boolean;
  onOpenInspector: () => void;
  onOpenSearch: () => void;
  onOpenCopilot: () => void;
}

type NavIcon = ComponentType<{
  size?: number | string;
  strokeWidth?: number | string;
  className?: string;
}>;

interface NavItemDef {
  view: NavView;
  label: string;
  icon: NavIcon;
  badge?: number;
  badgeTone?: 'violet' | 'mint';
}

const MONITOR_ITEMS: NavItemDef[] = [
  { view: 'flow', label: 'Overview', icon: LayoutGrid },
  { view: 'history', label: 'History', icon: History },
  { view: 'tokens', label: 'Token Flow', icon: Activity },
  { view: 'timeline', label: 'Delegations', icon: GitBranch },
];

const RESOURCE_ITEMS: NavItemDef[] = [
  { view: 'models', label: 'Models', icon: Cpu },
  { view: 'limits', label: 'Quotas & Limits', icon: Gauge },
  { view: 'analytics', label: 'Analytics', icon: BarChart3 },
];

const SYSTEM_ITEMS: NavItemDef[] = [
  { view: 'orchestrator', label: 'Orchestrator', icon: Rocket },
];

function PulseDot({ live }: { live: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block h-1.5 w-1.5 shrink-0 rounded-full',
        live ? 'animate-breathe bg-[#2ee6a0]' : 'bg-[rgba(167,139,250,.45)]',
      )}
    />
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-2 pb-1 pt-3 first:pt-1 lg:px-3">
      <span className="hidden text-[9px] font-semibold uppercase tracking-[0.22em] text-[rgba(167,162,200,.42)] lg:block">
        {children}
      </span>
      <span className="h-px w-full bg-[rgba(167,139,250,.12)] lg:hidden" aria-hidden />
    </div>
  );
}

function NavButton({
  icon: Icon,
  label,
  active,
  badge,
  badgeTone = 'violet',
  hint,
  onClick,
}: {
  icon: NavIcon;
  label: string;
  active?: boolean;
  badge?: number;
  badgeTone?: 'violet' | 'mint';
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'relative flex w-full items-center justify-center gap-2.5 rounded-lg border px-2 py-2 text-xs transition-colors lg:justify-start lg:px-3',
        active
          ? 'border-[rgba(167,139,250,.30)] bg-[rgba(167,139,250,.12)] text-[#c9a8f7]'
          : 'border-transparent text-[rgba(207,205,218,.64)] hover:border-[rgba(167,139,250,.14)] hover:bg-[rgba(167,139,250,.06)] hover:text-[#d6d2e8]',
      )}
    >
      <Icon
        size={15}
        strokeWidth={active ? 2.1 : 1.8}
        className={cn('shrink-0', active ? 'text-[#c9a8f7]' : 'text-[rgba(167,162,200,.55)]')}
      />
      <span className="hidden min-w-0 flex-1 truncate text-left lg:block">{label}</span>
      {hint ? (
        <kbd className="hidden rounded border border-[rgba(150,128,222,.14)] bg-[rgba(167,139,250,.08)] px-1 py-px font-sans text-[9px] text-[rgba(167,162,200,.64)] lg:block">
          {hint}
        </kbd>
      ) : null}
      {badge !== undefined && badge > 0 ? (
        <span
          className={cn(
            'absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full border px-1 text-[9px] font-semibold lg:static lg:h-auto lg:min-w-0 lg:px-1.5 lg:py-0.5',
            badgeTone === 'mint'
              ? 'border-[rgba(46,230,160,.35)] bg-[rgba(46,230,160,.14)] text-[#2ee6a0]'
              : 'border-[rgba(167,139,250,.30)] bg-[rgba(167,139,250,.16)] text-[#c9a8f7]',
          )}
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
}

function FleetStatusCard({
  anyFleetWorking,
  failedCount,
  liveFor,
  hasInspectorTarget,
  onOpenInspector,
}: Pick<
  SidebarNavProps,
  'anyFleetWorking' | 'failedCount' | 'liveFor' | 'hasInspectorTarget' | 'onOpenInspector'
>) {
  return (
    <Card className="border-[rgba(167,139,250,.12)] bg-[#121124]/70 px-2 py-2 lg:px-3 lg:py-2.5">
      <div className="flex items-center justify-center gap-1.5 lg:justify-between">
        <span className="flex items-center gap-1.5 text-[9px] font-semibold uppercase tracking-[0.18em] text-[rgba(167,162,200,.55)]">
          <PulseDot live={anyFleetWorking} />
          <span className="hidden lg:inline">Fleet status</span>
        </span>
        {failedCount > 0 ? (
          <span
            className="flex items-center gap-1 rounded-full border border-[rgba(240,69,122,.35)] bg-[rgba(240,69,122,.12)] px-1.5 py-0.5 text-[9px] font-semibold text-[#f0457a]"
            title={`${failedCount} failed`}
          >
            <AlertTriangle size={10} strokeWidth={2.2} />
            {failedCount}
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 hidden text-[11px] leading-snug lg:block">
        {anyFleetWorking ? (
          <span className="text-[#2ee6a0]">working</span>
        ) : (
          <span className="text-[rgba(207,205,218,.64)]">standing by</span>
        )}
        <span className="text-[rgba(167,162,200,.42)]"> · up </span>
        <span className="font-mono text-[rgba(201,168,247,.85)]">{fmtT(liveFor)}</span>
      </p>
      <Button
        size="sm"
        className="mt-2 hidden w-full lg:flex"
        disabled={!hasInspectorTarget}
        onClick={onOpenInspector}
      >
        Open inspector
      </Button>
    </Card>
  );
}

export function SidebarNav(props: SidebarNavProps) {
  const {
    activeView,
    onSelectView,
    anyFleetWorking,
    runningCount,
    orchCount,
    failedCount,
    liveFor,
    hasInspectorTarget,
    onOpenInspector,
    onOpenSearch,
    onOpenCopilot,
  } = props;

  const monitorItems: NavItemDef[] = MONITOR_ITEMS.map((item) => {
    if (item.view === 'flow') return { ...item, badge: runningCount, badgeTone: 'mint' as const };
    if (item.view === 'history') return { ...item, badge: orchCount };
    return item;
  });

  return (
    <aside className="flex h-full w-14 shrink-0 flex-col border-r border-[rgba(167,139,250,.12)] bg-[#0b0c1a]/90 backdrop-blur-xl lg:w-60">
      {/* Brand header */}
      <div
        className="flex items-center justify-center gap-2.5 px-2 py-3 lg:justify-start lg:px-3"
        title="Subagent Fleet"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[rgba(167,139,250,.30)] bg-[rgba(167,139,250,.12)] text-[11px] font-bold tracking-widest text-[#c9a8f7] shadow-[0_0_14px_rgba(167,139,250,.18)]">
          SF
        </span>
        <span className="hidden min-w-0 lg:block">
          <span className="block truncate text-[11px] font-semibold tracking-[0.20em] text-[#d6d2e8]">
            SUBAGENT FLEET
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[rgba(167,162,200,.55)]">
            <PulseDot live={anyFleetWorking} />
            {anyFleetWorking ? 'live — working' : 'live — standing by'}
          </span>
        </span>
      </div>

      <nav
        aria-label="Fleet navigation"
        className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2 lg:px-3"
      >
        <GroupLabel>Monitor</GroupLabel>
        {monitorItems.map((item) => (
          <NavButton
            key={item.view}
            icon={item.icon}
            label={item.label}
            active={activeView === item.view}
            badge={item.badge}
            badgeTone={item.badgeTone}
            onClick={() => onSelectView(item.view)}
          />
        ))}

        <GroupLabel>Resources</GroupLabel>
        {RESOURCE_ITEMS.map((item) => (
          <NavButton
            key={item.view}
            icon={item.icon}
            label={item.label}
            active={activeView === item.view}
            onClick={() => onSelectView(item.view)}
          />
        ))}

        <GroupLabel>System</GroupLabel>
        {SYSTEM_ITEMS.map((item) => (
          <NavButton
            key={item.view}
            icon={item.icon}
            label={item.label}
            active={activeView === item.view}
            onClick={() => onSelectView(item.view)}
          />
        ))}

        <GroupLabel>Quick tools</GroupLabel>
        <NavButton icon={Search} label="Search" hint="⌘K" onClick={onOpenSearch} />
        <NavButton icon={Sparkles} label="Fleet Copilot" onClick={onOpenCopilot} />
      </nav>

      <div className="px-2 pb-2 lg:px-3 lg:pb-3">
        <FleetStatusCard
          anyFleetWorking={anyFleetWorking}
          failedCount={failedCount}
          liveFor={liveFor}
          hasInspectorTarget={hasInspectorTarget}
          onOpenInspector={onOpenInspector}
        />
      </div>
    </aside>
  );
}
