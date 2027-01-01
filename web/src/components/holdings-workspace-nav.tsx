import { ArrowLeft, BellRing, ClipboardList, FileSpreadsheet, Plus, Wallet } from 'lucide-react'
import { ActionButton } from '@/components/ui/action-button'
import type { HoldingMetricScope } from '@/lib/holding-display'
import { cn } from '@/lib/utils'

const destinations = [
  { id: 'summary', label: '持仓', icon: Wallet },
  { id: 'ledger', label: '交易记录', icon: ClipboardList },
  { id: 'risk', label: '复核与提醒', icon: BellRing },
  { id: 'tools', label: '导入与对账', icon: FileSpreadsheet },
] as const

export type HoldingWorkspaceTab = (typeof destinations)[number]['id'] | 'record'

export function resolveWorkspaceTab(value: string | null): HoldingWorkspaceTab {
  if (value === 'record') return value
  // The former list tab is now part of the summary, also the fallback for unknown links.
  return destinations.find(tab => tab.id === value)?.id ?? 'summary'
}

interface HoldingsWorkspaceNavProps {
  activeTab: HoldingWorkspaceTab
  onTabChange: (tab: HoldingWorkspaceTab) => void
  holdingCount: number
  metricScope: HoldingMetricScope
  onMetricScopeChange: (scope: HoldingMetricScope) => void
}

export function HoldingsWorkspaceNav({ activeTab, onTabChange, holdingCount, metricScope, onMetricScopeChange }: HoldingsWorkspaceNavProps) {
  const showScope = holdingCount > 0 && (activeTab === 'summary' || activeTab === 'risk')
  return (
    <div className="holdings-workspace-nav flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <nav aria-label="持仓工作区" className="flex w-full items-center justify-between border-b border-[var(--card-border)] sm:w-auto sm:gap-1">
        {destinations.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onTabChange(id)}
              className={cn(
                'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-t-lg border-b-2 px-1 text-[13px] transition-colors min-[360px]:text-sm sm:px-3',
                active ? 'border-accent font-semibold text-accent' : 'border-transparent text-theme-secondary hover:bg-surface-subtle hover:text-theme-primary',
              )}
            >
              <Icon aria-hidden="true" className="hidden size-4 sm:block" />
              {label}
            </button>
          )
        })}
      </nav>
      {activeTab === 'record' ? (
        <ActionButton size="sm" variant="ghost" onClick={() => onTabChange('summary')}>
          <ArrowLeft aria-hidden="true" className="size-4" />返回持仓
        </ActionButton>
      ) : holdingCount > 0 && (
        <div className={cn('flex items-center gap-2 sm:gap-4', showScope && 'w-full justify-between lg:w-auto')}>
          {showScope && (
            <div role="group" aria-label="净值口径" className="inline-flex rounded-xl border border-[var(--card-border)] bg-surface-subtle p-0.5">
              {([['official', '官方净值'], ['estimate', '盘中预估']] as const).map(([scope, label]) => (
                <button
                  key={scope}
                  type="button"
                  aria-pressed={metricScope === scope}
                  onClick={() => onMetricScopeChange(scope)}
                  className={cn('min-h-11 rounded-lg px-2.5 text-sm transition-colors sm:px-4',
                    metricScope === scope ? 'bg-surface font-semibold text-accent' : 'text-theme-secondary hover:text-theme-primary')}
                >{label}</button>
              ))}
            </div>
          )}
          <ActionButton className="holding-primary-action" size="sm" variant="primary" onClick={() => onTabChange('record')}>
            <Plus aria-hidden="true" className="size-4" />记一笔
          </ActionButton>
        </div>
      )}
    </div>
  )
}
