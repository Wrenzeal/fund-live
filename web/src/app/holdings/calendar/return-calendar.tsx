'use client'

import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { ActionButton } from '@/components/ui/action-button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeading } from '@/components/ui/page-heading'
import { useAnalysisSession } from '@/hooks/use-analysis-session'
import { API_BASE_URL } from '@/lib/api-base-url'
import { authRouteWithReturnTo } from '@/lib/auth-return-to'
import { CalendarView, type CalendarData } from './calendar-view'

const login = authRouteWithReturnTo('/auth/login', '/holdings/calendar')
const loginAction = <ActionButton href={login}>去登录</ActionButton>

function beijingMonth() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 7)
}

function shiftMonth(month: string, delta: number) {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + delta)
  return date.toISOString().slice(0, 7)
}

// This component is keyed by session, month and retry. Do not retain a previous
// response while loading, even on error or when a late fetch cannot be aborted.
function ReadMonth({ month, masked, retry }: { month: string; masked: boolean; retry: () => void }) {
  const [data, setData] = useState<CalendarData>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function read() {
      const response = await fetch(`${API_BASE_URL}/api/v1/user/holdings/calendar?month=${month}`, {
        credentials: 'include', cache: 'no-store', signal,
      })
      if (signal.aborted) return
      if (response.status === 401) return setError('登录已失效')
      const result = await response.json()
      const value = result?.data as CalendarData | undefined
      if (!response.ok || !result?.success || value?.month !== month || !value.summary ||
        !Array.isArray(value.days) || !value.days.length || !Array.isArray(value.weeks)) throw new Error()
      if (!signal.aborted) setData(value)
    }
    void read().catch(() => { if (!signal.aborted) setError('暂时无法读取收益日历') })
    return () => controller.abort()
  }, [month])

  if (error) return <div role="alert"><EmptyState title={error} action={error === '登录已失效' ? loginAction : <ActionButton onClick={retry}>重试</ActionButton>} /></div>
  if (!data) return <p role="status" className="text-sm text-theme-secondary">正在核对流水与官方净值…</p>
  if (data.summary.status === 'empty') return <EmptyState title="本月暂无数据" description="这个月暂时没有可复盘的持仓日期。可切换月份，或返回持仓核对记录。" />
  return <CalendarView data={data} masked={masked} />
}

function CalendarSession({ checking }: { checking: boolean }) {
  const [current] = useState(beijingMonth)
  const [month, setMonth] = useState(current)
  const [revision, setRevision] = useState(0)
  const [masked, setMasked] = useState(() => {
    // Honour the home preference without persisting calendar data or overrides.
    try { return localStorage.getItem('fund-home-hide-money-v1') === 'true' } catch { return true }
  })
  const retry = () => setRevision(n => n + 1)
  if (checking) return <p role="status">正在确认账户…</p>
  return <>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <ActionButton aria-label="上个月" disabled={month === '0001-01'} className="size-11 p-0" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={18} /></ActionButton>
        <h2 className="px-2 text-lg font-semibold tabular-nums">{month.slice(0, 4)} 年 {Number(month.slice(5))} 月</h2>
        <ActionButton aria-label="下个月" disabled={month >= current} className="size-11 p-0" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={18} /></ActionButton>
        {month !== current && <ActionButton variant="ghost" size="sm" onClick={() => setMonth(current)}>回本月</ActionButton>}
      </div>
      <div className="flex items-center gap-1">
        <ActionButton variant="ghost" size="sm" onClick={() => setMasked(!masked)}>
          {masked ? <EyeOff size={16} /> : <Eye size={16} />}{masked ? '显示金额' : '隐藏金额'}
        </ActionButton>
        <ActionButton variant="ghost" size="sm" onClick={retry}><RefreshCw size={16} />重新读取</ActionButton>
      </div>
    </div>
    <ReadMonth key={`${month}:${revision}`} month={month} masked={masked} retry={retry} />
  </>
}

export function ReturnCalendar() {
  const { user, isLoading, error, checking, mutate } = useAnalysisSession()
  return <>
    <ActionButton href="/holdings" variant="ghost" size="sm" className="-ml-2"><ArrowLeft size={16} />返回持仓</ActionButton>
    <PageHeading title="收益日历" className="mt-2 mb-3" description="按北京时间和官方净值日复盘。只有持仓与现金流都能核对的日期才显示收益。" />
    {isLoading ? <p role="status">正在确认账户…</p>
      : error ? <EmptyState title="暂时无法确认账户" action={<ActionButton onClick={() => void mutate()}>重试</ActionButton>} />
        : !user?.id ? <EmptyState title="登录后查看收益日历" action={loginAction} />
          : <CalendarSession key={user.id} checking={checking} />}
  </>
}
