'use client'

import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { Check, ChevronDown, FolderPlus, GripVertical, Layers3, PencilLine, Plus, Search, Trash2, X } from 'lucide-react'
import { AccountAreaShell } from '@/components/account-area-shell'
import { ActionButton } from '@/components/ui/action-button'
import { EmptyState } from '@/components/ui/empty-state'
import { StatusBanner } from '@/components/ui/status-banner'
import { Surface } from '@/components/ui/surface'
import { WatchlistFundCard } from '@/components/watchlist-fund-card'
import { useCurrentUser } from '@/hooks/use-auth'
import { useFundSearch } from '@/hooks/use-fund-data'
import { useWatchlistWorkspace, type WatchlistGroup } from '@/hooks/use-user-portfolio'
import { GROUP_ACCENT_OPTIONS, watchlistAccentLabel } from '@/lib/watchlist-accent'
import { cn } from '@/lib/utils'

type Portfolio = ReturnType<typeof useWatchlistWorkspace>
type GroupAction =
  | { type: 'create' | 'demo' }
  | { type: 'edit' | 'add' | 'move'; group: WatchlistGroup }

const fieldClass = 'min-h-11 w-full min-w-0 rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2 text-base text-theme-primary placeholder:text-theme-secondary sm:text-sm'
const anchorOffset = 'var(--account-shell-anchor-offset, 112px)'

function GroupDot({ accent }: { accent: string }) {
  const option = GROUP_ACCENT_OPTIONS.find(item => item.value === accent) ?? GROUP_ACCENT_OPTIONS[0]
  return <span title={watchlistAccentLabel(accent)} aria-hidden="true" className={cn('h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-[var(--input-border)]', option.dot)} />
}

