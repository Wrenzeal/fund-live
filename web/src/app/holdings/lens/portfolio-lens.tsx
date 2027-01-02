'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, ChevronDown, Layers3, RefreshCw, ScanEye } from 'lucide-react'
import useSWR, { SWRConfig } from 'swr'
import { ActionButton } from '@/components/ui/action-button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeading } from '@/components/ui/page-heading'
import { Surface } from '@/components/ui/surface'
import { useAnalysisSession } from '@/hooks/use-analysis-session'
import { API_BASE_URL } from '@/lib/api-base-url'
import { authRouteWithReturnTo } from '@/lib/auth-return-to'
import { cn } from '@/lib/utils'

interface Fund {
  id: string
  name?: string
  status: 'ready' | 'missing-report' | 'pending' | 'unverified'
  weight_percent: string
  coverage_percent?: string
  evidence?: { url: string; pages: string; published_on: string; revision: number }
}
interface Stock {
  sector?: string
  listing_region?: string
  themes?: string[]
  security: string
  name: string
  weight_percent: string
  portfolios: number
  sources: { fund: string; portfolio: string; disclosed_percent: string; contribution_percent: string }[]
}
const notices = {
  empty: ['还没有持仓记录', '录入已确认的基金份额后，再来查看重仓分布。'],
  'no-archive': ['暂无可用披露档案', '服务尚未收录经过核验的季报。'],
  'no-reports': ['没有匹配的季报', '本期没有可核实的重仓表。可切换报告期查看，不用其他份额的持仓代替。'],
  unpriced: ['部分持仓尚未计价', '请先核对份额确认情况与官方净值。缺少完整市值时不计算占比。'],
  'mixed-dates': ['净值日不一致', '不同基金的最近净值日尚未对齐。等净值更新后再试。'],
  stale: ['官方净值待更新', '目前的官方净值早于应更新日期，暂不展示组合占比。'],
  'period-after-nav': ['净值日早于报告期', '请选择更早的报告期，或等待净值更新。'],
} as const
interface Lens {
  status: keyof typeof notices | 'ready'
  nav_date?: string
  period?: string
  periods: string[]
  priced: number
  lots: number
  matched: number
  covered_percent?: string
  uncovered_percent?: string
  unmatched_percent?: string
  funds: Fund[]
  stocks: Stock[]
}

function pct(value?: string | number, digits = 2) {
  const n = Number(value)
  if (value == null || value === '' || !Number.isFinite(n)) return '—'
  if (n > 0 && n < 10 ** -digits) return `<${(10 ** -digits).toFixed(digits)}%`
  return `${n.toFixed(digits)}%`
}

async function readLens(url: string): Promise<Lens> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' })
  if (response.status === 400) throw new Error('所选报告期已不可用')
  if (response.status === 401) throw new Error('登录已失效')
  const result = await response.json().catch(() => null)
  if (result?.error?.code === 'LENS_DISABLED') throw new Error('当前服务尚未开启基金透视镜')
  const data = result?.data as Lens | undefined
  if (!response.ok || !result?.success || !data || !Array.isArray(data.periods) || !Array.isArray(data.funds) || !Array.isArray(data.stocks) ||
    (data.status === 'ready' ? !data.stocks.length || data.covered_percent == null || data.uncovered_percent == null || data.unmatched_percent == null : !Object.hasOwn(notices, data.status))) {
    throw new Error('暂时无法读取透视结果')
  }
  return data
}

