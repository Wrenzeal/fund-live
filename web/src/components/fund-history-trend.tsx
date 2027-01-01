'use client'

import { useId } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FundHistoryPoint, FundHistorySeries } from '@/hooks/use-fund-data'
import { cn } from '@/lib/utils'

interface FundHistoryTrendProps {
  points: FundHistoryPoint[]
  days?: number
  onDaysChange?: (days: number) => void
  compact?: boolean
  isLoading?: boolean
  isStale?: boolean
  dateCheck?: FundHistorySeries['date_check']
  error?: Error | null
  onRetry?: () => void
  className?: string
  title?: string
  description?: string
}

interface TrendPoint {
  date: string
  shortDate: string
  nav: number
  dailyReturn: number | null
}

interface HistoryTrendTooltipProps {
  active?: boolean
  payload?: Array<{
    payload: TrendPoint
  }>
}

function parseDecimal(value?: string) {
  if (!value) {
    return null
  }
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : null
}

function buildTrendData(points: FundHistoryPoint[]): TrendPoint[] {
  return points
    .map((point) => {
      const nav = parseDecimal(point.net_asset_val)
      if (nav === null || nav <= 0) {
        return null
      }
      return {
        date: point.date,
        shortDate: point.date.slice(5),
        nav,
        dailyReturn: parseDecimal(point.daily_return),
      }
    })
    .filter((point): point is TrendPoint => point !== null)
}

function formatNav(value?: number) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--'
  }
  return value.toFixed(4)
}

function formatPercent(value: number | null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--'
  }
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}

function HistoryTrendTooltip({ active, payload }: HistoryTrendTooltipProps) {
  if (!active || !payload?.length) {
    return null
  }

  const point = payload[0]?.payload
  if (!point) {
    return null
  }

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)]/95 px-3 py-2 text-xs shadow-none backdrop-blur-xl">
      <div className="font-semibold text-theme-primary">{point.date}</div>
      <div className="mt-1 text-theme-secondary">净值 {formatNav(point.nav)}</div>
      <div className={cn('mt-1 font-semibold', !point.dailyReturn ? 'text-theme-secondary' : point.dailyReturn > 0 ? 'text-up' : 'text-down')}>
        日涨跌 {formatPercent(point.dailyReturn)}
      </div>
    </div>
  )
}

