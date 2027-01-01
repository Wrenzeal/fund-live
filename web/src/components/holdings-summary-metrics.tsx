'use client'

import type { FundEstimate } from '@/hooks/use-fund-data'
import type { HoldingEntry } from '@/hooks/use-user-portfolio'
import type { HoldingMetricScope } from '@/lib/holding-display'
import { summarizeHoldings } from '@/lib/portfolio-summary'
import { cn } from '@/lib/utils'

export function holdingMoney(value: number | null, signed = false) {
  if (value === null || !Number.isFinite(value)) return '--'
  const formatted = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
  return signed && value > 0 ? `+${formatted}` : formatted
}

export function holdingTone(value: number | null) {
  return value === null || value === 0 ? 'text-theme-primary' : value > 0 ? 'text-up' : 'text-down'
}

export function HoldingsSummaryMetrics({ holdings, estimatesByFundID, metricScope }: {
  holdings: HoldingEntry[]
  estimatesByFundID: Record<string, FundEstimate | null>
  metricScope: HoldingMetricScope
}) {
  const { ready, partial, totalValue, principal, profit, dailyProfit, returnPercent, official, missingDate,
    knownDates, dateLabel, stale, totalCost, fundCount, pricedCount, dailyCount } = summarizeHoldings(holdings, metricScope, estimatesByFundID)

  const dateWarning = missingDate || knownDates.length > 1 || !ready || stale
  const amountClass = 'mt-1 text-[clamp(1.125rem,5.5vw,1.5rem)] font-bold leading-tight tracking-tight tabular-nums [overflow-wrap:anywhere] xl:text-3xl'

  return (
    <section data-testid="holdings-summary" aria-label="持仓金额总览" className="estimate-panel relative overflow-hidden rounded-2xl border border-[var(--card-border)] bg-surface sm:rounded-3xl">
      <div className="relative grid gap-3 p-4 sm:gap-5 sm:px-6 sm:py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] md:items-center lg:gap-8 lg:py-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-theme-primary">
              <span aria-hidden="true" className="h-4 w-1 rounded-full bg-accent" />
              {partial && ready ? '已计价持仓市值' : '持仓市值'}{!official && '（预估）'}
            </h2>
            <span className={cn('text-xs tabular-nums sm:text-sm', dateWarning ? 'text-warning' : 'text-theme-secondary')}>{dateLabel}</span>
          </div>
          <p className="mt-1 text-[clamp(2rem,9.5vw,3.5rem)] font-bold leading-tight tracking-[-0.045em] tabular-nums text-theme-primary [overflow-wrap:anywhere] md:text-[clamp(2.25rem,4vw,3.5rem)]">
            {holdingMoney(totalValue)}
          </p>
          <div className="mt-2 flex max-w-sm items-center gap-3 text-xs tabular-nums text-theme-secondary sm:text-sm">
            <span>{fundCount} 只基金</span>
            {holdings.length > 0 && (
              <div role="meter" aria-label="持仓计价进度" aria-valuenow={pricedCount} aria-valuemin={0} aria-valuemax={holdings.length}
                aria-valuetext={`已计价 ${pricedCount} 笔，共 ${holdings.length} 笔`} className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--card-border)]">
                <div className="h-full rounded-full bg-accent" style={{ width: `${pricedCount / holdings.length * 100}%` }} />
              </div>
            )}
            <span className={cn('font-medium', partial && 'text-warning')}>已计价 {pricedCount}/{holdings.length} 笔</span>
          </div>
          {(partial || stale) && (
            <p className="mt-1 flex flex-wrap gap-x-3 text-xs leading-5 text-warning sm:text-sm">
              {partial && <span>{holdings.length - pricedCount} 笔待确认或待更新</span>}
              {stale && <span>部分净值待更新</span>}
            </p>
          )}
        </div>
        <dl className="grid min-w-0 grid-cols-2 gap-x-3 border-t border-[var(--card-border)] pt-3 text-sm text-theme-secondary md:gap-x-5 md:border-t-0 md:border-l md:pt-0 md:pl-6">
          <div className="row-span-3 grid min-w-0 grid-rows-subgrid">
            <dt>持有盈亏{partial && ready && <span className="inline-block text-xs text-warning">（已计价部分）</span>}</dt>
            <dd className={cn(amountClass, holdingTone(profit))}>{holdingMoney(profit, true)}</dd>
            <dd className="mt-1 text-xs tabular-nums [overflow-wrap:anywhere] sm:text-sm">持有收益率 {returnPercent}</dd>
          </div>
          <div className="row-span-3 grid min-w-0 grid-rows-subgrid">
            <dt>{official ? '当日变动' : '当日变动预估'}{dailyCount > 0 && dailyCount < pricedCount && <span className="text-xs text-warning">（部分）</span>}</dt>
            <dd className={cn(amountClass, holdingTone(dailyProfit))}>{holdingMoney(dailyProfit, true)}</dd>
            <dd className={cn('mt-1 text-xs sm:text-sm', dailyCount < pricedCount && 'text-warning')}>{dailyCount < pricedCount ? `可计算 ${dailyCount}/${pricedCount} 笔已计价持仓` : '按各自净值日计算'}</dd>
          </div>
        </dl>
      </div>
      {!official && <p className="px-4 pb-3 text-xs text-warning sm:px-6 sm:text-sm">预估仅供参考，实际以基金公告净值为准。</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-[var(--card-border)] bg-surface-subtle px-4 text-xs text-theme-secondary sm:px-6 sm:text-sm">
        <div className="flex flex-wrap gap-x-4 gap-y-1 py-2 tabular-nums">
          <span>剩余成本 {holdingMoney(totalCost)}</span>
          {partial && ready && <span>已计价成本 {holdingMoney(principal)}</span>}
        </div>
        <details className="open:w-full">
          <summary className="min-h-11 cursor-pointer py-3 font-medium text-theme-primary">金额怎么算？</summary>
          <p className="max-w-3xl pb-4 text-sm leading-6">持仓市值按确认份额与所选净值计算，未确认资金不计入。持有盈亏只减去同一已计价范围的剩余成本，不含已卖出盈亏和现金分红。当日变动按当前持仓和对应净值日计算，不是按实际成交时点结算的账户损益。</p>
        </details>
      </div>
    </section>
  )
}
