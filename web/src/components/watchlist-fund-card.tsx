'use client'

import { useState } from 'react'
import { ArrowUpRight, LoaderCircle, Trash2 } from 'lucide-react'
import { FundMiniTrend } from '@/components/fund-mini-trend'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { useFund, useFundDashboard } from '@/hooks/use-fund-data'
import { useMarketTradingState } from '@/hooks/use-market-status'
import { formatObservationDate } from '@/lib/fund-observation'
import { cn, formatPercent } from '@/lib/utils'

interface WatchlistFundCardProps {
  fundId: string
  savedName?: string
  onRemove: () => Promise<void> | void
}

export function WatchlistFundCard({ fundId, savedName, onRemove }: WatchlistFundCardProps) {
  const [isRemoving, setIsRemoving] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const { session, isLoading: loadingSession } = useMarketTradingState()
  const isCallAuction = session === 'call_auction'
  const {
    estimate, fund, timeSeries, displayDate, isHistorical, isLoading, isValidating, isError, isWarming,
  } = useFundDashboard(isCallAuction || loadingSession ? null : fundId)
  const { fund: auctionFund } = useFund(isCallAuction ? fundId : null)
  const name = (isCallAuction ? auctionFund?.name : fund?.name || estimate?.fund_name) || savedName || `基金 ${fundId}`
  const snapshot = isCallAuction || loadingSession ? undefined : estimate
  const percent = formatPercent(snapshot?.change_percent)
  const pending = loadingSession || isLoading || isWarming
  const change = Number.parseFloat(snapshot?.change_percent ?? '')
  const label = isCallAuction ? '等待开盘' : isError ? (snapshot ? '更新失败 · 上次估算' : '估算不可用')
    : pending && !snapshot ? '估算同步中' : percent.text === '--' ? '暂无估算' : '估算涨跌幅'

  async function handleRemove() {
    if (isRemoving) return
    setIsRemoving(true)
    setRemoveError('')
    try {
      await onRemove()
    } catch (error) {
      setRemoveError(error instanceof Error ? error.message : '移除失败，请重试。')
    } finally {
      setIsRemoving(false)
    }
  }

  return (
    <Surface as="article" padding="none" className="flex min-w-0 flex-col gap-2.5 px-3.5 pt-4 pb-1 transition-colors focus-within:border-accent/60 hover:border-accent/40 sm:gap-3 sm:px-5 sm:pt-5 sm:pb-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-snug text-theme-primary [overflow-wrap:anywhere]">{name}</h3>
          <p className="mt-1.5 inline-block rounded bg-[var(--input-bg)] px-1.5 py-0.5 font-mono text-xs tracking-wide text-theme-secondary">{fundId}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn('text-xs', isError && !isCallAuction ? 'text-warning' : 'text-theme-secondary')}>{label}</p>
          <p className={cn('mt-1 text-[1.625rem] leading-none font-semibold tracking-tight tabular-nums sm:text-3xl', change > 0 ? 'text-up' : change < 0 ? 'text-down' : 'text-theme-primary')}>
            {percent.text}
          </p>
        </div>
      </div>
      {!isCallAuction && (loadingSession || !timeSeries.length) ? (
        <p className="mt-auto flex min-h-10 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-xs text-theme-secondary sm:min-h-14">
          {isError ? '分时数据读取失败' : pending || isValidating ? '分时数据正在同步' : '暂无分时数据'}
        </p>
      ) : (
        <FundMiniTrend
          timeSeries={isCallAuction ? [] : timeSeries}
          isPositive={percent.isPositive}
          isCallAuction={isCallAuction}
          isHistorical={isHistorical}
          displayDate={displayDate}
          isLoading={pending || isValidating}
          className="mt-auto"
        />
      )}
      {!isCallAuction && (
        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs leading-5 text-theme-secondary [overflow-wrap:anywhere]">
          <span>来源：{snapshot?.data_source || (pending ? '同步中' : '未提供')}</span>
          {snapshot?.calculated_at && <time dateTime={snapshot.calculated_at} className="tabular-nums">估算于 {formatObservationDate(snapshot.calculated_at, true)}</time>}
        </div>
      )}
      {removeError && <p role="alert" className="text-sm text-danger [overflow-wrap:anywhere]">{removeError}</p>}
      <div className="flex flex-wrap items-center gap-1 border-t border-[var(--card-border)] pt-1">
        <ActionButton href={`/fund/${fundId}`} size="sm" variant="ghost" className="px-2 text-accent hover:text-accent">
          查看详情<ArrowUpRight aria-hidden="true" className="h-4 w-4" />
        </ActionButton>
        <ActionButton href={`/observations/${fundId}`} size="sm" variant="ghost" className="px-2">公告与资料</ActionButton>
        <ActionButton
          type="button" variant="ghost" size="sm" className="ml-auto w-11 px-0 hover:bg-danger-soft hover:text-danger"
          onClick={() => void handleRemove()} disabled={isRemoving} aria-label={`从自选中移除 ${name}`} title="从自选中移除"
        >
          {isRemoving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        </ActionButton>
      </div>
    </Surface>
  )
}
