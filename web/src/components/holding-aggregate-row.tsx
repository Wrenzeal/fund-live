'use client'

import { useId, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { FundHistoryTrend } from '@/components/fund-history-trend'
import type { FundHistorySeries } from '@/hooks/use-fund-data'
import type { HoldingAggregateEntry, HoldingEstimateAggregateMetrics } from '@/hooks/use-user-portfolio'
import { resolveAggregateMetrics, type HoldingMetricScope } from '@/lib/holding-display'
import { holdingMoney, holdingTone } from '@/components/holdings-summary-metrics'
import { cn } from '@/lib/utils'

const rowGrid = 'items-center gap-x-3 px-4 sm:px-5 md:grid-cols-[minmax(0,1.8fr)_repeat(3,minmax(0,1fr))_5rem] lg:gap-x-6 lg:px-6'

const columns = [
  { key: 'marketValue', official: '持仓市值', estimate: '预估市值', signed: false },
  { key: 'holdingProfit', official: '持有盈亏', estimate: '持有盈亏', signed: true },
  { key: 'todayProfit', official: '当日变动', estimate: '当日变动预估', signed: true },
] as const

export function HoldingAggregateHeader({ metricScope }: { metricScope: HoldingMetricScope }) {
  return (
    <div aria-hidden="true" className={cn(rowGrid, 'hidden rounded-t-2xl bg-surface-subtle py-2.5 text-right text-sm text-theme-secondary md:grid')}>
      <span className="text-left">基金名称 / 代码</span>
      {columns.map(column => <span key={column.key}>{column[metricScope]}</span>)}
      <span className="text-center">操作</span>
    </div>
  )
}

export function HoldingAggregateRow({ aggregate, metricScope, estimateMetrics, history, isHistoryLoading = false, children }: {
  aggregate: HoldingAggregateEntry; metricScope: HoldingMetricScope; estimateMetrics?: HoldingEstimateAggregateMetrics
  history?: FundHistorySeries; isHistoryLoading?: boolean; children?: ReactNode
}) {
  const [isExpanded, setIsExpanded] = useState(false)
  const detailsId = useId()
  const metrics = resolveAggregateMetrics(aggregate, estimateMetrics, metricScope)
  const name = aggregate.fund?.name || aggregate.fund_id

  return (
    <article data-testid="holding-aggregate-row" data-fund-id={aggregate.fund_id}>
      <div className={cn(rowGrid, 'grid grid-cols-[minmax(0,1fr)_auto] gap-y-3 py-3', isExpanded && 'bg-accent-soft')}>
        <Link href={`/fund/${aggregate.fund_id}`} prefetch={false} aria-label={name}
          className="group flex min-h-11 min-w-0 flex-col justify-center gap-1 rounded-md text-theme-primary hover:text-accent">
          <h3 className="text-base font-semibold leading-snug [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-4">
            {name}<ArrowUpRight aria-hidden="true" className="ml-1 inline-block size-4 text-accent" />
          </h3>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-theme-secondary sm:text-sm">
            {aggregate.fund?.name && <span className="font-mono tracking-wide">{aggregate.fund_id}</span>}
            <span>{aggregate.holding_count} 笔</span>
            {metrics.partial && <span className="text-warning">仅显示已计价部分</span>}
            {metrics.marketValue === null && <span className="text-warning">市值待更新</span>}
          </p>
        </Link>
        <dl className="col-span-2 flex flex-wrap justify-between gap-2 md:contents">
          {columns.map(column => {
            const value = metrics[column.key]
            return (
              <div key={column.key} className="max-w-full text-right first:text-left md:min-w-0 md:first:text-right">
                <dt className="mb-1 text-xs text-theme-secondary md:sr-only">{column[metricScope]}</dt>
                <dd className={cn('text-base font-semibold tracking-tight tabular-nums [overflow-wrap:break-word] lg:text-lg',
                  column.signed ? holdingTone(value) : 'text-theme-primary')}>{holdingMoney(value, column.signed)}</dd>
              </div>
            )
          })}
        </dl>
        <button type="button" aria-expanded={isExpanded} aria-controls={detailsId} aria-label={`${isExpanded ? '收起' : '查看'} ${name} 明细`}
          onClick={() => setIsExpanded(value => !value)}
          className="col-start-2 row-start-1 inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-2 text-sm font-medium text-theme-secondary transition-colors hover:bg-surface-subtle hover:text-theme-primary aria-expanded:text-accent md:col-start-5">
          {isExpanded ? '收起' : '明细'}<ChevronDown aria-hidden="true" className={cn('size-4 motion-safe:transition-transform', isExpanded && 'rotate-180')} />
        </button>
      </div>
      <div id={detailsId} hidden={!isExpanded} className="space-y-3 border-t border-[var(--card-border)] px-3 pb-4 sm:px-5 lg:px-6">
        {isExpanded && <>
          <div className="flex flex-wrap items-center justify-between gap-x-3 pt-2 text-sm text-theme-secondary">
            <span className="tabular-nums">剩余成本 {holdingMoney(Number(aggregate.total_principal))}{metrics.partial ? ` · 已计价成本 ${holdingMoney(metrics.principal)}` : ''}</span>
            <Link href={`/observations/${aggregate.fund_id}`} className="inline-flex min-h-11 items-center text-accent underline underline-offset-4">公告与资料</Link>
          </div>
          <details className="text-sm text-theme-secondary">
            <summary className="min-h-11 cursor-pointer rounded-xl bg-surface-subtle px-3 py-3 font-medium text-theme-primary">近 {history?.days || 15} 日官方净值</summary>
            <FundHistoryTrend points={history?.points || []} dateCheck={history?.date_check} days={history?.days || 15} compact isLoading={isHistoryLoading} />
          </details>
          <h4 className="pt-1 text-sm font-semibold text-theme-primary">分笔记录与操作</h4>
          {children}
        </>}
      </div>
    </article>
  )
}
