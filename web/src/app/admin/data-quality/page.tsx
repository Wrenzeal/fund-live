'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowUpRight, Database, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import useSWR, { SWRConfig } from 'swr'
import { AppTopBar } from '@/components/app-top-bar'
import { SiteFooter } from '@/components/site-footer'
import { ActionButton } from '@/components/ui/action-button'
import { Disclosure } from '@/components/ui/disclosure'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeading } from '@/components/ui/page-heading'
import { StatusBanner } from '@/components/ui/status-banner'
import { Surface } from '@/components/ui/surface'
import { useCurrentUser } from '@/hooks/use-auth'
import { API_BASE_URL } from '@/lib/api-base-url'
import { authRouteWithReturnTo } from '@/lib/auth-return-to'
import { formatObservationDate } from '@/lib/fund-observation'
import { cn } from '@/lib/utils'

const statusLabels = { late: '净值延迟', unrecorded: '未收录', current: '已达参考日' }
const catalogLabels = { ok: '目录同步正常', late: '目录同步延迟', unknown: '目录同步未知' }
const filters = [
  ['all', '全部可搜索基金', 'active_count'],
  ['suspect', '有疑点', 'suspect_count'],
  ['late', statusLabels.late, 'late_count'],
  ['unrecorded', statusLabels.unrecorded, 'unrecorded_count'],
  ['current', statusLabels.current, 'current_count'],
] as const

type Filter = typeof filters[number][0]
interface FundRow {
  fund_id: string
  name: string
  latest_nav_date: string
  status: keyof typeof statusLabels
  suspect_count: number
  last_suspect_date: string
}

interface ActivityDay {
  since: string
  searches: number
  empty: number
  failed: number
  watchlist: number
  holdings: number
}

interface Snapshot {
  activity?: ActivityDay[]
  checked_at: string
  expected_nav_date: string
  history_from: string
  catalog_synced_at: string | null
  catalog_status: keyof typeof catalogLabels
  catalog_count: number
  active_count: number
  current_count: number
  late_count: number
  unrecorded_count: number
  suspect_count: number
  stale: boolean
  items: FundRow[]
  page: number
  page_size: number
  total: number
}

async function readSnapshot(url: string): Promise<Snapshot> {
  const response = await fetch(url, { credentials: 'include', cache: 'no-store' })
  if (response.status === 401) throw new Error('登录已失效，请重新登录。')
  if (response.status === 403) throw new Error('当前账户无权读取巡检快照。')
  if (response.status === 503) throw new Error('巡检快照暂不可用，请稍后重试。')
  if (!response.ok) throw new Error(`读取快照失败（${response.status}）。`)
  const result = await response.json().catch(() => null)
  if (!result?.success || !Array.isArray(result.data?.items)) throw new Error('未能读取有效的巡检快照。')
  return result.data
}

function SnapshotHeader({ data, busy, refresh }: { data: Snapshot; busy: boolean; refresh: () => void }) {
  const hasBatch = data.catalog_status !== 'unknown' && data.catalog_synced_at && data.catalog_count >= 20000
  const catalogStatus = hasBatch ? data.catalog_status : 'unknown'
  return (
    <div className="space-y-4">
      <PageHeading
        eyebrow="管理员 · 只读" eyebrowIcon={ShieldCheck} title="数据质量"
        description="系统每 30 分钟巡检一次。重新读取只会获取已有快照，不会触发巡检。"
        className="mb-4"
        action={
          <ActionButton disabled={busy} onClick={refresh}>
            <RefreshCw aria-hidden="true" className={cn('size-4', busy && 'motion-safe:animate-spin')} />重新读取快照
          </ActionButton>
        }
      />
      {data.stale && <StatusBanner tone="warning">当前显示旧快照，数据可能已过期。请以快照中的巡检时间为准。</StatusBanner>}
      <Surface as="section" aria-label="巡检信息" padding="sm" className="flex flex-wrap gap-x-5 gap-y-4 text-sm tabular-nums sm:gap-x-12 sm:px-6">
        <div>
          <h2 className="text-theme-secondary">巡检时间（北京）</h2>
          <time className="mt-1 block text-base font-semibold" dateTime={data.checked_at}>{formatObservationDate(data.checked_at, true)}</time>
        </div>
        <div>
          <h2 className="text-theme-secondary">净值参考日</h2>
          <time className="mt-1 block text-base font-semibold">{data.expected_nav_date}</time>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 md:ml-auto">
          <h2 className={cn('flex items-center gap-2 font-medium', catalogStatus === 'ok' ? 'text-accent' : 'text-warning')}>
            <Database aria-hidden="true" className="size-4" />{catalogLabels[catalogStatus]}
          </h2>
          {hasBatch && data.catalog_synced_at ? (
            <div>
              <p className="text-xs text-theme-secondary">推断写入时间（北京） · {data.catalog_count.toLocaleString('zh-CN')} 条记录</p>
              <time className="mt-1 block font-medium" dateTime={data.catalog_synced_at}>{formatObservationDate(data.catalog_synced_at, true)}</time>
            </div>
          ) : <p className="text-theme-secondary">未识别到至少 2 万条的目录写入批次</p>}
        </div>
      </Surface>
    </div>
  )
}

