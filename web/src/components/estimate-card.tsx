'use client'

import type { ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { formatPercent, formatCurrency, cn } from '@/lib/utils'
import type { FundEstimate, Fund, FundHistoryPoint } from '@/hooks/use-fund-data'
import { holdingNumber } from '@/lib/fund-coverage'

interface EstimateCardProps {
  fundId?: string
  estimate: FundEstimate | undefined
  fund: Fund | undefined
  isLoading: boolean
  isCallAuction?: boolean
  isValidating?: boolean
  lastUpdated?: Date | null
  className?: string
  action?: ReactNode
  detail?: boolean
  seriesNotice?: string
  published?: FundHistoryPoint
}

const types: Record<string, string> = {
  hybrid: '混合型', stock: '股票型', bond: '债券型', index: '指数型', money: '货币型', qdii: 'QDII', feeder: 'ETF 联接', fof: 'FOF',
}

function nav(value?: string) {
  return (holdingNumber(value) ?? 0) > 0 ? formatCurrency(value) : '--'
}

function changeTone(value?: string) {
  const change = holdingNumber(value)
  return !change ? 'text-theme-primary' : change > 0 ? 'text-up' : 'text-down'
}

export function EstimateCard({ fundId, estimate, fund, isLoading, isCallAuction, isValidating, lastUpdated, className, action, detail, published, seriesNotice }: EstimateCardProps) {
  const code = fund?.id || estimate?.fund_id || fundId
  const name = fund?.name || estimate?.fund_name || (isLoading ? '基金信息加载中' : code ? `基金 ${code}` : '基金信息待同步')
  const category = fund?.category_name || types[fund?.type || ''] || fund?.type
  const close = !isCallAuction ? estimate?.official_close : undefined
  const calculating = isLoading && !estimate && !isCallAuction
  const unavailable = !isLoading && !estimate && !isCallAuction
  const time = lastUpdated && Number.isFinite(lastUpdated.getTime()) && lastUpdated.getFullYear() > 1
    ? lastUpdated.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    : null

  return (
    <div className={cn('estimate-panel relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-5 sm:p-6', className)}>
      <div className="flex items-start justify-between gap-3">
        {detail ? <div className="min-w-0">
          <h2 className="text-sm font-medium text-theme-secondary">官方单位净值</h2>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
            <span className="text-3xl font-bold tracking-tight text-theme-primary">{nav(published?.net_asset_val)}</span>
            {published && <span className={cn('font-semibold', changeTone(published.daily_return))}>{formatPercent(published.daily_return).text}</span>}
          </div>
          <div className="mt-1 text-xs text-theme-muted">{published?.date ? `净值日 ${published.date}` : '暂无可展示的官方净值'}</div>
        </div> : <div className="min-w-0">
          <h2 className="break-words text-xl font-semibold leading-snug text-theme-primary sm:text-2xl">{name}</h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-theme-secondary">
            {code && <span className="tabular-nums">基金代码：{code}</span>}
            {category && <span className="font-medium text-accent">{category}</span>}
          </div>
        </div>}
        {action}
      </div>
      {isCallAuction ? (
        <div className="my-auto py-7">
          <div className="text-3xl font-semibold text-theme-primary">等待开盘</div>
          <p className="mt-2 text-sm text-theme-secondary">集合竞价中，09:30 开盘后更新基金估值。</p>
        </div>
      ) : detail && unavailable ? (
        <div className="my-5 border-t border-[var(--card-border)] pt-5 sm:my-auto sm:py-6">
          <p className="font-semibold text-theme-primary">暂无盘中估值</p>
          <p className="mt-2 text-sm leading-6 text-theme-secondary">{published ? '可查看已公布的单位净值和历史走势。' : '请稍后刷新，或查看基金公告。'}</p>
        </div>
      ) : (
        <>
          <div className={cn('my-auto py-6 sm:py-7', detail && 'mt-5 border-t border-[var(--card-border)]')}>
            <div className="flex items-center gap-2 text-sm text-theme-secondary">
              {unavailable ? '暂无盘中估值' : '预估涨跌幅'}{isValidating && <RefreshCw aria-label="正在更新" className="h-3.5 w-3.5 animate-spin" />}
            </div>
            <div className={cn('mt-1.5 text-[clamp(2.75rem,4.5vw,4.5rem)] font-semibold leading-none tracking-[-0.045em] tabular-nums', changeTone(estimate?.change_percent))}>
              {calculating ? <span className="text-2xl text-theme-muted">正在读取</span> : unavailable ? <span className="text-2xl text-theme-muted">暂无数据</span> : formatPercent(estimate?.change_percent).text}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-3 border-y border-[var(--card-border)] py-4 text-xs text-theme-secondary">
            <div><dt>预估净值</dt><dd className="mt-1 break-words text-lg font-semibold tabular-nums text-theme-primary sm:text-xl">{nav(estimate?.estimate_nav)}</dd></div>
            <div><dt>前一日净值</dt><dd className="mt-1 break-words text-lg font-semibold tabular-nums text-theme-primary sm:text-xl">{nav(estimate?.prev_nav)}</dd></div>
          </dl>
          <div className="mt-3 flex flex-wrap justify-between gap-x-2 gap-y-1 text-xs leading-5 text-theme-muted">
            <span className="break-all">来源：{estimate?.data_source || (isLoading ? '同步中' : unavailable ? '暂无可用估值模型' : '暂不可用')}</span>
            {time && <span>北京时间 {time}</span>}
          </div>
        </>
      )}
      {seriesNotice && <p className="mt-2 text-sm text-theme-secondary">{seriesNotice}</p>}
      {close?.display_status === 'pending' && <p className="mt-3 text-sm text-warning">{close.message || '官方收盘净值待公布'}</p>}
      {close?.display_status === 'ready' && (
        <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-lg bg-[var(--surface-subtle)] px-3 py-2 text-sm text-theme-secondary">
          <span>{close.date} 官方收盘结果</span>
          <span className={cn('font-semibold', changeTone(close.daily_return))}>{formatPercent(close.daily_return).text}</span>
          <span>官方净值：{nav(close.net_asset_val)}</span>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs leading-5 text-theme-muted">
        {fund?.manager && <span>基金经理 {fund.manager}</span>}{fund?.company && <span>{fund.company}</span>}
      </div>
    </div>
  )
}
