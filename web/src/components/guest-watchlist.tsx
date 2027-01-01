'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Check, MonitorSmartphone, Search, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/action-button'
import { StatusBanner } from '@/components/ui/status-banner'
import { Surface } from '@/components/ui/surface'
import { WatchlistFundCard } from '@/components/watchlist-fund-card'
import { useFundSearch } from '@/hooks/use-fund-data'
import { useGuestWatchlist, type GuestFund } from '@/hooks/use-guest-watchlist'
import { watchlistCodes, type useWatchlistWorkspace } from '@/hooks/use-user-portfolio'
import { cn } from '@/lib/utils'

type Portfolio = ReturnType<typeof useWatchlistWorkspace>
type LocalList = ReturnType<typeof useGuestWatchlist>
const fieldClass = 'min-h-11 w-full min-w-0 rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2 text-base text-theme-primary placeholder:text-theme-secondary sm:text-sm'

export function WatchlistSearch({ saved, onAdd, local = false }: {
  saved?: string[]
  onAdd: (fund: GuestFund) => void
  local?: boolean
}) {
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const { results, isQueryReady, isLoading, isError } = useFundSearch(query)
  const input = useRef<HTMLInputElement>(null)

  function choose(fund: GuestFund) {
    try {
      onAdd({ id: fund.id, name: fund.name })
      if (local) {
        setQuery('')
        setError('')
        input.current?.focus()
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '添加失败，请重试。')
    }
  }

  return (
    <div className="min-w-0 text-sm text-theme-secondary">
      <label className="block">
        <span className={local ? 'sr-only' : 'mb-2 block'}>{local ? '搜索基金加入本机自选' : '搜索基金'}</span>
        <span className="relative block">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input ref={input} type="search" placeholder={local ? '输入基金代码或名称，加入本机自选' : '搜索基金代码或名称'}
            className={cn(fieldClass, 'pl-10')} value={query} onChange={event => { setQuery(event.target.value); setError('') }} />
        </span>
      </label>
      {error && <p role="alert" className="mt-2 text-warning">{error}</p>}
      {isQueryReady && <div role="region" aria-label="基金搜索结果" className="mt-2 divide-y divide-[var(--card-border)]">
        {isLoading ? <p role="status">正在搜索基金…</p> : isError ? <p role="alert" className="text-warning">搜索失败，请稍后重试。</p>
          : !results.length ? <p role="status">暂无匹配基金。</p> : results.slice(0, 5).map(fund => {
            const added = saved?.includes(fund.id)
            return <button key={fund.id} type="button" disabled={!saved || added} onClick={() => choose(fund)}
              className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left enabled:hover:bg-[var(--input-bg)]">
              <span className="min-w-0 [overflow-wrap:anywhere]"><span className="block font-medium text-theme-primary">{fund.name}</span><span className="font-mono text-xs">{fund.id}</span></span>
              <span className={cn('shrink-0', saved && !added && 'font-medium text-accent')}>{!saved ? '请先选组' : added ? '已添加' : local ? '加入自选' : '加入分组'}</span>
            </button>
          })}
      </div>}
    </div>
  )
}