function Coverage({ data }: { data: Lens }) {
  const covered = Number(data.covered_percent)
  const unknown = Number(data.unmatched_percent)
  const rest = Math.max(0, Number(data.uncovered_percent) - unknown)
  const repeated = data.stocks.filter(s => s.portfolios > 1).length
  return (
    <Surface as="section" aria-label="组合披露覆盖" padding="none" radius="xl" className="grid items-center gap-5 p-5 tabular-nums sm:p-7 lg:grid-cols-[1fr_1.15fr] lg:gap-12 lg:p-8">
      <div className="flex items-center gap-4 sm:gap-7">
        <svg className="size-[clamp(82px,25vw,156px)] shrink-0 -rotate-90" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="49" fill="none" stroke="var(--card-border)" strokeWidth="13" />
          <circle cx="60" cy="60" r="49" pathLength="100" fill="none" stroke="var(--accent-secondary)" strokeWidth="13" strokeDasharray={`${rest} 100`} strokeDashoffset={-covered} />
          <circle cx="60" cy="60" r="49" pathLength="100" fill="none" stroke="var(--accent-primary)" strokeWidth="13" strokeDasharray={`${covered} 100`} />
          <g transform="rotate(90 60 60)" fill="none" stroke="var(--accent-primary)" strokeLinecap="round" strokeWidth="3">
            <path d="M38 46C60 46 60 74 82 74M38 60H82M38 74C60 74 60 46 82 46" />
          </g>
        </svg>
        <div>
          <h2 className="text-sm font-medium text-theme-secondary">重仓股覆盖率</h2>
          <strong className="block text-[clamp(1.8rem,7vw,3.5rem)] leading-tight tracking-tight text-accent">{pct(covered)}</strong>
          <p className="mt-2 text-sm text-theme-secondary">{data.stocks.length} 只股票 · {repeated} 只来自多个组合</p>
        </div>
      </div>
      <div className="space-y-3 border-t border-[var(--card-border)] pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-9">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">未覆盖部分</h2><strong className="text-xl">{pct(data.uncovered_percent)}</strong></div>
        <div className="flex items-center gap-2 text-sm text-theme-secondary"><i className="size-2 rounded-full bg-[var(--accent-secondary)]" />已匹配基金的其他资产<span className="ml-auto">{pct(rest)}</span></div>
        <div className="flex items-center gap-2 text-sm text-theme-secondary"><i className="size-2 rounded-full bg-[var(--text-muted)]" />没有匹配季报的基金<span className="ml-auto">{pct(unknown)}</span></div>
        <p className="text-xs leading-5 text-theme-muted">未覆盖部分可能含其他股票、债券或现金。缺少季报的基金仍计入总市值。</p>
      </div>
    </Surface>
  )
}

function Evidence({ fund }: { fund: Fund }) {
  if (!fund.evidence) return null
  return <a href={fund.evidence.url} target="_blank" rel="noopener noreferrer" title={`页码 ${fund.evidence.pages} · 复核版 ${fund.evidence.revision}`} className="inline-flex min-h-11 items-center gap-1 text-sm text-accent hover:underline">
    {fund.id} 查看原文 <ArrowUpRight aria-hidden="true" size={15} />
  </a>
}

const dimensions = ['股票', '行业', '主题', '上市地区'] as const
type Dimension = typeof dimensions[number]

