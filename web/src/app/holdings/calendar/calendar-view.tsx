import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { cn } from '@/lib/utils'

interface Period {
  from: string
  to: string
  status: 'ready' | 'empty' | 'unavailable'
  profit?: string
  count: number
  missing: number
}
interface Day {
  date: string
  previous?: string
  status: Period['status'] | 'closed' | 'future'
  reason?: string
  opening?: string
  closing?: string
  purchases?: string
  dividends?: string
  redemption_net?: string
  redemption_fee?: string
  profit?: string
  events?: {
    id: string
    fund_id: string
    type: string
    shares?: string
    nav?: string
    redemption_net?: string
    redemption_fee?: string
  }[]
  positions?: { fund_id: string; basis_id: string; before: string; after: string; previous_nav?: string; nav?: string }[]
}
export interface CalendarData {
  month: string
  today: string
  summary: Period
  weeks: Period[]
  days: Day[]
}

const reasons: Record<string, string> = {
  nav: '收盘后需有当日和上个交易日的官方净值。缺少净值时，不用估算或更早的价格替代。',
  opening: '期初登记只建立份额基线，不能把此前的持仓盈亏算作当日收益。',
  redemption: '缺少赎回到账净额或赎回费，不能用扣减的成本代替到账金额。',
  redemption_mismatch: '赎回到账净额或费用格式有误，或两者之和与卖出份额乘当日官方净值不符。',
  pending: '买入份额、确认净值或确认日期尚未齐全。',
  confirmation: '买入确认净值缺少同日官方净值佐证，或两者不一致。',
  cash_flow: '金额、份额和净值未能核平，无法判断差额是否为费用。',
  ledger: '原始流水不完整，或与当前持仓不一致。请核对校正、作废和删除记录。',
  calendar: '该年份不在交易日历覆盖范围内。',
  limit: '记录超过单次核对上限，不能只用部分流水计算。',
}
const types: Record<string, string> = { buy: '买入', opening: '期初登记', sell: '卖出', dividend: '现金分红', reinvest: '红利再投', adjustment: '份额调整', correction: '校正', delete: '删除' }
const labels = { unavailable: '尚不可计算', closed: '休市', empty: '暂无数据', future: '未到日期' }

function profit(row: Day | Period, masked: boolean) {
  if (row.status !== 'ready') return labels[row.status]
  if (masked) return '••••'
  if (!row.profit) return '—'
  return Number(row.profit) > 0 ? `+${row.profit}` : row.profit
}
function tone(row: Day | Period, masked: boolean) {
  if (masked || row.status !== 'ready' || !Number(row.profit)) return 'text-theme-primary'
  return Number(row.profit) > 0 ? 'text-up' : 'text-down'
}

function ProofLink({ id, children }: { id: string; children: string }) {
  return <Link prefetch={false} href={`/holdings/transactions/${encodeURIComponent(id)}`} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-accent hover:underline">
    {children}<ArrowUpRight aria-hidden size={15} />
  </Link>
}

function DayProof({ day, masked }: { day: Day; masked: boolean }) {
  return <Surface as="section" aria-label="当日核对依据" className="min-w-0 [overflow-wrap:anywhere]">
    <div aria-live="polite" aria-atomic="true">
      <h3 className="text-sm font-medium text-theme-secondary">{day.date} · 日收益（元）</h3>
      <p className={cn('mt-2 text-2xl font-semibold', tone(day, masked))}>{profit(day, masked)}</p>
      {day.reason && <p className="mt-2 text-sm leading-6 text-theme-secondary">{reasons[day.reason] ?? '当日依据不足。'}</p>}
    </div>
    {masked ? <p className="mt-4 text-sm text-theme-secondary">金额和明细已隐藏</p> : <>
      {day.status === 'ready' && <dl className="mt-4 space-y-2 text-sm">
        {[['期末市值', day.closing], ['− 期初市值', day.opening], ['− 买入本金', day.purchases], ['＋ 现金分红', day.dividends]].map(([name, value]) =>
          <div key={name} className="flex justify-between gap-3"><dt className="shrink-0 text-theme-secondary">{name}</dt><dd>{value}</dd></div>)}
        {day.redemption_net && <div className="flex justify-between gap-3">
          <dt className="shrink-0 text-theme-secondary">＋ 赎回净额</dt>
          <dd className="text-right">{day.redemption_net}<span className="mt-1 block text-xs text-theme-secondary">已扣赎回费 {day.redemption_fee} 元</span></dd>
        </div>}
      </dl>}
      {!!day.events?.length && <div className="mt-4 border-t border-[var(--card-border)] pt-4">
        <h4 className="text-sm font-semibold">当日流水</h4>
        {day.events.map(event => <div key={event.id}>
          <ProofLink id={event.id}>{`${event.fund_id} · ${types[event.type] ?? '查看流水'}`}</ProofLink>
          {event.type === 'sell' && event.redemption_net && <div className="text-sm leading-6 text-theme-secondary">
            <p>卖出份额 × 当日净值：{event.shares} × {event.nav}</p>
            <p>到账净额 ＋ 赎回费：{event.redemption_net} ＋ {event.redemption_fee} 元</p>
          </div>}
        </div>)}
      </div>}
      {!!day.positions?.length && <div className="mt-4 border-t border-[var(--card-border)] pt-4">
        <h4 className="text-sm font-semibold">份额 × 官方单位净值</h4>
        <p className="mt-1 text-xs text-theme-secondary">{day.previous} 至 {day.date}</p>
        <ul className="mt-1 space-y-2 text-sm">
          {day.positions.map(p => <li key={p.basis_id}>
            <ProofLink id={p.basis_id}>{`${p.fund_id} · 起始流水`}</ProofLink>
            <p>期初　{p.before === '0' ? '无持仓' : `${p.before} × ${p.previous_nav ?? '缺净值'}`}</p>
            <p>期末　{p.after === '0' ? '无持仓' : `${p.after} × ${p.nav ?? '缺净值'}`}</p>
          </li>)}
        </ul>
      </div>}
    </>}
  </Surface>
}

