import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import type { FundEstimate, FundHoldingsDisplayItem } from '@/hooks/use-fund-data'
import { disclosedRatio, estimateRatio, holdingNumber } from '@/lib/fund-coverage'
import { formatReportPeriod } from '@/lib/fund-observation'
import { cn } from '@/lib/utils'

interface ValuationBasisProps {
  fundId: string
  estimate?: FundEstimate
  items: FundHoldingsDisplayItem[]
  targetLayer: boolean
  auction: boolean
  holdingsStatus: string
  estimateStatus: string
}

export function ValuationBasis({ fundId, estimate, items, targetLayer, auction, holdingsStatus, estimateStatus }: ValuationBasisProps) {
  const periods = new Set(items.map(item => item.reporting_period).filter(Boolean))
  const period = periods.size > 1 ? '多个报告期' : formatReportPeriod(items.find(item => item.reporting_period)?.reporting_period || '')
  const count = auction || targetLayer ? items.length : estimate?.holding_details?.length
  const unavailable = auction || targetLayer ? holdingsStatus : estimateStatus
  const ratio = estimateRatio(estimate)
  const weight = auction ? disclosedRatio(items) : ratio === null ? null : ratio.toFixed(2) + '%'
  const metrics = [
    [targetLayer ? '追踪目标数' : '重仓股覆盖', count ? count + (targetLayer ? ' 个' : ' 只') : unavailable],
    targetLayer ? ['目标层级', '下一层目标'] : ['持仓占比', weight ?? unavailable],
    ['披露报告期', items.length ? period : holdingsStatus],
  ]
  return (
    <section aria-label="估值依据" className="min-w-0 rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="font-semibold text-theme-primary">估值依据</h2>
        <Link className="-my-2 inline-flex min-h-11 items-center gap-1 text-sm text-accent hover:underline" href={'/observations/' + encodeURIComponent(fundId)}>
          公告与披露<ArrowUpRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-3 border-b border-[var(--card-border)] pb-5 sm:gap-x-9">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-theme-muted">{label}</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums text-theme-primary sm:text-base">{value}</dd>
          </div>
        ))}
      </dl>
      <ExposureLeaders estimate={estimate} items={items} auction={auction} targetLayer={targetLayer} unavailable={unavailable} />
    </section>
  )
}

function ExposureLeaders({ estimate, items, targetLayer, auction, unavailable }: Pick<ValuationBasisProps, 'estimate' | 'items' | 'targetLayer' | 'auction'> & { unavailable: string }) {
  const contributions = !targetLayer && !auction
  const rows = contributions
    ? (estimate?.holding_details ?? []).map(item => ({ name: item.stock_name, code: item.stock_code, value: holdingNumber(item.contribution) }))
        .filter(item => item.value !== null)
    : items.map(item => ({ name: item.name, code: item.code, value: holdingNumber(targetLayer ? item.weight_percent : item.holding_ratio) }))
  // Absolute contributions surface both large drags and large gains. Keep their signs.
  const leaders = rows.sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0)).slice(0, 3)
  const max = Math.abs(leaders[0]?.value ?? 0)
  return (
    <div className="pt-4">
      <div className="mb-3 flex items-center justify-between gap-2 text-sm font-medium text-theme-primary">
        <h3>{contributions ? '主要涨跌贡献' : targetLayer ? '追踪目标' : '已披露重仓股'}</h3>
        <span className="text-xs font-normal text-theme-muted">{contributions ? '按影响绝对值排序' : '按权重排序'}</span>
      </div>
      {!leaders.length && <p className="py-5 text-center text-sm text-theme-muted">{unavailable}</p>}
      <ul className="space-y-3">
        {leaders.map(({ name, code, value }) => {
          const tone = contributions && value ? value > 0 ? 'text-up' : 'text-down' : 'text-theme-secondary'
          return (
            <li key={code || name} className="grid grid-cols-[minmax(0,1fr)_minmax(3rem,1fr)_auto] items-center gap-3 text-sm">
              <span className="break-words text-theme-primary">{name || code}</span>
              <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <span className={cn('block h-full rounded-full bg-current', contributions ? tone : 'text-accent')} style={{ width: (max ? Math.abs(value ?? 0) / max * 100 : 0) + '%' }} />
              </span>
              <span className={cn('min-w-20 text-right tabular-nums', tone)}>{value === null ? '--' : (contributions && value > 0 ? '+' : '') + value.toFixed(contributions ? 4 : 2) + '%'}</span>
            </li>
          )
        })}
      </ul>
      {auction && <p className="mt-4 text-xs leading-5 text-theme-muted">集合竞价期间仅展示已披露资料，开盘后更新估值贡献。</p>}
    </div>
  )
}
