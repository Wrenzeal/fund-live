'use client'

import { useId } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { FundHistoryPoint } from '@/hooks/use-fund-data'
import { cn } from '@/lib/utils'

interface FundHistoryTrendProps {
  points: FundHistoryPoint[]
  days?: number
  compact?: boolean
  isLoading?: boolean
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
  compact = false,
  isLoading = false,
  error,
  onRetry,
  className,
  title,
  description,
}: FundHistoryTrendProps) {
  const data = buildTrendData(points)
  const first = data[0]
  const last = data[data.length - 1]
  const change = first && last && first.nav !== 0 ? ((last.nav - first.nav) / first.nav) * 100 : 0
  const isPositive = change >= 0
  const stroke = compact && !change ? 'var(--text-secondary)' : isPositive ? 'var(--accent-up)' : 'var(--accent-down)'
  const reactID = useId().replace(/:/g, '')
  const gradientID = `fund-history-trend-${reactID}-${compact ? 'compact' : 'full'}-${isPositive ? 'up' : 'down'}`
  const minNav = data.length > 0 ? Math.min(...data.map((point) => point.nav)) : 0
  const maxNav = data.length > 0 ? Math.max(...data.map((point) => point.nav)) : 0
  // Keep actual NAV units, with a minimum window so unchanged or near-flat NAVs stay readable.
  const minPadding = compact ? Math.max(minNav * 0.0005, 0.0002) : 0.002
  const domainPadding = Math.max((maxNav - minNav) * 0.18, minPadding)
  const domainMin = Math.max(0, minNav - domainPadding)
  const domainMax = maxNav + domainPadding

  if (data.length === 0) {
    return (
      <div className={cn('relative overflow-hidden rounded-xl border border-dashed border-[var(--card-border)] bg-[var(--input-bg)]/35', compact ? 'h-20' : 'min-h-[16rem] p-5', className)}>
        <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:linear-gradient(rgba(148,163,184,0.10)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.10)_1px,transparent_1px)] [background-size:18px_18px]" />
        <div role={error ? 'alert' : 'status'} className="relative flex h-full min-h-[inherit] items-center justify-center px-4 text-center text-sm text-theme-secondary">
          <div>
            {!compact && <div className="mb-3 font-semibold text-theme-primary">{title || `近 ${days} 日官方净值走势`}</div>}
            <div>{error ? '历史净值暂时无法读取' : isLoading ? '历史净值正在同步' : '暂无已收录的官方净值记录'}</div>
            {!compact && <div className="mt-2">{error ? '请稍后重试，读取失败不代表基金尚未公布净值。' : isLoading ? '同步完成后会显示走势。' : '当前数据源尚未返回历史记录，可稍后重新获取。'}</div>}
            {onRetry && !isLoading && <button type="button" onClick={onRetry} className="mt-3 min-h-11 rounded-xl border border-[var(--input-border)] px-4 text-sm text-theme-primary">重试历史净值</button>}
          </div>
        </div>
      </div>
    )
  }

  return (
    <section aria-label={title || (compact ? `近 ${days} 日官方净值走势` : '官方净值走势')} className={cn('relative overflow-hidden rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)]/40', !compact && 'p-5 md:p-6', className)}>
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
      {!compact && (
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="text-base font-semibold text-theme-primary">{title || `近 ${days} 日官方净值走势`}</div>
            <div className="mt-1 text-xs leading-5 text-theme-muted">
              {description || '只展示每日官方收盘净值，不与盘中估值混算。'}
            </div>
            <div className="mt-1 text-xs text-theme-secondary">{first.date} 至 {last.date} · {data.length} 条已公布记录</div>
          </div>
          <div className="rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2 text-right">
            <div className="text-xs text-theme-muted">区间变化</div>
            <div className={cn('mt-1 text-lg font-semibold', data.length < 2 || !change ? 'text-theme-primary' : isPositive ? 'text-up' : 'text-down')}>{data.length > 1 ? formatPercent(change) : '--'}</div>
          </div>
        </div>
      )}
      {error && <div role="alert" className="mb-3 text-sm text-theme-secondary">历史净值更新失败，当前显示上次读取的记录。{onRetry && <button type="button" onClick={onRetry} className="ml-2 min-h-11 underline underline-offset-4">重试历史净值</button>}</div>}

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
              type={compact ? 'linear' : 'monotone'}
              dataKey="nav"
              baseValue={compact ? domainMin : undefined}
              stroke={stroke}
              fill={`url(#${gradientID})`}
              strokeWidth={compact ? 2 : 2.4}
              dot={compact && data.length === 1 ? { r: 3, fill: stroke } : false}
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
    </section>
  )
}
