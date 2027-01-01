'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { ArrowUpRight, Bookmark, BookmarkCheck, Check, Link2, RefreshCw } from 'lucide-react'
import { useCurrentUser } from '@/hooks/use-auth'
import { useGuestWatchlist } from '@/hooks/use-guest-watchlist'
import { useWatchlistWorkspace } from '@/hooks/use-user-portfolio'
import { ActionButton } from '@/components/ui/action-button'
import { cn } from '@/lib/utils'

type Identity = { id: string; name: string }

function FundWatch({ id, name }: Identity) {
  const { user, isLoading, error } = useCurrentUser()
  const guest = useGuestWatchlist()
  const { watchlistGroups, groupsError, isWatchlistLoading, mergeWatchlist } = useWatchlistWorkspace(user?.id ?? null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [message, setMessage] = useState('')
  const saved = guest.funds.some(fund => fund.id === id)
  if (isLoading || isWatchlistLoading) return <span className="text-sm text-theme-muted">读取自选…</span>
  if (error || groupsError) return <Link href="/watchlist" className="inline-flex min-h-11 items-center text-sm text-accent">前往自选重试</Link>
  if (user && watchlistGroups.some(group => group.funds.some(item => item.fund_id === id))) {
    return <ActionButton href="/watchlist" variant="subtle"><BookmarkCheck size={17} aria-hidden="true" />已在自选</ActionButton>
  }
  if (!user) return <>
    <ActionButton variant={saved ? 'subtle' : 'primary'} disabled={!guest.ready || (!name && !saved)}
      aria-label={saved ? '移出本机自选' : '加入本机自选'} aria-pressed={saved} onClick={() => {
        try {
          if (saved) guest.remove(id)
          else guest.add({ id, name })
          setMessage('')
        } catch (cause) { setMessage(cause instanceof Error ? cause.message : '本机自选保存失败') }
      }}>
      {saved ? <BookmarkCheck size={17} aria-hidden="true" /> : <Bookmark size={17} aria-hidden="true" />}
      {saved ? '已加本机自选' : '加入本机自选'}
    </ActionButton>
    {message && <p role="alert" className="max-w-xs text-sm text-warning">{message}</p>}
  </>
  if (!editing) return <ActionButton variant="primary" disabled={!name} onClick={() => setEditing(true)}><Bookmark size={17} aria-hidden="true" />加入自选</ActionButton>
  return <form className="flex min-w-0 flex-wrap items-center gap-2 text-sm" onSubmit={async event => {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    const group = String(new FormData(event.currentTarget).get('group') || '')
    setBusy(true)
    setMessage('')
    try {
      const result = await mergeWatchlist([{ id, existing: false }], group, '我的自选')
      if (result.failed.length) setMessage('添加未确认，请重试。')
      else setEditing(false)
    } catch { setMessage('未能更新自选，请核对分组后重试。') }
    finally { submitting.current = false; setBusy(false) }
  }}>
    {watchlistGroups.length ? <select className="min-h-11 max-w-40 rounded-lg border border-[var(--input-border)] bg-surface px-2" name="group" aria-label="自选分组" disabled={busy}>
      {watchlistGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
    </select> : <span>将新建「我的自选」分组</span>}
    <ActionButton variant="primary" size="sm" type="submit" disabled={busy}>确认添加</ActionButton>
    <ActionButton variant="ghost" size="sm" type="button" disabled={busy} onClick={() => { setEditing(false); setMessage('') }}>取消</ActionButton>
    {message && <p role="alert" className="text-warning">{message}</p>}
  </form>
}

export function FundDetailHeader({ id, name, category, market, refresh, refreshing }: Identity & {
  category?: string; market: string; refresh: () => void; refreshing: boolean
}) {
  const { user } = useCurrentUser()
  const [copy, setCopy] = useState<'idle' | 'done' | 'fallback'>('idle')
  const path = `/fund/${id}`
  return (
    <div className="mb-4 sm:mb-6">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 pt-2 md:pt-4">
        <div className="min-w-0 flex-1 basis-96">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-theme-secondary">
            <span className="font-mono font-semibold text-accent">{id}</span>
            {category && <span>{category}</span>}
            <span className="border-l border-[var(--card-border)] pl-3">{market}</span>
          </div>
          <h1 className="mt-2 text-2xl leading-tight font-bold tracking-tight text-theme-primary [overflow-wrap:anywhere] sm:text-3xl xl:text-4xl">{name || `基金 ${id}`}</h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <FundWatch key={user?.id ?? 'guest'} id={id} name={name} />
          <button className="desk-button w-11" type="button" aria-label="复制基金链接" title="复制基金链接" onClick={async () => {
            try { await navigator.clipboard.writeText(new URL(path, window.location.origin).href); setCopy('done') }
            catch { setCopy('fallback') }
          }}>{copy === 'done' ? <Check size={18} /> : <Link2 size={18} />}</button>
          <button type="button" className="desk-button w-11" aria-label="手动刷新" title="手动刷新" disabled={refreshing} onClick={refresh}>
            <RefreshCw size={17} aria-hidden="true" className={cn(refreshing && 'motion-safe:animate-spin')} />
          </button>
        </div>
      </div>
      {copy !== 'idle' && <p role="status" className="mt-2 text-sm text-theme-secondary md:text-right">{copy === 'done' ? '已复制公开链接，不含账户信息。' : '无法自动复制，请复制浏览器地址栏中的链接。'}</p>}
      <nav aria-label="基金详情导航" className="mt-3 flex items-center justify-between gap-1 border-b border-[var(--card-border)] text-sm font-medium text-theme-secondary sm:mt-5 sm:justify-start sm:gap-7">
        {[["#overview", "概览"], ["#nav-history", "净值"], ["#structure", "行业"], ["#disclosures", "持仓"]].map(([href,label]) => (
          <a key={href} href={href} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-accent">{label}</a>
        ))}
        <Link href={`/observations/${id}`} prefetch={false} className="inline-flex min-h-11 items-center gap-1 hover:text-accent">公告<ArrowUpRight size={15} aria-hidden="true" /></Link>
        <Link href="/methodology" className="ml-auto hidden min-h-11 items-center hover:text-accent sm:inline-flex">数据口径</Link>
      </nav>
    </div>
  )
}