function ActivitySummary({ days }: { days: ActivityDay[] }) {
  return (
    <Disclosure summary="接口使用统计 · 近 7 天">
      <p className="mb-3 text-sm leading-6 text-theme-secondary">
        按北京时间分日，首列为统计起点。仅计当前实例启动后的请求，重启清零，未采样日期不展示。重试、测试和自动请求可能计入，不代表用户人数或转化率。
      </p>
      <ul aria-label="每日请求统计" className="divide-y divide-[var(--card-border)] text-sm tabular-nums">
        {days.map(day => (
          <li key={day.since} className="grid grid-cols-2 gap-3 py-3 sm:grid-cols-4 lg:grid-cols-5">
            <time dateTime={day.since} className="col-span-2 font-semibold sm:col-span-4 lg:col-span-1 lg:self-center">{formatObservationDate(day.since, true)}</time>
            <div><p className="text-theme-secondary">无结果 / 成功搜索</p>
              {day.searches ? `${day.empty} / ${day.searches} · ${(100 * day.empty / day.searches).toFixed(1)}%` : '暂无成功搜索'}
            </div>
            <div><p className="text-theme-secondary">搜索失败（5xx）</p>{day.failed} 次</div>
            <div><p className="text-theme-secondary">账户加自选成功</p>{day.watchlist} 次</div>
            <div><p className="text-theme-secondary">持仓录入请求成功</p>{day.holdings} 次</div>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs leading-5 text-theme-secondary">不含本机收藏。批量录入按一次请求计，接口成功不代表每笔交易已确认。</p>
    </Disclosure>
  )
}

const rowGrid = 'grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_7rem_7rem_5rem_7rem] md:px-6 lg:gap-x-8'

function FundList({ items }: { items: FundRow[] }) {
  return (
    <div className="text-sm tabular-nums">
      <div aria-hidden="true" className={cn(rowGrid, 'hidden bg-[var(--surface-subtle)] text-theme-secondary md:grid')}>
        <span>基金名称 / 代码</span><span>本地净值日</span><span>净值状态</span><span>疑点记录</span><span>最近疑点日</span>
      </div>
      <ul aria-label="基金明细" className="divide-y divide-[var(--card-border)]">
        {items.map(item => (
          <li key={item.fund_id} className={cn(rowGrid, 'hover:bg-[var(--surface-subtle)]')}>
            <Link href={`/fund/${encodeURIComponent(item.fund_id)}`} prefetch={false}
              className="col-span-2 flex min-h-11 min-w-0 items-center gap-2 font-medium hover:text-accent md:col-span-1">
              <span className="min-w-0">
                <span className="block [overflow-wrap:anywhere]">{item.name || '名称未提供'}</span>
                <span className="block font-mono text-xs text-theme-secondary">{item.fund_id}</span>
              </span>
              <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 text-accent" />
              <span className="sr-only">查看基金详情</span>
            </Link>
            <div><span className="block text-xs text-theme-secondary md:sr-only">本地净值日</span>{item.latest_nav_date || '—'}</div>
            <div className={cn(item.status === 'late' ? 'text-warning' : item.status === 'current' ? 'text-accent' : 'text-theme-secondary')}>
              <span className="block text-xs text-theme-secondary md:sr-only">净值状态</span>{statusLabels[item.status]}
            </div>
            <div className={item.suspect_count ? 'font-medium text-warning' : 'text-theme-secondary'}>
              <span className="block text-xs font-normal text-theme-secondary md:sr-only">疑点记录</span>{item.suspect_count} 条
            </div>
            <div><span className="block text-xs text-theme-secondary md:sr-only">最近疑点日</span><span>{item.last_suspect_date || '—'}</span></div>
          </li>
        ))}
      </ul>
    </div>
  )
}

const initialQuery = { filter: 'all' as Filter, q: '', page: 1 }

function QualityWorkspace({ checkAccess }: { checkAccess: () => Promise<boolean> }) {
  const [draft, setDraft] = useState('')
  const [query, setQuery] = useState(initialQuery)
  const params = new URLSearchParams({ ...query, page: String(query.page) })
  const { data, error, isLoading, isValidating, mutate } = useSWR<Snapshot, Error>(
    `${API_BASE_URL}/api/v1/admin/data-quality?${params}`, readSnapshot,
    { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, keepPreviousData: true },
  )

  if (error) return (
    <div role="alert">
      <StatusBanner tone="warning" action={
        <ActionButton size="sm" disabled={isValidating} onClick={async () => {
          if (await checkAccess()) await mutate()
        }}>重试</ActionButton>
      }>{error instanceof TypeError ? '网络异常，无法读取巡检快照。' : error.message}</StatusBanner>
    </div>
  )
  if (!data) return <p role="status">正在读取巡检快照…</p>

  const pages = Math.max(1, Math.ceil(data.total / data.page_size))
  function reset() {
    setDraft('')
    setQuery(initialQuery)
  }
  return (
    <div className="space-y-5 text-theme-primary">
      <SnapshotHeader data={data} busy={isValidating} refresh={() => void mutate()} />
      <section aria-label="全量统计与筛选" className="space-y-2">
        <p className="text-sm text-theme-secondary">全量统计 · 点击筛选基金。疑点可与任一净值状态重叠，不代表数据有误。</p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {filters.map(([filter, label, count]) => (
            <button key={filter} type="button" aria-pressed={filter === query.filter}
              onClick={() => setQuery({ ...query, filter, page: 1 })}
              className={cn('rounded-xl border px-3 py-3 text-left transition-colors hover:border-[var(--accent-primary)] lg:px-5',
                filter === 'all' && 'col-span-2 flex items-center justify-between md:col-span-1 md:block',
                filter === query.filter ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-accent' : 'border-[var(--card-border)] bg-[var(--card-bg)] text-theme-secondary')}>
              <span className="block text-sm">{label}</span>
              <span className={cn('block text-2xl font-semibold tabular-nums lg:text-3xl', filter !== query.filter && 'text-theme-primary')}>{data[count].toLocaleString('zh-CN')}</span>
            </button>
          ))}
        </div>
      </section>
      {!!data.activity?.length && <ActivitySummary days={data.activity} />}
      <Disclosure summary="巡检口径与数据范围">
        <div className="space-y-2 text-sm leading-6 text-theme-secondary">
          <p>净值延迟指本地最新净值日早于参考日，QDII 等基金可能有不同的披露节奏。未收录仅表示本地没有可用净值记录，不代表上游失败。</p>
          <p>近 180 个自然日（自 {data.history_from} 起）检查非 A 股交易日、未来日期或无效净值。疑点仅供复核，全量统计按基金计数，明细按记录计数。</p>
          <p>目录同步时间由最近一次写入至少 2 万条的目录批次推断，超过 36 小时记为延迟。批次记录数不等于全部可搜索基金数。</p>
        </div>
      </Disclosure>
      <Surface as="section" aria-label="巡检结果" padding="none">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--card-border)] p-4 md:px-6">
          <div>
            <h2 className="font-semibold" aria-live="polite">基金明细 {!isLoading && `· ${data.total.toLocaleString('zh-CN')} 只`}</h2>
            <p className="mt-1 text-xs leading-5 text-theme-secondary">每页 {data.page_size} 只 · 疑点优先，其次为净值延迟、未收录、已达参考日</p>
          </div>
          <form role="search" aria-label="搜索巡检结果" className="flex w-full min-w-0 flex-wrap items-center gap-2 lg:w-auto" onSubmit={event => {
            event.preventDefault()
            setQuery({ ...query, q: draft.trim(), page: 1 })
          }}>
            <input type="search" aria-label="基金名称或代码" maxLength={100} placeholder="基金名称或代码" value={draft} onChange={event => setDraft(event.target.value)}
              className="min-h-11 min-w-36 flex-1 rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-base placeholder:text-theme-secondary sm:min-w-60 sm:text-sm" />
            <ActionButton variant="primary" type="submit" size="sm"><Search aria-hidden="true" className="size-4" />搜索</ActionButton>
            {(query.q || query.filter !== 'all') && <ActionButton variant="ghost" type="button" size="sm" onClick={reset}>清除筛选</ActionButton>}
          </form>
        </div>
        {isLoading ? <p role="status" className="p-6 text-theme-secondary">正在读取基金明细…</p>
          : data.items.length ? <FundList items={data.items} />
            : <p role="status" className="p-8 text-center text-theme-secondary">没有匹配的基金</p>}
        {!isLoading && (
          <nav aria-label="基金分页" className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--card-border)] p-3 text-sm md:px-6">
            <ActionButton size="sm" disabled={data.page <= 1} onClick={() => setQuery({ ...query, page: data.page - 1 })}>上一页</ActionButton>
            <span className="tabular-nums text-theme-secondary">{data.page} / {pages} 页</span>
            <ActionButton size="sm" disabled={data.page >= pages} onClick={() => setQuery({ ...query, page: data.page + 1 })}>下一页</ActionButton>
          </nav>
        )}
      </Surface>
    </div>
  )
}

function AdminGate() {
  const { user, isLoading, error, mutate } = useCurrentUser()
  const [checking, setChecking] = useState(false)

  // useCurrentUser disables automatic focus checks. Reconfirm identity after a tab switch.
  useEffect(() => {
    function recheck() {
      setChecking(true)
      void mutate().catch(() => undefined).finally(() => setChecking(false))
    }
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [mutate])

  if (isLoading) return <p role="status">正在确认账户权限…</p>
  if (error) return <StatusBanner tone="warning" action={<ActionButton onClick={() => void mutate()}>重试</ActionButton>}>无法确认账户权限</StatusBanner>
  if (!user) return <EmptyState title="请先登录管理员账户" action={<ActionButton href={authRouteWithReturnTo('/auth/login', '/admin/data-quality')}>登录</ActionButton>} />
  if (!user.id || user.is_admin !== true) return <EmptyState title="仅管理员可查看数据质量" action={<ActionButton onClick={() => void mutate()}>重试</ActionButton>} />

  // Drop the query, all cached pages and any late responses together when the account changes.
  return (
    <div className={checking ? 'invisible' : undefined} aria-busy={checking}>
      <SWRConfig key={user.id} value={{ provider: () => new Map() }}>
        <QualityWorkspace checkAccess={async () => {
          const session = await mutate()
          return session?.user?.id === user.id && session.user.is_admin
        }} />
      </SWRConfig>
    </div>
  )
}

export default function DataQualityPage() {
  return (
    <div className="min-h-[100dvh]">
      <AppTopBar />
      <main id="main-content" className="mx-auto w-full max-w-7xl px-3 py-5 sm:px-5 sm:py-7 xl:px-8">
        <AdminGate />
      </main>
      <SiteFooter compact />
    </div>
  )
}