export function FundHistoryTrend({
  points,
  days = 30,
  onDaysChange,
  compact = false,
  isLoading = false,
  isStale = false,
  dateCheck,
  error,
  onRetry,
  className,
  title,
  description,
}: FundHistoryTrendProps) {
  const unverified = dateCheck === 'unverified'
  const data = unverified ? [] : buildTrendData(points)
  const first = data[0]
  const last = data[data.length - 1]
  const change = first && last && first.nav !== 0 ? ((last.nav - first.nav) / first.nav) * 100 : 0
  const isPositive = change >= 0
  const stroke = !change ? 'var(--text-secondary)' : isPositive ? 'var(--accent-up)' : 'var(--accent-down)'
  const reactID = useId().replace(/:/g, '')
  const gradientID = `fund-history-trend-${reactID}-${compact ? 'compact' : 'full'}-${isPositive ? 'up' : 'down'}`
  const minNav = data.length > 0 ? Math.min(...data.map((point) => point.nav)) : 0
  const maxNav = data.length > 0 ? Math.max(...data.map((point) => point.nav)) : 0
  // Keep actual NAV units, with a minimum window so unchanged or near-flat NAVs stay readable.
  const minPadding = compact ? Math.max(minNav * 0.0005, 0.0002) : 0.002
  const domainPadding = Math.max((maxNav - minNav) * 0.18, minPadding)
  const domainMin = Math.max(0, minNav - domainPadding)
  const domainMax = maxNav + domainPadding

  const ranges = !compact && onDaysChange && (
    <div role="group" aria-label="官方净值区间" className="inline-flex gap-1 rounded-xl bg-surface-subtle p-1 text-sm">
      {[30, 90, 180].map(period => (
        <button type="button" key={period} aria-pressed={days === period} onClick={() => onDaysChange(period)}
          className={cn('min-h-11 rounded-lg px-3 font-medium tabular-nums',
            days === period ? 'bg-accent text-on-accent' : 'text-theme-secondary hover:bg-surface')}>
          {period} 日
        </button>
      ))}
    </div>
  )

  // Keep the period buttons mounted through loading, errors and empty windows so keyboard focus survives.
  return (
    <section aria-label={title || (compact ? `近 ${days} 日官方净值走势` : '官方净值走势')}
      className={cn('relative overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)]/40',
        !compact && 'p-5 md:p-6', !data.length && (compact ? 'min-h-20' : 'min-h-[16rem]'), className)}>
      {!compact && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-base font-semibold text-theme-primary">{title || `近 ${days} 日官方净值走势`}</div>
            <div className="mt-1 text-xs leading-5 text-theme-muted">
              {description || '只展示每日官方收盘净值，不与盘中估值混算。'}
            </div>
            <div className="mt-1 min-h-4 text-xs text-theme-secondary">{first && last && `${first.date} 至 ${last.date} · ${data.length} 条已公布记录`}</div>
          </div>
          <div className="text-left sm:text-right">
            <div className="text-xs text-theme-muted">区间变化</div>
            <div className={cn('mt-1 text-lg font-semibold', data.length < 2 || !change ? 'text-theme-primary' : isPositive ? 'text-up' : 'text-down')}>{data.length > 1 ? formatPercent(change) : '--'}</div>
          </div>
        </div>
      )}
      {ranges && <div className="mb-3">{ranges}</div>}
      {dateCheck === 'aligned' && <p className="px-1 py-2 text-xs text-theme-secondary">已按来源核对净值日期，仅调整图表展示。</p>}
      {unverified ? (
        <div role="status" className="flex flex-col items-center justify-center px-3 py-3 text-center text-sm text-warning">
          <p>部分净值日期待核对，暂不绘制走势。</p>
          {onRetry && <button type="button" onClick={onRetry} className="min-h-11 underline underline-offset-4">重新核对日期</button>}
        </div>
      ) : !data.length ? (
        <div role={error ? 'alert' : 'status'} className={cn('flex items-center justify-center px-4 text-center text-sm text-theme-secondary', compact ? 'h-full' : 'min-h-48')}>
          <div>
            <div>{error ? '历史净值暂时无法读取' : isLoading ? '历史净值正在同步' : '暂无已收录的官方净值记录'}</div>
            {!compact && <div className="mt-2">{error ? '请稍后重试，读取失败不代表基金尚未公布净值。' : isLoading ? '同步完成后会显示走势。' : '当前数据源尚未返回历史记录，可稍后重新获取。'}</div>}
            {onRetry && !isLoading && <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-xl border border-[var(--input-border)] px-4 text-sm text-theme-primary">重试历史净值</button>}
          </div>
        </div>
      ) : <>
        {compact && (
          <dl className="grid grid-cols-2 gap-3 border-b border-[var(--card-border)] px-3 py-2.5 sm:flex sm:gap-8 sm:px-4">
            <div>
              <dt className="text-xs text-theme-secondary">区间净值变化</dt>
              <dd className={cn('mt-0.5 font-semibold tabular-nums', data.length < 2 || !change ? 'text-theme-primary' : isPositive ? 'text-up' : 'text-down')}>
                {formatPercent(data.length > 1 ? change : null)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-theme-secondary">最新日涨跌</dt>
              <dd className={cn('mt-0.5 font-semibold tabular-nums', !last.dailyReturn ? 'text-theme-primary' : last.dailyReturn > 0 ? 'text-up' : 'text-down')}>
                {formatPercent(last.dailyReturn)}
              </dd>
            </div>
          </dl>
        )}
        {(error || isStale) && <div role="alert" className="mb-3 text-sm text-theme-secondary">历史净值更新失败，当前显示上次读取的记录。{onRetry && <button type="button" onClick={onRetry} className="ml-2 min-h-11 underline underline-offset-4">重试历史净值</button>}</div>}

        <div className={cn('w-full', compact ? 'h-36 sm:h-40' : 'h-56')}>
          <ResponsiveContainer width="100%" height="100%" minWidth={compact ? 120 : 240} minHeight={compact ? 72 : 180}>
            <AreaChart data={data} margin={compact ? { top: 10, right: 20, bottom: 0, left: 6 } : { top: 10, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={gradientID} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={stroke} stopOpacity={compact ? 0.18 : 0.36} />
                  <stop offset="95%" stopColor={stroke} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--card-border)" strokeDasharray="3 5" vertical={false} opacity={0.72} />
              <XAxis
                dataKey="shortDate"
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                minTickGap={compact ? 32 : 24}
                interval={compact ? 'preserveStartEnd' : undefined}
              />
              <YAxis
                width={compact ? 'auto' : 48}
                tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
                tickCount={compact ? 4 : undefined}
                domain={[domainMin, domainMax]}
                tickFormatter={(value) => Number(value).toFixed(compact ? 4 : 3)}
              />
              {!compact && first && <ReferenceLine y={first.nav} stroke="var(--text-muted)" strokeDasharray="4 6" opacity={0.42} />}
              <Tooltip
                cursor={{ stroke: 'var(--text-muted)', strokeDasharray: '3 5', opacity: 0.45 }}
                content={<HistoryTrendTooltip />}
                wrapperStyle={{ outline: 'none' }}
                offset={12}
              />
              <Area
                type="linear"
                dataKey="nav"
                baseValue={domainMin}
                stroke={stroke}
                fill={`url(#${gradientID})`}
                strokeWidth={compact ? 2 : 2.4}
                dot={data.length === 1 ? { r: 3, fill: stroke } : false}
                activeDot={{
                  r: compact ? 3 : 4,
                  fill: stroke,
                  stroke: 'rgba(255,255,255,0.86)',
                  strokeWidth: 1.5,
                }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {!compact && (
          <div className="mt-4 flex flex-wrap justify-between gap-3 border-t border-[var(--card-border)] pt-3 text-xs text-theme-secondary">
            <div className="tabular-nums">
              <div className="text-theme-muted">起点净值</div>
              <div className="mt-1 font-semibold text-theme-primary">{formatNav(first?.nav)}</div>
            </div>
            <div className="tabular-nums">
              <div className="text-theme-muted">最新净值</div>
              <div className="mt-1 font-semibold text-theme-primary">{formatNav(last?.nav)}</div>
            </div>
            <div className="tabular-nums">
              <div className="text-theme-muted">最新日期</div>
              <div className="mt-1 font-semibold text-theme-primary">{last?.date || '--'}</div>
            </div>
          </div>
        )}
      </>}
    </section>
  )
}