function LocalDialog({ title, busy = false, cancel, children }: {
  title: string
  busy?: boolean
  cancel: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = ref.current
    node?.showModal()
    return () => node?.close()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby="local-dialog-title" aria-busy={busy}
      onCancel={event => { event.preventDefault(); if (!busy) cancel() }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg space-y-4 overflow-y-auto overscroll-contain rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 text-sm leading-6 text-theme-secondary backdrop:bg-overlay/70 sm:p-6">
      <h2 id="local-dialog-title" className="text-xl font-semibold text-theme-primary">{title}</h2>
      {children}
    </dialog>
  )
}

export function GuestWatchlist() {
  const local = useGuestWatchlist()
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState('')
  if (!local.ready) return <p role="status">正在读取本机自选…</p>

  function clear() {
    try {
      local.clear()
      setClearing(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '清空失败，请重试。')
    }
  }

  return (
    <div className="space-y-4">
      <Surface padding="none" className="p-3 sm:p-4">
        <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:gap-6">
          {local.error ? <p role="alert" className="self-center text-sm text-warning">{local.error}</p>
            : <WatchlistSearch local saved={local.funds.map(fund => fund.id)} onAdd={local.add} />}
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-theme-secondary sm:gap-4">
            <span className="inline-flex items-center gap-2"><MonitorSmartphone aria-hidden="true" className="h-4 w-4" />仅此浏览器可见</span>
            <ActionButton href="/auth/login?returnTo=%2Fwatchlist" variant="primary" size="sm">登录后合并<ArrowRight aria-hidden="true" className="h-4 w-4" /></ActionButton>
          </div>
        </div>
      </Surface>
      <section aria-label="本机列表">
        <div className="mb-3 flex min-h-11 items-center justify-between gap-2 border-b border-[var(--card-border)]">
          <h2 className="font-semibold text-theme-primary">关注列表{!local.error && <span className="ml-2 text-sm font-normal text-theme-secondary tabular-nums">{local.funds.length} 只</span>}</h2>
          {local.canClear && <ActionButton variant="ghost" size="sm" onClick={() => { setError(''); setClearing(true) }}>
            <Trash2 aria-hidden="true" className="h-4 w-4" />清空本机自选
          </ActionButton>}
        </div>
        {!!local.funds.length && <div className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {local.funds.map(fund => <WatchlistFundCard key={fund.id} fundId={fund.id} savedName={fund.name} onRemove={() => local.remove(fund.id)} />)}
        </div>}
        {!local.error && !local.funds.length && <Surface tone="dashed" className="text-sm leading-6 text-theme-secondary">
          <p className="mb-1 text-base font-semibold text-theme-primary">还没有本机自选</p>
          搜索并添加第一只基金，即可查看估算走势。清除浏览器数据会移除本机自选。
          <ActionButton variant="ghost" className="px-2 text-accent" href="/auth/register?returnTo=%2Fwatchlist">去注册</ActionButton>
        </Surface>}
      </section>
      {clearing && <LocalDialog title="清空本机自选？" cancel={() => setClearing(false)}>
        <p>将删除此浏览器中的全部本机自选，无法恢复。账户自选和持仓不受影响。</p>
        {error && <p role="alert" className="text-warning">{error}</p>}
        <div className="flex justify-end gap-2">
          <ActionButton onClick={() => setClearing(false)}>取消</ActionButton>
          <ActionButton className="border-danger text-danger hover:border-danger hover:bg-danger-soft" onClick={clear}>确认清空</ActionButton>
        </div>
      </LocalDialog>}
    </div>
  )
}

export function GuestWatchlistMerge({ portfolio }: { portfolio: Portfolio }) {
  const local = useGuestWatchlist()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState('')
  return (
    <>
      {local.error && <StatusBanner tone="warning" className="mb-4"><span role="alert">{local.error}</span></StatusBanner>}
      {notice && <StatusBanner tone="success" className="mb-4" onDismiss={() => setNotice('')}><span role="status">{notice}</span></StatusBanner>}
      {!!local.funds.length && <Surface padding="none" className="mb-4 flex flex-wrap items-center justify-between gap-2 border-accent/30 px-3 py-2 sm:px-4">
        <p className="flex items-center gap-2 text-sm font-medium text-theme-primary">
          <MonitorSmartphone aria-hidden="true" className="h-4 w-4 text-accent" />本机自选 {local.funds.length} 只
          <span className="hidden font-normal text-theme-secondary sm:inline">确认后才会合并到账户</span>
        </p>
        <ActionButton size="sm" disabled={!!portfolio.groupsError} onClick={() => { setNotice(''); setOpen(true) }}>
          预览合并<ArrowRight aria-hidden="true" className="h-4 w-4" />
        </ActionButton>
      </Surface>}
      {open && <MergeDialog local={local} portfolio={portfolio} cancel={() => setOpen(false)}
        finish={message => { setNotice(message); setOpen(false) }} />}
    </>
  )
}

function MergeDialog({ local, portfolio, cancel, finish }: {
  local: LocalList
  portfolio: Portfolio
  cancel: () => void
  finish: (message: string) => void
}) {
  const groups = portfolio.watchlistGroups
  // Freeze the preview. A storage event must not silently expand the confirmed batch.
  const [items, setItems] = useState(() => {
    const known = watchlistCodes(groups)
    return local.funds.map(fund => ({ ...fund, existing: known.has(fund.id) }))
  })
  const [target, setTarget] = useState(groups[0]?.id ?? '')
  const [name, setName] = useState('本机自选')
  const [pending, setPending] = useState(false)
  const lock = useRef(false)
  const [error, setError] = useState('')
  const [total] = useState(items.length)
  const [added, setAdded] = useState(0)
  const [retry, setRetry] = useState(false)
  const existing = items.filter(item => item.existing).length
  const adding = items.length - existing
  const targetMissing = groups.length ? !groups.some(group => group.id === target) : !name.trim()

  async function confirm() {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError('')
    try {
      const current = new Set(local.read().map(fund => fund.id))
      if (items.some(item => !current.has(item.id))) throw new Error('本机自选已变化，请取消后重新预览。')
      const result = await portfolio.mergeWatchlist(items, target, name)
      setTarget(result.groupID)
      const failed = new Set(result.failed)
      const done = items.filter(item => !failed.has(item.id))
      const addedCount = added + result.added
      setAdded(addedCount)
      setRetry(true)
      try {
        local.removeMany(done.map(item => item.id))
      } catch (cause) {
        // Don't submit successful rows again, even if local storage rejected cleanup.
        setItems(items.map(item => ({ ...item, existing: !failed.has(item.id) })))
        throw new Error(`账户已确认 ${done.length} 只，本机清理失败。${cause instanceof Error ? cause.message : ''}${failed.size ? ` 未合并：${result.failed.join('、')}` : ''}`)
      }
      if (failed.size) {
        setItems(items.filter(item => failed.has(item.id)))
        setError(`未确认 ${failed.size} 只，已保留在本机：${result.failed.join('、')}。重试时会先核对账户。`)
      } else {
        finish(`合并完成：新增 ${addedCount} 只，已在账户 ${total - addedCount} 只。`)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '合并未完成，请重试。')
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <LocalDialog title="合并本机自选" busy={pending} cancel={cancel}>
      <div>
        <p className="font-medium text-theme-primary">{retry ? '待' : ''}新增 {adding} 只 · 已在账户 {existing} 只</p>
        <p>按代码跨组去重，不移动已有基金，不改持仓。确认后从本机移除已在账户和新增成功的基金，失败项保留。</p>
        {retry && <p className="mt-1 font-medium text-theme-primary">已新增 {added} 只，关闭不会撤销已完成的操作。</p>}
      </div>
      {!!adding && (groups.length ? (
        <label className="block">目标分组
          <select className={cn(fieldClass, 'mt-1')} value={target} disabled={pending} onChange={event => setTarget(event.target.value)}>
            {targetMissing && <option value="">请选择分组</option>}
            {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </label>
      ) : (
        <label className="block">新分组名称
          <input className={cn(fieldClass, 'mt-1')} value={name} disabled={pending} onChange={event => setName(event.target.value)} />
          确认合并时将创建此分组。
        </label>
      ))}
      <ul className="max-h-[32dvh] divide-y divide-[var(--card-border)] overflow-y-auto rounded-lg bg-[var(--input-bg)] px-3">
        {items.map(item => <li key={item.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0 [overflow-wrap:anywhere]"><span className="block text-theme-primary">{item.name}</span><span className="font-mono text-xs">{item.id}</span></span>
          {item.existing ? <span className="inline-flex shrink-0 items-center gap-1"><Check aria-hidden="true" className="h-4 w-4" />跳过</span> : <span className="shrink-0 text-accent">新增</span>}
        </li>)}
      </ul>
      {error && <p role="alert" className="text-warning [overflow-wrap:anywhere]">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <ActionButton disabled={pending} onClick={cancel}>{retry ? '关闭' : '取消'}</ActionButton>
        <ActionButton variant="primary" disabled={pending || (!!adding && targetMissing)}
          onClick={() => void confirm()}>
          {pending ? '合并中…' : retry ? adding ? '重试失败项' : '重试本机清理' : '确认合并'}
        </ActionButton>
      </div>
    </LocalDialog>
  )
}
