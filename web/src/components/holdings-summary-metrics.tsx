'use client'

import type { FundEstimate } from '@/hooks/use-fund-data'
import type { HoldingEntry } from '@/hooks/use-user-portfolio'
import { resolveHoldingMetrics, type HoldingMetricScope } from '@/lib/holding-display'
import { formatDateForInput } from '@/lib/holding-row-format'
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
  const entries = holdings.map(holding => ({ holding, metrics: resolveHoldingMetrics(holding, estimatesByFundID[holding.fund_id], metricScope) }))
  const priced = entries.filter(({ metrics }) => metrics.marketValue !== null && metrics.principal !== null)
  const ready = priced.length > 0
  const partial = priced.length < holdings.length
  const totalValue = ready ? priced.reduce((sum, entry) => sum + entry.metrics.marketValue!, 0) : null
  const principal = ready ? priced.reduce((sum, entry) => sum + entry.metrics.principal!, 0) : null
  const profit = totalValue !== null && principal !== null ? totalValue - principal : null
  const dailyEntries = priced.filter(entry => entry.metrics.todayProfit !== null)
  const dailyProfit = dailyEntries.length > 0 ? dailyEntries.reduce((sum, entry) => sum + entry.metrics.todayProfit!, 0) : null
  const returnPercent = profit !== null && principal !== null && principal > 0 ? `${profit > 0 ? '+' : ''}${(profit / principal * 100).toFixed(2)}%` : '--'
  const official = metricScope === 'official'
  const dates = [...new Set(priced.map(({ holding }) => formatDateForInput(
    official ? holding.actual_date : estimatesByFundID[holding.fund_id]?.calculated_at,
  )))].sort()
  const missingDate = dates.includes('')
  const knownDates = dates.filter(Boolean)
  const dateLabel = !ready ? (official ? '等待净值更新' : '等待预估更新')
    : knownDates.length === 0 ? '日期待更新'
    : `${official ? '净值日' : '预估日'} ${knownDates[0]}${knownDates.length > 1 ? ` 至 ${knownDates.at(-1)}，日期不一致` : ''}${missingDate ? '，部分日期待更新' : ''}`
  const stale = official && priced.some(({ holding }) => holding.real_metrics_stale)
  const totalCost = entries.every(({ metrics }) => metrics.principal !== null)
    ? entries.reduce((sum, { metrics }) => sum + metrics.principal!, 0) : null
  const fundCount = new Set(holdings.map(item => item.fund_id)).size

  return (
    <section data-testid="holdings-summary" aria-label="持仓金额总览" className="rounded-2xl border border-[var(--card-border)] bg-surface">
      <div className="grid gap-4 px-4 py-4 sm:px-6 sm:py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] md:items-center md:gap-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-theme-primary">
              <span aria-hidden="true" className="h-4 w-1 rounded-full bg-accent" />
              {partial && ready ? '已计价持仓市值' : '持仓市值'}{!official && '（预估）'}
            </h2>
            <span className={cn('text-xs tabular-nums sm:text-sm', missingDate || knownDates.length > 1 || !ready ? 'text-warning' : 'text-theme-secondary')}>{dateLabel}</span>
          </div>
          <p className="mt-2 text-[clamp(2rem,9vw,3.5rem)] font-semibold leading-none tracking-[-0.045em] tabular-nums text-theme-primary [overflow-wrap:anywhere] md:text-[clamp(2.25rem,4vw,3.5rem)]">
            {holdingMoney(totalValue)}
          </p>
          <p className="mt-2 text-xs leading-5 text-theme-secondary sm:text-sm">
            {fundCount} 只基金 · {ready ? `已计价 ${priced.length}/${holdings.length} 笔` : '尚无可计价持仓'}
            {partial && <span className="text-warning"> · {holdings.length - priced.length} 笔待确认或待更新</span>}
            {stale && <span className="text-warning"> · 部分净值待更新</span>}
          </p>
        </div>
        <dl className="grid min-w-0 grid-cols-2 gap-3 border-t border-[var(--card-border)] pt-3 text-sm text-theme-secondary md:gap-5 md:border-t-0 md:border-l md:pt-0 md:pl-6">
          <div className="min-w-0">
            <dt>持有盈亏{partial && ready && <span className="text-xs text-warning">（已计价部分）</span>}</dt>
            <dd className={cn('mt-1 text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-2xl xl:text-3xl', holdingTone(profit))}>{holdingMoney(profit, true)}</dd>
            <dd className="mt-1 text-xs tabular-nums [overflow-wrap:anywhere] sm:text-sm">持有收益率 {returnPercent}</dd>
          </div>
          <div className="min-w-0">
            <dt>{official ? '当日变动' : '当日变动预估'}{dailyEntries.length > 0 && dailyEntries.length < priced.length && <span className="text-xs text-warning">（部分）</span>}</dt>
            <dd className={cn('mt-1 text-xl font-semibold tracking-tight tabular-nums [overflow-wrap:anywhere] sm:text-2xl xl:text-3xl', holdingTone(dailyProfit))}>{holdingMoney(dailyProfit, true)}</dd>
            <dd className="mt-1 text-xs sm:text-sm">{dailyEntries.length < priced.length ? `可计算 ${dailyEntries.length}/${priced.length} 笔已计价持仓` : '按各自净值日计算'}</dd>
          </div>
        </dl>
      </div>
      {!official && <p className="px-4 pb-3 text-xs text-warning sm:px-6 sm:text-sm">预估仅供参考，实际以基金公告净值为准。</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 rounded-b-2xl border-t border-[var(--card-border)] bg-surface-subtle px-4 text-xs text-theme-secondary sm:px-6 sm:text-sm">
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
