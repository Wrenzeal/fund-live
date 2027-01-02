'use client'

import { useState } from 'react'
import { Grid2X2, Search, X } from 'lucide-react'
import { FundSearch } from '@/components/fund-search'
import { ActionButton } from '@/components/ui/action-button'
import { PageHeading } from '@/components/ui/page-heading'
import { Surface } from '@/components/ui/surface'
import { useAnalysisSession } from '@/hooks/use-analysis-session'
import { useGuestWatchlist } from '@/hooks/use-guest-watchlist'
import type { WatchlistGroup } from '@/hooks/use-user-portfolio'
import { API_BASE_URL } from '@/lib/api-base-url'
import { Comparison, type MatrixResult } from './result'
import example from './example.json'

async function request<T>(endpoint: string, body?: object): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/api/v1/${endpoint}`, {
    cache: 'no-store', credentials: 'include',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const result = await response.json().catch(() => null)
  if (response.status === 401) throw new Error('登录已失效，请重新登录。')
  if (!response.ok || !result?.success || !result?.data) {
    throw new Error(body ? '当前无法读取核验档案，请稍后重试。也可以先查看季报示例。' : '暂时无法读取基金列表。')
  }
  return result.data
}

function Selection({ account }: { account: boolean }) {
  const [codes, setCodes] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<MatrixResult>()
  const [replay, setReplay] = useState(false)
  const { read } = useGuestWatchlist()

  function replace(next: string[]) {
    setCodes(next)
    setResult(undefined)
    setReplay(false)
    setMessage('')
  }
  function append(ids: string[]) {
    const next = [...new Set([...codes, ...ids.filter(id => /^\d{6}$/.test(id))])]
    if (next.length === codes.length) return setMessage(ids.length ? '这些基金已在列表中。' : '没有可添加的基金。')
    replace(next.slice(0, 12))
    if (next.length > 12) setMessage('最多选择 12 只，已保留前 12 只。可移除后重新添加。')
  }
  async function run(task: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await task() } catch (error) {
      setMessage(error instanceof Error && !(error instanceof TypeError) ? error.message : '读取失败，请检查网络后重试。')
    } finally { setBusy(false) }
  }
  function compare(period?: string) {
    setReplay(false)
    setResult(undefined)
    void run(async () => {
      const data = await request<MatrixResult>('disclosures/matrix', { codes, period })
      if (!data.nodes?.length || !Array.isArray(data.pairs) || !data.periods?.includes(data.period)) throw new Error('档案不完整，请重新读取。')
      setResult(data)
    })
  }
  function importCodes(holdings: boolean) {
    void run(async () => {
      if (!account) return append(read().map(f => f.id))
      if (holdings) return append(await request<string[]>('user/holdings/codes'))
      const groups = await request<WatchlistGroup[]>('user/watchlist/groups')
      append(groups.flatMap(g => (g.funds || []).map(f => f.fund_id)))
    })
  }
  const data = replay ? example : result
  return <>
    <fieldset disabled={busy} className="min-w-0">
      <Surface className="flex flex-wrap items-center gap-2" padding="sm">
        <div className="min-w-0 grow basis-44">
          <FundSearch variant="custom" ariaLabel="添加对比基金" className="min-h-11 justify-center gap-2 rounded-lg border border-[var(--input-border)] px-3 text-sm hover:text-accent" onSelect={id => append([id])}>
            <Search size={16} aria-hidden="true" />搜索基金名称或代码
          </FundSearch>
        </div>
        <ActionButton size="sm" onClick={() => importCodes(false)}>{account ? '从自选添加' : '从本机自选添加'}</ActionButton>
        {account && <ActionButton size="sm" onClick={() => importCodes(true)}>从持仓添加</ActionButton>}
        <ActionButton size="sm" variant="ghost" onClick={() => { setReplay(!replay); setMessage('') }}>{replay ? '退出示例' : '查看季报示例'}</ActionButton>
        <ActionButton variant="primary" disabled={codes.length < 2} onClick={() => compare()}>开始对比</ActionButton>
        {codes.length > 0 && <div className="flex w-full flex-wrap items-center gap-2 border-t border-[var(--card-border)] pt-3">
          {codes.map(code => <button key={code} className="flex min-h-11 items-center gap-2 rounded-lg bg-surface-subtle px-3 font-mono text-sm" aria-label={`移除 ${code}`} onClick={() => replace(codes.filter(c => c !== code))}>{code}<X size={14} /></button>)}
          <ActionButton size="sm" variant="ghost" onClick={() => replace([])}>清空 · {codes.length}/12</ActionButton>
        </div>}
      </Surface>
    </fieldset>
    {message && <p role="alert" className="mt-4 text-sm text-warning">{message}</p>}
    {busy && <p role="status" className="mt-4 text-sm">正在读取…</p>}
    {!data && !busy && <div className="mt-6 grid items-center gap-5 rounded-2xl bg-surface-subtle p-6 sm:grid-cols-[1fr_0.9fr] sm:p-10">
      <div><h2 className="text-xl font-semibold">不同基金，可能持有同一批股票。</h2>
        <p className="mt-3 max-w-md text-sm leading-6 text-theme-secondary">添加 2 至 12 个代码，再点「开始对比」。只比较已核验的同季重仓股，同一组合的不同份额会合并。当前仅覆盖少量季报。</p>
        <button className="mt-3 min-h-11 text-sm font-semibold text-accent hover:underline" onClick={() => setReplay(true)}>用 6 个基金代码试一试 →</button>
      </div>
      <svg viewBox="0 0 400 156" aria-hidden="true" className="mx-auto w-full max-w-96" fill="none" strokeWidth="23" strokeLinecap="round">
        <path d="M22 31H99C190 31 202 125 295 125H378" stroke="var(--accent-secondary)" />
        <path d="M22 78H378" stroke="var(--accent-primary)" strokeDasharray="2 30" />
        <path d="M22 125H99C190 125 202 31 295 31H378" stroke="var(--accent-primary)" />
      </svg>
    </div>}
    {data && <Comparison key={replay ? 'sample' : data.period} data={data} replay={replay} onPeriod={compare} />}
  </>
}

export function Matrix() {
  const { user, isLoading, error, checking } = useAnalysisSession()
  return <>
    <PageHeading title="多基金撞衫图" eyebrow="FundLive · 季报对比" eyebrowIcon={Grid2X2} description="看哪些基金买了相同的股票，哪些只是行业相似。对比不需要金额，也不会修改持仓或自选。" />
    {isLoading ? <p role="status">正在加载…</p> : <div hidden={checking && !!user}>
      <Selection key={error ? 'offline' : user?.id || 'guest'} account={!!user && !error} />
    </div>}
  </>
}
