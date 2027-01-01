'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, Eye, EyeOff, Plus, RefreshCw } from 'lucide-react'
import { holdingMoney, holdingTone } from '@/components/holdings-summary-metrics'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { useMarketTradingState } from '@/hooks/use-market-status'
import { useHoldingSnapshot, type HoldingEntry } from '@/hooks/use-user-portfolio'
import { summarizeFunds, summarizeHoldings } from '@/lib/portfolio-summary'
import { cn } from '@/lib/utils'

const MASK_KEY = 'fund-home-hide-money-v1'

// Only the preference is stored on this device. Never persist balances or fund names here.
function useMoneyMask() {
  const [masked, setMasked] = useState(() => {
    try { return localStorage.getItem(MASK_KEY) === 'true' } catch { return true }
  })
  function toggle() {
    setMasked(!masked)
    try { localStorage.setItem(MASK_KEY, String(!masked)) } catch { /* Session-only when storage is disabled. */ }
  }
  return { masked, toggle }
}

function ProfitSources({ holdings, masked }: { holdings: HoldingEntry[]; masked: boolean }) {
  const [daily, setDaily] = useState(true)
  const [expanded, setExpanded] = useState(false)
  const rows = summarizeFunds(holdings).map(fund => ({
    ...fund, amount: daily ? fund.dailyProfit : fund.profit,
    incomplete: fund.partial || (daily && fund.dailyCount < fund.pricedCount),
  })).sort((a, b) => Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0))
  const maximum = Math.abs(rows[0]?.amount ?? 0)
  const visible = expanded ? rows : rows.slice(0, 4)
  return (
    <section aria-label="盈亏来源" className="min-w-0 border-t border-[var(--card-border)] pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-9">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-theme-primary sm:text-lg">盈亏来源</h2>
        <div className="flex gap-1 text-xs sm:text-sm" role="group" aria-label="选择盈亏范围">
          {['当日变动', '持有盈亏'].map((label, index) => (
            <button key={label} type="button" aria-pressed={daily === (index === 0)} onClick={() => setDaily(index === 0)}
              className={cn('min-h-11 rounded-xl px-2.5', daily === (index === 0)
                ? 'bg-accent-soft font-semibold text-accent' : 'text-theme-secondary hover:bg-surface-subtle')}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {masked ? <p className="py-10 text-center text-sm text-theme-muted">金额和明细已隐藏</p> : <>
        <p className="mt-2 text-xs leading-5 text-theme-muted">{daily ? '按各自净值日计算' : '已计价市值减去对应剩余成本'}，按金额绝对值排序。</p>
        <ul className="mt-1 divide-y divide-[var(--card-border)]">
          {visible.map(row => (
            <li key={row.id}>
              <Link prefetch={false} href={`/?fund=${encodeURIComponent(row.id)}`} className="group block py-3">
                <div className="flex items-baseline justify-between gap-2 text-sm sm:text-base">
                  <span className="min-w-0 truncate font-medium text-theme-primary group-hover:text-accent">{row.name}</span>
                  <span className={cn('max-w-[60%] shrink-0 font-semibold tabular-nums [overflow-wrap:anywhere]', holdingTone(row.amount))}>
                    {row.amount === null ? '待更新' : holdingMoney(row.amount, true)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-theme-muted">
                  <span>{row.id} · {row.dateLabel}{row.stale && ' · 待更新'}</span>
                  {row.incomplete && row.amount !== null && <span className="text-warning">仅部分记录</span>}
                </div>
                {row.amount !== null && maximum > 0 && (
                  <div aria-hidden="true" className="relative mt-2 h-1 rounded-full bg-surface-subtle after:absolute after:-top-0.5 after:left-1/2 after:h-2 after:w-px after:bg-[var(--text-muted)]">
                    <span className={cn('absolute inset-y-0 rounded-full', row.amount < 0 ? 'right-1/2 bg-down' : 'left-1/2 bg-up')}
                      style={{ width: `${Math.abs(row.amount) / maximum * 50}%` }} />
                  </div>
                )}
              </Link>
            </li>
          ))}
        </ul>
        {rows.length > 4 && <button className="min-h-11 text-sm font-semibold text-accent" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起明细' : `展开全部 ${rows.length} 只基金`}
        </button>}
      </>}
    </section>
  )
}

function PortfolioFigures({ holdings, refreshing, onRefresh }: { holdings: HoldingEntry[]; refreshing: boolean; onRefresh: () => void }) {
  const { masked, toggle } = useMoneyMask()
  const { currentDate, error: marketError } = useMarketTradingState()
  const totals = summarizeHoldings(holdings)
  const { ready, knownDates, missingDate, stale, dailyProfit, profit, dailyCount, pricedCount, partial } = totals
  const singleDate = knownDates.length === 1 && !missingDate
  const isToday = !marketError && singleDate && currentDate === knownDates[0] && !stale
  const dailyLabel = isToday ? '今日变动' : knownDates.length > 1 ? '各净值日变动' : '净值日变动'
  const value = (amount: number | null, signed = false) => masked ? '••••••' : holdingMoney(amount, signed)
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.08fr] lg:gap-10">
      <section aria-label="我的资产概览" className="min-w-0">
        <div className="flex flex-wrap items-center gap-1 text-sm text-theme-secondary">
          <span className="mr-1 flex items-center gap-2 font-semibold"><span className="h-4 w-1 rounded-full bg-accent" />{partial && ready ? '已计价持仓市值' : '持仓市值'}</span>
          <button type="button" aria-label={masked ? '显示首页金额' : '隐藏首页金额'} onClick={toggle} className="grid size-11 place-items-center rounded-full hover:bg-surface-subtle">
            {masked ? <EyeOff size={19} /> : <Eye size={19} />}
          </button>
          <button type="button" aria-label="刷新持仓" disabled={refreshing} onClick={onRefresh} className="ml-auto grid size-11 place-items-center rounded-full hover:bg-surface-subtle">
            <RefreshCw size={17} className={cn(refreshing && 'motion-safe:animate-spin')} />
          </button>
        </div>
        <p className="mt-1 text-[clamp(2rem,9vw,3.75rem)] leading-tight font-bold tracking-[-.045em] text-theme-primary tabular-nums [overflow-wrap:anywhere]">
          {value(totals.totalValue)}
        </p>
        <p className={cn('mt-2 text-sm leading-6', !singleDate || stale ? 'text-warning' : 'text-theme-secondary')}>{ready && knownDates.length > 0 && '官方'}{totals.dateLabel}</p>
        <p className="mt-1 text-xs leading-5 text-theme-muted sm:text-sm">
          {totals.fundCount} 只基金 · 已计价 {pricedCount}/{holdings.length} 笔
          {partial && <span className="text-warning"> · {holdings.length - pricedCount} 笔待确认或待更新</span>}
          {stale && <span className="text-warning"> · 部分净值待更新</span>}
        </p>
        <dl className="my-5 grid grid-cols-2 gap-3 border-y border-[var(--card-border)] py-5 text-sm text-theme-secondary">
          <div>
            <dt>{dailyLabel}{partial && ready && <span className="text-xs text-warning">（部分）</span>}</dt>
            <dd className={cn('mt-1 text-[clamp(1.125rem,5vw,1.75rem)] font-bold tabular-nums [overflow-wrap:anywhere]', holdingTone(masked ? null : dailyProfit))}>{value(dailyProfit, true)}</dd>
            {dailyCount < pricedCount && <dd className="text-xs text-warning">可计算 {dailyCount}/{pricedCount} 笔</dd>}
          </div>
          <div>
            <dt>持有盈亏{partial && ready && <span className="text-xs text-warning">（部分）</span>}</dt>
            <dd className={cn('mt-1 text-[clamp(1.125rem,5vw,1.75rem)] font-bold tabular-nums [overflow-wrap:anywhere]', holdingTone(masked ? null : profit))}>{value(profit, true)}</dd>
            {!masked && ready && <dd className="text-xs">收益率 {totals.returnPercent}</dd>}
          </div>
        </dl>
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton variant="primary" href="/holdings">查看持仓 <ArrowRight size={16} aria-hidden="true" /></ActionButton>
          <ActionButton variant="ghost" href="/holdings?tab=record"><Plus size={16} aria-hidden="true" />记一笔</ActionButton>
        </div>
      </section>
      <ProfitSources masked={masked} holdings={holdings} />
    </div>
  )
}

export function HomePortfolio({ userId }: { userId: string }) {
  const { data, isValidating, error, mutate } = useHoldingSnapshot(userId)
  const retry = () => { void mutate().catch(() => undefined) }
  if (error || (data && !Array.isArray(data.items))) return (
    <Surface className="flex flex-wrap items-center justify-between gap-3" role="status">
      <p>持仓暂时无法读取</p><ActionButton onClick={retry} disabled={isValidating}>重新读取持仓</ActionButton>
    </Surface>
  )
  if (!data) return <Surface role="status" className="min-h-48 text-theme-secondary">正在读取持仓…</Surface>
  if (!data.items.length) return (
    <Surface className="flex flex-wrap items-center justify-between gap-4">
      <div><h2 className="text-xl font-semibold">还没有持仓记录</h2><p className="mt-2 text-sm text-theme-secondary">录入已有份额和成本后，就能在这里查看市值和盈亏。</p></div>
      <div className="flex flex-wrap gap-2">
        <ActionButton variant="primary" href="/holdings?tab=record&recordKind=opening">录入已有持仓</ActionButton>
        <ActionButton variant="ghost" href="/holdings?tab=tools">导入记录<ArrowUpRight size={16} aria-hidden="true" /></ActionButton>
      </div>
    </Surface>
  )
  return (
    <Surface className="rounded-3xl px-4 py-5 sm:p-8">
      <PortfolioFigures holdings={data.items} refreshing={isValidating} onRefresh={retry} />
    </Surface>
  )
}