function Breakdown({ stocks, dimension }: { stocks: Stock[]; dimension: Dimension }) {
  const groups = new Map<string, { total: number; items: Stock[] }>()
  for (const stock of stocks) {
    const tags = dimension === '主题' ? stock.themes : [dimension === '行业' ? stock.sector : stock.listing_region]
    for (const tag of tags?.length ? tags : [undefined]) {
      const name = tag || '未归类'
      const group = groups.get(name) ?? { total: 0, items: [] }
      group.items.push(stock)
      group.total += Number(stock.weight_percent)
      groups.set(name, group)
    }
  }
  const rows = [...groups.entries()].sort((a, b) => b[1].total - a[1].total)
  return <>
    <p className="mb-4 text-sm leading-6 text-theme-secondary">占全部持仓市值的比例，仅统计已覆盖的重仓股。{dimension === '上市地区' ? '按证券上市地分组，不代表公司注册地或收入来源。' : '使用 FundLive 的证券代码分类，不是基金公司的官方分类。'}{dimension === '主题' && '一只股票可属于多个主题，主题占比不可相加。'}</p>
    <Surface padding="none" className="divide-y divide-[var(--card-border)] tabular-nums">
      {rows.map(([name, group]) => <details key={name}>
        <summary className="grid cursor-pointer grid-cols-[minmax(0,1.2fr)_1fr_auto_auto] items-center gap-3 px-4 py-4 text-sm hover:bg-surface-subtle sm:gap-5">
          <span><strong className="block">{name}</strong><small className="text-theme-secondary">{group.items.length} 只</small></span>
          <span className="h-2 overflow-hidden rounded-full bg-[var(--card-border)]" aria-hidden="true"><span className={cn('block h-full', name === '未归类' ? 'bg-[var(--accent-secondary)]' : 'bg-accent')} style={{ width: `${100 * group.total / rows[0][1].total}%` }} /></span>
          <strong>{pct(group.total, 3)}</strong><ChevronDown aria-hidden="true" size={16} />
        </summary>
        <div className="bg-surface-subtle px-4 py-2">{group.items.map(s => <p className="flex justify-between gap-3 py-2 text-sm" key={s.security}><span>{s.name} <small className="text-theme-muted">{s.security}</small></span>{pct(s.weight_percent, 3)}</p>)}</div>
      </details>)}
    </Surface>
  </>
}

function Distribution({ data }: { data: Lens }) {
  const [dimension, setDimension] = useState<Dimension>('股票')
  return <section aria-label="重仓分类" className="min-w-0">
    <div className="mb-4 flex border-b border-[var(--card-border)]">
      {dimensions.map(name => <button key={name} aria-pressed={name === dimension} onClick={() => setDimension(name)}
        className={cn('min-h-11 grow border-b-2 text-sm sm:grow-0 sm:px-5', name === dimension ? 'border-[var(--accent-primary)] font-bold text-accent' : 'border-transparent text-theme-secondary')}>{name}</button>)}
    </div>
    {dimension === '股票' ? <StockList data={data} /> : <Breakdown key={dimension} dimension={dimension} stocks={data.stocks} />}
  </section>
}