export default function WatchlistPage() {
  const { user, isLoading } = useCurrentUser()
  const portfolio = useWatchlistWorkspace(user?.id ?? null)
  const { watchlistGroups, isWatchlistLoading, totalWatchlistFunds, groupsError, mutateWatchlistGroups: retryGroups } = portfolio
  const [query, setQuery] = useState('')
  const [focusedId, setFocusedId] = useState('')
  const [single, setSingle] = useState(false)
  const [collapsed, setCollapsed] = useState(() => new Set<string>())
  const [action, setAction] = useState<GroupAction | null>(null)
  const [draggingId, setDraggingId] = useState('')
  const [dropId, setDropId] = useState('')
  const [pendingOrder, setPendingOrder] = useState<WatchlistGroup[] | null>(null)
  const [orderError, setOrderError] = useState('')

  const groups = pendingOrder ?? watchlistGroups
  const filter = query.trim().toLowerCase()
  // Keep the original groups for editing and deletion. Only the displayed cards are filtered.
  const matchingFunds = new Map(groups.map(group => {
    const wholeGroup = !filter || group.name.toLowerCase().includes(filter) || group.description?.toLowerCase().includes(filter)
    const funds = wholeGroup ? group.funds : group.funds.filter(item =>
      item.fund_id.includes(filter) || item.fund?.name?.toLowerCase().includes(filter))
    return [group.id, { wholeGroup, funds }]
  }))
  const filtered = groups.filter(group => {
    const match = matchingFunds.get(group.id)
    return match?.wholeGroup || match?.funds.length
  })
  const focused = filtered.find(group => group.id === focusedId) ?? filtered[0]
  const visible = single && focused ? [focused] : filtered
  const canReorder = !single && !filter && groups.length > 1

  function toggleGroup(id: string, expand = false) {
    setCollapsed(previous => {
      const next = new Set(previous)
      if (expand || next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function locate(id: string, scroll = !single) {
    setFocusedId(id)
    toggleGroup(id, true)
    if (scroll) {
      window.requestAnimationFrame(() => {
        const section = document.getElementById(`watchlist-group-${id}`)
        section?.focus({ preventScroll: true })
        section?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
      })
    }
  }

  function endDrag() {
    setDraggingId('')
    setDropId('')
  }

  async function moveGroup(id: string, target: string) {
    const from = groups.findIndex(group => group.id === id)
    const to = groups.findIndex(group => group.id === target)
    if (!canReorder || pendingOrder || from === -1 || to === -1 || from === to) return
    const next = [...groups]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    setPendingOrder(next)
    setOrderError('')
    try {
      await portfolio.reorderGroups(next.map(group => group.id))
    } finally {
      setPendingOrder(null)
    }
  }

  function dropGroup(event: DragEvent<HTMLElement>, target: string) {
    if (!draggingId) return
    event.preventDefault()
    endDrag()
    void moveGroup(draggingId, target).catch(error => {
      setOrderError(error instanceof Error ? error.message : '调整分组顺序失败，请重试。')
    })
  }

  function showOnlyCurrent(only: boolean) {
    setSingle(only)
    if (only && focused) locate(focused.id, false)
  }

  function showAddedFund(id: string) {
    if (!matchingFunds.get(id)?.wholeGroup) setQuery('')
    locate(id, true)
  }

  const loading = isLoading || isWatchlistLoading
  const empty = !groups.length
  const description = !user || loading || (groupsError && empty)
    ? '按分组查看关注的基金与估算走势。'
    : `${groups.length} 个分组 · ${totalWatchlistFunds} 条自选记录`

  return (
    <AccountAreaShell title="我的自选" description={description}>
      {loading ? (
        <Surface padding="none" className="h-56 animate-pulse"><span className="sr-only">正在加载自选分组</span></Surface>
      ) : !user ? (
        <EmptyState
          icon={<Layers3 className="h-9 w-9" />} title="登录后可查看我的自选"
          action={<div className="flex flex-wrap justify-center gap-3">
            <ActionButton href="/auth/login?returnTo=%2Fwatchlist" variant="subtle">去登录</ActionButton>
            <ActionButton href="/auth/register?returnTo=%2Fwatchlist" variant="primary">去注册</ActionButton>
          </div>}
        />
      ) : (
        <>
          {groupsError && <StatusBanner className="mb-4" tone="warning" action={<ActionButton size="sm" onClick={() => void retryGroups()}>重试</ActionButton>}>
            {empty ? '无法读取自选分组。' : '分组更新失败，当前为上次读取的列表。'}
          </StatusBanner>}
          {empty ? !groupsError && (
            <EmptyState
              icon={<Layers3 className="h-9 w-9" />} title="还没有自选分组" description="先创建分组，再添加想跟踪的基金。"
              action={<div className="flex flex-wrap justify-center gap-2">
                <ActionButton variant="primary" onClick={() => setAction({ type: 'create' })}><FolderPlus className="h-4 w-4" />新建分组</ActionButton>
                <ActionButton onClick={() => setAction({ type: 'demo' })}>快速开始（示例）</ActionButton>
              </div>}
            />
          ) : (
            <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-6 xl:grid-cols-[17rem_minmax(0,1fr)]">
              <Surface as="aside" padding="none" className={cn(
                'min-w-0 space-y-2 p-2.5 lg:sticky lg:space-y-3 lg:overflow-y-auto lg:p-4',
                'lg:top-[var(--account-shell-anchor-offset,112px)] lg:max-h-[calc(100dvh-var(--account-shell-anchor-offset,112px)-1rem)]',
              )}>
                <div className="grid grid-cols-2 gap-2">
                  <ActionButton size="sm" onClick={() => setAction({ type: 'create' })} disabled={!!pendingOrder}><FolderPlus className="h-4 w-4" />新建分组</ActionButton>
                  <ActionButton size="sm" variant="primary" onClick={() => setAction({ type: 'add', group: focused ?? groups[0] })}><Plus className="h-4 w-4" />添加基金</ActionButton>
                </div>
                <div className="flex min-w-0 gap-2 lg:flex-col">
                  <label className="relative min-w-0 flex-1">
                    <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-theme-secondary" />
                    <input type="search" aria-label="筛选分组或基金" placeholder="分组、基金或代码" value={query} onChange={event => setQuery(event.target.value)} className={cn(fieldClass, 'pl-9 pr-1')} />
                  </label>
                  <div role="group" aria-label="显示范围" className="flex shrink-0 rounded-lg bg-[var(--input-bg)] p-0.5">
                    {[false, true].map(only => {
                      const active = single === only
                      const label = only ? '当前' : '全部'
                      return <button key={label} type="button" aria-label={`${label}分组`} aria-pressed={active}
                        onClick={() => showOnlyCurrent(only)}
                        className={cn('min-h-11 min-w-14 flex-1 rounded-md px-2 text-sm sm:px-3', active ? 'bg-accent-soft font-semibold text-accent' : 'text-theme-secondary hover:text-theme-primary')}>
                        {label}<span className="hidden sm:inline">分组</span>
                      </button>
                    })}
                  </div>
                </div>
                <nav aria-label="分组导航" className="flex min-w-0 gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
                  {filtered.map(group => {
                    const active = group.id === focused?.id
                    return (
                      <button type="button" key={group.id} onClick={() => locate(group.id)} aria-current={active ? 'location' : undefined}
                        title={group.name} className={cn('flex min-h-11 max-w-full shrink-0 items-center gap-2 rounded-lg border px-3 text-left text-sm focus-visible:-outline-offset-2 lg:w-full',
                          active ? 'border-accent/40 bg-accent-soft font-semibold text-theme-primary' : 'border-transparent text-theme-secondary hover:bg-[var(--surface-subtle)] hover:text-theme-primary')}>
                        <GroupDot accent={group.accent} />
                        <span className="truncate">{group.name}</span>
                        <span className={cn('ml-auto pl-1 text-xs tabular-nums', active ? 'text-accent' : 'text-theme-secondary')}>{matchingFunds.get(group.id)?.funds.length}</span>
                      </button>
                    )
                  })}
                </nav>
                {filter && <p role="status" className="px-1 text-xs text-theme-secondary">匹配 {filtered.length} / {groups.length} 个分组</p>}
              </Surface>

              <div className="min-w-0 space-y-6">
                {orderError && <StatusBanner tone="warning"><span role="alert">{orderError}</span></StatusBanner>}
                {!visible.length && <EmptyState title="没有匹配的分组或基金" action={<ActionButton onClick={() => setQuery('')}>清空筛选</ActionButton>} />}
                {visible.map(group => {
                  const funds = matchingFunds.get(group.id)?.funds ?? group.funds
                  const closed = collapsed.has(group.id)
                  const active = group.id === focused?.id
                  return (
                    <section key={group.id} id={`watchlist-group-${group.id}`} tabIndex={-1} aria-labelledby={`group-name-${group.id}`}
                      style={{ scrollMarginTop: anchorOffset }}
                      className={cn('min-w-0 rounded-xl', draggingId === group.id && 'opacity-60', dropId === group.id && 'ring-2 ring-accent')}
                      onDragOver={event => {
                        if (!draggingId || !canReorder) return
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                        setDropId(draggingId === group.id ? '' : group.id)
                      }}
                      onDrop={event => dropGroup(event, group.id)}>
                      <div className={cn('flex items-center gap-0.5 border-b pb-1 sm:gap-2', active ? 'border-accent/45' : 'border-[var(--card-border)]')}>
                        {canReorder && <button type="button" draggable={!pendingOrder} disabled={!!pendingOrder}
                          aria-label={`拖拽调整 ${group.name} 的排序`} title="拖拽排序，或点击选择位置"
                          onDragStart={event => {
                            event.dataTransfer.effectAllowed = 'move'
                            event.dataTransfer.setData('text/plain', group.id)
                            setDraggingId(group.id)
                          }} onDragEnd={endDrag} onClick={() => setAction({ type: 'move', group })}
                          className="inline-flex h-11 w-11 shrink-0 cursor-grab items-center justify-center rounded-lg text-theme-secondary hover:bg-[var(--input-bg)] hover:text-theme-primary active:cursor-grabbing">
                          <GripVertical className="h-5 w-5" />
                        </button>}
                        <h2 id={`group-name-${group.id}`} aria-label={group.name} className="min-w-0 flex-1 text-base font-semibold text-theme-primary sm:text-lg">
                          <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-lg text-left" aria-expanded={!closed}
                            aria-label={`${closed ? '展开分组' : '收起分组'} ${group.name}`} onClick={() => toggleGroup(group.id)}>
                            <GroupDot accent={group.accent} />
                            <span className="min-w-0 [overflow-wrap:anywhere]">{group.name}</span>
                            <span className="shrink-0 text-sm font-normal text-theme-secondary tabular-nums">{funds.length} 只</span>
                            <ChevronDown className={cn('h-4 w-4 shrink-0 text-theme-secondary', closed && '-rotate-90')} />
                          </button>
                        </h2>
                        {group.funds.length > 0 && (
                          <ActionButton size="sm" variant="ghost" aria-label={`添加基金到 ${group.name}`} title="添加基金"
                            className="w-11 shrink-0 px-0" onClick={() => setAction({ type: 'add', group })}>
                            <Plus className="h-5 w-5" />
                          </ActionButton>
                        )}
                        <ActionButton size="sm" variant="ghost" aria-label={`编辑分组 ${group.name}`} title="编辑或删除分组" disabled={!!pendingOrder}
                          className="w-11 shrink-0 px-0 sm:w-auto sm:px-3" onClick={() => setAction({ type: 'edit', group })}>
                          <PencilLine className="h-4 w-4" /><span className="hidden sm:inline">编辑分组</span>
                        </ActionButton>
                      </div>
                      {!closed && <>
                        {group.description && <p className="mt-2 text-sm leading-6 text-theme-secondary [overflow-wrap:anywhere]">{group.description}</p>}
                        {group.funds.length ? (
                          <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2 min-[1360px]:grid-cols-3">
                            {funds.map(item => <WatchlistFundCard key={item.fund_id} fundId={item.fund_id} savedName={item.fund?.name}
                              onRemove={() => portfolio.removeFundFromGroup(group.id, item.fund_id)} />)}
                          </div>
                        ) : (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--card-border)] px-4 py-3 text-sm text-theme-secondary">
                            还没有基金<ActionButton size="sm" onClick={() => setAction({ type: 'add', group })}><Plus className="h-4 w-4" />添加基金</ActionButton>
                          </div>
                        )}
                      </>}
                    </section>
                  )
                })}
              </div>
            </div>
          )}
          {action && (
            <GroupDialog
              action={action}
              portfolio={portfolio}
              moveGroup={moveGroup}
              close={() => setAction(null)}
              onCreated={() => { setQuery(''); setSingle(false); setFocusedId('') }}
              onAdded={showAddedFund}
            />
          )}
        </>
      )}
    </AccountAreaShell>
  )
}

function GroupDialog({ action, portfolio, close, onCreated, onAdded, moveGroup }: {
  action: GroupAction
  portfolio: Portfolio
  close: () => void
  onCreated: () => void
  onAdded: (id: string) => void
  moveGroup: (id: string, target: string) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const group = 'group' in action ? action.group : undefined
  const [name, setName] = useState(group?.name ?? '')
  const [description, setDescription] = useState(group?.description ?? '')
  const [accent, setAccent] = useState(group?.accent || 'cyan')
  const [targetId, setTargetId] = useState(group?.id ?? '')
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { results, isQueryReady, isLoading, isError } = useFundSearch(query)
  const target = portfolio.watchlistGroups.find(item => item.id === targetId)
  const title = deleting ? '删除分组' : {
    create: '新建分组', edit: '编辑分组', add: '添加基金', move: '调整分组顺序', demo: '快速开始（示例）',
  }[action.type]

  useLayoutEffect(() => {
    const node = dialog.current
    node?.showModal()
    node?.querySelector<HTMLInputElement>('input')?.focus()
    return () => node?.close()
  }, [])

  async function submit(fundId?: string) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      switch (action.type) {
        case 'create':
          await portfolio.createGroup(name.trim(), description.trim())
          onCreated()
          break
        case 'edit':
          if (deleting) await portfolio.deleteGroup(action.group.id)
          else await portfolio.updateGroup(action.group.id, name.trim(), description.trim(), accent)
          break
        case 'move':
          await moveGroup(action.group.id, targetId)
          break
        case 'add':
          if (!target || !fundId) return
          await portfolio.addFundToGroup(target.id, fundId)
          onAdded(target.id)
          break
        case 'demo':
          await portfolio.seedWatchlist()
          onCreated()
          break
      }
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请稍后重试。')
    } finally {
      setPending(false)
    }
  }

  function cancel() {
    if (pending) return
    if (deleting) {
      setDeleting(false)
      setError('')
    } else close()
  }

  const editing = action.type === 'edit' || action.type === 'create'
  return (
    <dialog ref={dialog} aria-labelledby="watchlist-dialog-title" aria-busy={pending}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto overscroll-contain rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 text-theme-primary backdrop:bg-overlay/70 sm:p-6"
      onCancel={event => { event.preventDefault(); cancel() }}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="watchlist-dialog-title" className="text-xl font-semibold">{title}</h2>
        <ActionButton type="button" variant="ghost" className="w-11 px-0" aria-label="关闭弹窗" disabled={pending} onClick={close}><X className="h-5 w-5" /></ActionButton>
      </div>
      <form onSubmit={event => { event.preventDefault(); if (action.type !== 'add') void submit() }}>
        <fieldset className="min-w-0 space-y-4 text-sm text-theme-secondary" disabled={pending}>
          {action.type === 'add' ? (
            <>
              <label className="block">目标分组
                <select className={cn(fieldClass, 'mt-2')} value={targetId} onChange={event => setTargetId(event.target.value)}>
                  <option value="">暂不选择分组</option>
                  {portfolio.watchlistGroups.map(item => <option key={item.id} value={item.id}>{item.name} · {item.funds.length} 只</option>)}
                </select>
              </label>
              <label className="block">搜索基金
                <input type="search" placeholder="搜索基金代码或名称" className={cn(fieldClass, 'mt-2')} value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              {pending && <p role="status">正在添加基金…</p>}
              {isQueryReady && <div role="region" aria-label="基金搜索结果" className="divide-y divide-[var(--card-border)]">
                {isLoading ? <p role="status">正在搜索基金…</p> : isError ? <p role="alert" className="text-warning">搜索失败，请稍后重试。</p>
                  : !results.length ? <p role="status">暂无匹配基金。</p> : results.slice(0, 5).map(fund => {
                    const added = target?.funds.some(entry => entry.fund_id === fund.id)
                    return <button key={fund.id} type="button" disabled={!target || added} onClick={() => void submit(fund.id)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 px-2 py-3 text-left enabled:hover:bg-[var(--input-bg)]">
                      <span className="min-w-0 [overflow-wrap:anywhere]"><span className="block font-medium text-theme-primary">{fund.name}</span><span className="font-mono text-xs">{fund.id}</span></span>
                      <span className={cn('shrink-0', target && !added && 'font-medium text-accent')}>{!target ? '请先选组' : added ? '已添加' : '加入分组'}</span>
                    </button>
                  })}
              </div>}
            </>
          ) : action.type === 'move' ? (
            <label className="block [overflow-wrap:anywhere]">将「{action.group.name}」移至
              <select className={cn(fieldClass, 'mt-2')} value={targetId} onChange={event => setTargetId(event.target.value)}>
                {portfolio.watchlistGroups.map((item, index) => <option key={item.id} value={item.id}>第 {index + 1} 位 · {item.name}</option>)}
              </select>
            </label>
          ) : action.type === 'demo' ? (
            <p className="leading-6">将创建 2 个示例分组并添加 3 只基金。示例会保存到自选，不会写入持仓或交易记录。</p>
          ) : deleting ? (
            <p className="leading-6 [overflow-wrap:anywhere]">确认删除「{group?.name}」及其中的 {group?.funds.length} 条自选记录？删除后无法恢复。</p>
          ) : (
            <>
              <label className="block">分组名称
                <input required value={name} onChange={event => setName(event.target.value)} placeholder="例如：核心观察" className={cn(fieldClass, 'mt-2')} />
              </label>
              <label className="block">分组说明（可选）
                <textarea rows={2} value={description} onChange={event => setDescription(event.target.value)} placeholder="例如：长期跟踪" className={cn(fieldClass, 'mt-2 resize-y')} />
              </label>
              {action.type === 'edit' && <fieldset>
                <legend className="mb-2">分组颜色</legend>
                <div className="grid grid-cols-2 gap-2">
                  {GROUP_ACCENT_OPTIONS.map(option => <button key={option.value} type="button" aria-pressed={accent === option.value} onClick={() => setAccent(option.value)}
                    className={cn('flex min-h-11 items-center gap-2 rounded-lg border px-3', accent === option.value ? 'border-accent bg-accent-soft text-theme-primary' : 'border-[var(--input-border)]')}>
                    <GroupDot accent={option.value} />{option.label}{accent === option.value && <Check className="ml-auto h-4 w-4 text-accent" />}
                  </button>)}
                </div>
              </fieldset>}
            </>
          )}
        </fieldset>
        {error && <p role="alert" className="mt-4 text-sm text-warning [overflow-wrap:anywhere]">{error}</p>}
        {action.type !== 'add' && <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          {action.type === 'edit' && !deleting && <ActionButton type="button" variant="ghost" size="sm" className="mr-auto px-1 text-danger hover:text-danger" disabled={pending}
            onClick={() => { setDeleting(true); setError('') }}><Trash2 className="h-4 w-4" />删除分组</ActionButton>}
          <ActionButton type="button" size="sm" disabled={pending} onClick={cancel}>取消</ActionButton>
          <ActionButton type="submit" variant={deleting ? 'secondary' : 'primary'} size="sm" className={deleting ? 'border-danger text-danger hover:border-danger hover:bg-danger-soft' : undefined}
            disabled={pending || (editing && !deleting && !name.trim()) || (action.type === 'move' && targetId === group?.id)}>
            {pending ? '处理中…' : deleting ? '确认删除' : action.type === 'demo' ? '写入示例数据' : action.type === 'create' ? '创建分组' : '保存修改'}
          </ActionButton>
        </div>}
      </form>
    </dialog>
  )
}
