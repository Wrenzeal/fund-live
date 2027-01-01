import type { FundEstimate } from '@/hooks/use-fund-data'
import type { HoldingEntry } from '@/hooks/use-user-portfolio'
import { resolveHoldingMetrics, type HoldingMetricScope } from '@/lib/holding-display'
import { formatDateForInput } from '@/lib/holding-row-format'

// Keep home and holdings on the same priced lots, cost basis and NAV dates.
export function summarizeHoldings(
  holdings: HoldingEntry[],
  metricScope: HoldingMetricScope = 'official',
  estimatesByFundID: Record<string, FundEstimate | null> = {},
) {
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

  return { ready, partial, totalValue, principal, profit, dailyProfit, returnPercent, official, missingDate,
    knownDates, dateLabel, stale, totalCost, fundCount, pricedCount: priced.length, dailyCount: dailyEntries.length }
}

export function summarizeFunds(holdings: HoldingEntry[]) {
  const groups = new Map<string, HoldingEntry[]>()
  for (const holding of holdings) {
    const lots = groups.get(holding.fund_id)
    if (lots) lots.push(holding)
    else groups.set(holding.fund_id, [holding])
  }
  return Array.from(groups, ([id, lots]) => ({
    id, name: lots.find(lot => lot.fund?.name)?.fund?.name || id,
    ...summarizeHoldings(lots),
  }))
}