function StockList({ data }: { data: Lens }) {
  const [multiple, setMultiple] = useState(false)
  const [active, setActive] = useState('')
  const [expanded, setExpanded] = useState(false)
  const stocks = multiple ? data.stocks.filter(s => s.portfolios > 1) : data.stocks
  const funds = new Map(data.funds.map(f => [f.id, f]))
  const max = Number(data.stocks[0].weight_percent)
  const opened = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = opened.current
    if (!active || !row) return
    const bounds = row.getBoundingClientRect()
    if (bounds.bottom > window.innerHeight - 76 || bounds.top < 116) {
      row.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
  }, [active])
  return <section aria-label="股票分布" className="min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">股票分布 <span className="text-sm font-normal text-theme-muted">{stocks.length} 只</span></h2>
      <div role="group" aria-label="筛选股票" className="flex rounded-xl border border-[var(--card-border)] bg-surface-subtle p-0.5">
        {['全部', '多组合重仓'].map((label, index) => <button key={label} type="button" aria-pressed={multiple === !!index}
          className={cn('min-h-11 rounded-lg px-3 text-sm', multiple === !!index ? 'bg-accent-soft font-semibold text-accent' : 'text-theme-secondary')}
          onClick={() => { setMultiple(!!index); setExpanded(false); setActive('') }}>{label}</button>)}
      </div>
    </div>
    <p className="mb-4 text-sm leading-6 text-theme-secondary">按占持仓总市值的比例排序，展开可查看各基金的贡献。</p>
    <Surface padding="none" className="divide-y divide-[var(--card-border)] tabular-nums">
      {!stocks.length && <p className="p-5 text-sm text-theme-secondary">已覆盖的股票里，未发现多个组合共同重仓的股票。</p>}
      {(expanded ? stocks : stocks.slice(0, 8)).map(stock => {
        const open = active === stock.security
        const id = `source-${stock.security}`
        return <div key={stock.security} className="scroll-mt-32" ref={open ? opened : undefined}>
          <button type="button" className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-4 text-left hover:bg-surface-subtle sm:grid-cols-[minmax(8rem,1.2fr)_minmax(0,2fr)_5rem_5rem_auto] sm:gap-4 sm:px-5"
            aria-expanded={open} aria-controls={id} onClick={() => setActive(open ? '' : stock.security)}>
            <span className="min-w-0"><strong className="block text-sm [overflow-wrap:anywhere] sm:text-base">{stock.name}</strong><small className="block font-mono text-xs text-theme-muted">{stock.security}</small></span>
            <span className="hidden h-2 overflow-hidden rounded-full bg-[var(--card-border)] sm:block" aria-hidden="true">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${max ? 100 * Number(stock.weight_percent) / max : 0}%` }} />
            </span>
            <span className="hidden text-right text-sm text-theme-secondary sm:block">{stock.portfolios} 个组合</span>
            <strong className="text-right">{pct(stock.weight_percent, 3)}</strong>
            <ChevronDown className={cn('size-4 text-theme-secondary', open && 'rotate-180')} aria-hidden="true" />
          </button>
          <div id={id} hidden={!open} className="bg-surface-subtle px-4 py-2 sm:px-5">
            {stock.portfolios < stock.sources.length && <p className="pt-2 text-xs text-theme-secondary">
              {stock.portfolios === 1 && stock.sources.length === 2 ? '两个份额属于同一组合，按各自市值计入。' : '同组合份额分别计入市值，不重复计算组合数量。'}
            </p>}
            {stock.sources.map(s => {
              const fund = funds.get(s.fund)
              return fund && <div key={s.fund} className="flex flex-wrap items-center justify-between gap-x-3 border-b border-[var(--card-border)] py-2 last:border-0">
                <div className="min-w-0"><p className="text-sm font-semibold">{fund.name}</p><Evidence fund={fund} /></div>
                <div className="text-sm"><span className="text-theme-secondary">市值占比 {pct(fund.weight_percent)} × 披露 {pct(s.disclosed_percent)} ≈ </span><strong className="text-accent">{pct(s.contribution_percent, 3)}</strong></div>
              </div>
            })}
          </div>
        </div>
      })}
      {stocks.length > 8 && <button type="button" className="min-h-12 w-full text-sm font-semibold text-accent hover:underline" onClick={() => setExpanded(!expanded)}>{expanded ? '收起列表' : `查看全部 ${stocks.length} 只股票`}</button>}
    </Surface>
  </section>
}

const labels = { unverified: '本期份额关系未核实', 'missing-report': '缺少本期重仓表', pending: '新版本待复核', ready: '已核验' }
function FundList({ data }: { data: Lens }) {
  return <section aria-label="基金披露明细" className="min-w-0">
    <div className="mb-3 flex min-h-12 items-center justify-between gap-2"><h2 className="text-lg font-bold">基金披露明细</h2><span className="text-sm text-theme-secondary">匹配 {data.matched} / {data.funds.length} 个代码</span></div>
    <p className="mb-4 text-sm leading-6 text-theme-secondary">同一组合的 A、C 份额分别计价，共用一份季报。</p>
    <Surface as="ul" padding="none" className="divide-y divide-[var(--card-border)]">
      {data.funds.map(f => <li key={f.id} className="p-4 sm:px-5">
        <div className="flex justify-between gap-2"><strong className="text-sm">{f.name || f.id}</strong><span className="shrink-0 text-sm tabular-nums">市值占比 {pct(f.weight_percent)}</span></div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
          {f.evidence ? <Evidence fund={f} /> : <span className="text-sm text-warning">{labels[f.status]}</span>}
          {f.coverage_percent && <small className="text-xs text-theme-secondary">重仓覆盖 {pct(f.coverage_percent)}</small>}
          {f.status === 'missing-report' && <small className="text-warning">{labels[f.status]}</small>}
        </div>
      </li>)}
    </Surface>
  </section>
}

function Result({ data }: { data: Lens }) {
  if (data.status !== 'ready') {
    const [title, text] = notices[data.status]
    return <div className="space-y-4">
      <EmptyState title={title} description={`${data.status === 'unpriced' ? `已计价 ${data.priced} / ${data.lots} 笔。` : ''}${text}`}
        action={data.status === 'empty' ? <ActionButton href="/holdings?tab=record">录入持仓</ActionButton> : undefined} />
      {!!data.funds.length && <FundList data={data} />}
    </div>
  }
  return <div className="space-y-5 sm:space-y-7">
    <Coverage data={data} />
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]">
      <Distribution data={data} /><FundList data={data} />
    </div>
  </div>
}

const login = authRouteWithReturnTo('/auth/login', '/holdings/lens')
function LensSession({ checking }: { checking: boolean }) {
  // Preserve only the filter across focus checks. Drop all portfolio data,
  // including in-flight results, and reset even the filter on an account change.
  const [period, setPeriod] = useState('')
  return checking ? <p role="status">正在确认账户…</p> : (
    <SWRConfig value={{ provider: () => new Map() }}>
      <Workspace period={period} setPeriod={setPeriod} />
    </SWRConfig>
  )
}

function Workspace({ period, setPeriod }: { period: string; setPeriod: (next: string) => void }) {
  const { data, error, isValidating, mutate } = useSWR<Lens, Error>(`${API_BASE_URL}/api/v1/user/holdings/lens${period ? `?period=${period}` : ''}`, readLens,
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false })
  return <>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-theme-secondary">
      <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-2">
        {data?.nav_date && !error && <span className="w-full sm:w-auto">官方净值日 <strong className="text-theme-primary">{data.nav_date}</strong></span>}
        {!!data?.periods.length && !error && <label className="inline-flex items-center gap-2">持仓报告期
          <select value={data.period} onChange={event => setPeriod(event.target.value)} className="min-h-11 rounded-lg border border-[var(--input-border)] bg-surface px-1 text-theme-primary sm:px-3">
            {data.periods.map(date => <option key={date} value={date}>{date}</option>)}
          </select>
        </label>}
      </div>
      <ActionButton size="sm" disabled={isValidating} onClick={() => { if (error?.message === '所选报告期已不可用' && period) setPeriod(''); else void mutate() }}>
        <RefreshCw aria-hidden="true" size={15} />重新读取
      </ActionButton>
    </div>
    {error ? <div role="alert"><EmptyState title={error instanceof TypeError ? '网络异常，暂时无法读取' : error.message}
      action={error.message === '登录已失效' ? <ActionButton href={login}>去登录</ActionButton> : undefined} /></div>
      : !data || isValidating ? <p role="status">正在核对官方净值与季报…</p> : <Result key={data.period} data={data} />}
  </>
}

export function PortfolioLens() {
  const { user, isLoading, error, checking, mutate } = useAnalysisSession()
  return <>
    <div className="flex items-center justify-between gap-2">
      <ActionButton href="/holdings" variant="ghost" size="sm" className="-ml-2"><ArrowLeft size={16} />返回持仓</ActionButton>
      <span className="flex items-center gap-2 text-xs text-theme-secondary"><ScanEye aria-hidden="true" size={16} />持仓分析 · 试用版</span>
    </div>
    <PageHeading title="基金透视镜" className="mt-2 mb-3"
      description="用当前持仓市值和季报重仓权重估算股票分布。切换季报不是回看历史账户，也不代表实时持仓。" />
    {isLoading ? <p role="status">正在确认账户…</p>
      : error ? <EmptyState title="暂时无法确认账户" action={<ActionButton onClick={() => void mutate()}>重试</ActionButton>} />
        : !user?.id ? <EmptyState title="登录后查看基金透视镜" icon={<Layers3 />} action={<ActionButton href={login}>去登录</ActionButton>} />
          : <LensSession key={user.id} checking={checking} />}
  </>
}