function WeekList({ weeks, masked }: { weeks: Period[]; masked: boolean }) {
  return <div>
    <p className="mb-2 text-sm text-theme-secondary">周一至周日，仅汇总本月内的日期。</p>
    <ul className="divide-y divide-[var(--card-border)]">
      {weeks.map(w => <li key={w.from} className="flex flex-wrap items-center justify-between gap-3 py-4">
        <div><div>{w.from.slice(5)} 至 {w.to.slice(5)}</div>
          <div className="mt-1 text-xs text-theme-secondary">已核对 {w.count} 天 · 缺少依据 {w.missing} 天</div>
        </div>
        <strong className={cn('font-semibold [overflow-wrap:anywhere]', tone(w, masked))}>{profit(w, masked)}</strong>
      </li>)}
    </ul>
  </div>
}

export function CalendarView({ data, masked }: { data: CalendarData; masked: boolean }) {
  const { summary, weeks, days } = data
  const [weekly, setWeekly] = useState(false)
  const [day, setDay] = useState(() => days.findLast(d => d.status === 'ready') ?? days.findLast(d => d.status === 'unavailable') ?? days[0])
  const offset = (new Date(`${data.month}-01T00:00:00Z`).getUTCDay() + 6) % 7
  return <div className="tabular-nums">
    <div className={cn('grid items-start gap-5', !weekly && 'lg:grid-cols-[minmax(0,1.75fr)_minmax(320px,1fr)]')}>
      <Surface as="section" aria-label="月度复盘" padding="none" className="min-w-0 max-[344px]:-mx-3">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--card-border)] p-4 sm:p-6">
          <div className="min-w-0">
            <h3 className="text-sm text-theme-secondary">月收益（元）{data.today.startsWith(data.month) && ` · 截至 ${data.today}`}</h3>
            <p className={cn('my-2 font-semibold [overflow-wrap:anywhere]', summary.status === 'ready' ? 'text-4xl sm:text-5xl' : 'text-2xl', tone(summary, masked))}>{profit(summary, masked)}</p>
            <p className="text-sm text-theme-secondary">已核对 {summary.count} 天 · 缺少依据 {summary.missing} 天</p>
          </div>
          <div className="flex gap-1" role="group" aria-label="查看周期">
            {['日收益', '周收益'].map((label, i) => <ActionButton key={label} size="sm" aria-pressed={weekly === Boolean(i)} variant={weekly === Boolean(i) ? 'primary' : 'ghost'} onClick={() => setWeekly(Boolean(i))}>{label}</ActionButton>)}
          </div>
        </div>
        {weekly ? <div className="px-4 pt-5 sm:px-6"><WeekList weeks={weeks} masked={masked} /></div> : <div className="py-4 sm:px-4">
          <div className="grid grid-cols-7 text-center text-xs text-theme-secondary">
            {Array.from('一二三四五六日').map(label => <span key={label} className="pb-2">{label}</span>)}
          </div>
          <div className="grid grid-cols-7">
            {days.map((d, index) => {
              const available = d.status === 'ready' || d.status === 'unavailable'
              const value = profit(d, masked)
              return <button key={d.date} disabled={!available} aria-label={`${d.date} ${value}`} aria-pressed={d.date === day.date}
                style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
                onClick={() => setDay(d)} className={cn('flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg text-sm sm:min-h-20',
                  !available ? 'text-theme-muted' : d.date === day.date ? 'bg-surface-subtle ring-2 ring-inset ring-[var(--accent-primary)]' : 'hover:bg-surface-subtle')}>
                <span>{Number(d.date.slice(8))}</span>
                {d.status === 'ready' ? <span className={cn('text-xs font-semibold', tone(d, masked))}>
                  <span className="sm:hidden">{masked ? '••' : Number(d.profit) > 0 ? '盈' : Number(d.profit) < 0 ? '亏' : '平'}</span>
                  <span className="hidden sm:inline">{value.length > 9 ? `${value.slice(0, 1)}…` : value}</span>
                </span> : <span className="text-xs text-theme-secondary">{available ? '待核' : '　'}</span>}
              </button>
            })}
          </div>
          <p className="mt-3 px-3 text-xs leading-5 text-theme-secondary sm:px-1">选择日期查看金额和流水。待核表示依据不足，空白表示休市、日期未到或没有持仓。</p>
        </div>}
      </Surface>
      {!weekly && <DayProof day={day} masked={masked} />}
    </div>
    <p className="mt-5 text-sm leading-6 text-theme-secondary">日收益 = 期末市值 − 期初市值 − 买入本金 ＋ 现金分红 ＋ 赎回净额。红利再投只计入份额。赎回按计价日核算，净额已扣费，不再重复扣减。周、月内有待核日期时不显示合计。</p>
  </div>
}
