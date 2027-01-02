import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Disclosure } from '@/components/ui/disclosure'
import { Surface } from '@/components/ui/surface'
import type { ContributionReport } from '@/lib/fund-contribution'
import { cn } from '@/lib/utils'

type Observation = Exclude<ContributionReport, { reason: string }>

function percent(value: number) {
  return `${Math.max(0, value).toFixed(2)}%`
}

function signed(value: number) {
  const magnitude = Math.abs(value).toFixed(4)
  return Number(magnitude) === 0 ? magnitude : `${value > 0 ? '+' : '-'}${magnitude}`
}

function tone(value: number) {
  if (Math.abs(value) < 0.00005) return 'text-theme-primary'
  return value > 0 ? 'text-up' : 'text-down'
}

function Stocks({ rows }: Pick<Observation, 'rows'>) {
  return (
    <ol className="divide-y divide-[var(--card-border)] text-sm tabular-nums">
      {rows.map(({ detail, weight, change, points, time }) => (
        <li key={detail.stock_code} className="py-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 break-words font-medium text-theme-primary">{detail.stock_name} <span className="font-mono text-xs text-theme-muted">{detail.stock_code}</span></span>
            <span className={cn('shrink-0 font-semibold', tone(points))}>{signed(points)}<span className="sr-only"> 个百分点</span></span>
          </div>
          <div className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-theme-secondary">
            <span>权重 {percent(weight)} × 涨跌 {signed(change)}%</span>
            <span>{time}</span>
          </div>
        </li>
      ))}
    </ol>
  )
}

function Breakdown({ report }: { report: Observation }) {
  const { rows, excluded, disclosed, covered, points } = report
  const times = rows.map(row => row.time).sort()
  const last = times.at(-1)
  return (
    <>
      <div className="text-sm text-theme-secondary">观察贡献合计</div>
      <div className={cn('mt-1 text-2xl font-semibold tabular-nums', tone(points))}>{signed(points)} <span className="text-sm font-medium">个百分点</span></div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium tabular-nums text-theme-primary">
        <span>已覆盖 {percent(covered)}</span><span>未覆盖 {percent(100 - covered)}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]" aria-hidden="true">
        <div className="h-full bg-[var(--accent-primary)]" style={{ width: `${covered}%` }} />
      </div>
      <p className="mt-3 text-xs leading-5 text-theme-secondary">
        本基金披露报告期 {report.period}<br />
        {report.source}{times[0] >= '15:00:00' ? '盘后行情' : '行情'} · 北京时间 {report.day} {times[0]}{last !== times[0] && `–${last}`}
      </p>
      <p className="mt-3 text-xs leading-5 text-theme-secondary">按披露权重计算，不放大至满仓。观察贡献不等于基金预估涨跌幅或官方确认收益。</p>
      <div className="mt-4 flex flex-wrap justify-between gap-1 border-t border-[var(--card-border)] pt-3 text-xs text-theme-muted">
        <span>按贡献绝对值排序</span><span>贡献（百分点）</span>
      </div>
      <Stocks rows={rows.slice(0, 3)} />
      <Disclosure summary={`查看${rows.length > 3 ? '其余个股、' : ''}未覆盖部分与算法`} className="mt-2">
        {rows.length > 3 && <Stocks rows={rows.slice(3)} />}
        <p>本页披露清单占净资产 {percent(disclosed)}，清单外 {percent(100 - disclosed)} 的涨跌未知。</p>
        {excluded.length > 0 && <>
          <p className="mt-2">清单内另有 {percent(disclosed - covered)} 未计入：</p>
          <ul className="mt-1 space-y-1 text-xs leading-5">
            {excluded.map(item => <li key={item.name} className="break-words">{item.name} · {percent(item.weight)} · {item.reason}</li>)}
          </ul>
        </>}
        <p className="mt-3">单股贡献（百分点）＝披露权重（%）× 较昨收涨跌幅（%）÷ 100。先合计再舍入。基金估值则将有行情的持仓权重重新折算至 100%。实际仓位可能已变，收益以官方净值为准。</p>
        <p className="mt-2">仅计入报告期末距行情日不超过 120 天的沪深股票。盘中取本时段近 5 分钟行情，午休取上午收盘行情，其他休市时段取最近交易日 15:00 后的行情。显示的是数据源标注时间，不是基金净值发布时间。</p>
      </Disclosure>
    </>
  )
}

export function FundContribution({ fundId, report }: { fundId: string; report: ContributionReport }) {
  const link = 'inline-flex min-h-11 items-center gap-1 text-sm text-accent hover:underline'
  return (
    <Surface as="section" aria-label="估值依据" className="min-w-0 rounded-2xl p-4 sm:p-6">
      <section aria-label="涨跌贡献">
        <div className="-mt-2 mb-2 flex flex-wrap items-center justify-between gap-x-2">
          <h2 className="font-semibold text-theme-primary">涨跌贡献</h2>
          <Link prefetch={false} href={`/observations/${fundId}`} className={link}>基金公告<ArrowUpRight size={16} aria-hidden="true" /></Link>
        </div>
        {'reason' in report ? <p className="text-sm leading-6 text-theme-secondary">{report.reason}</p> : <Breakdown report={report} />}
      </section>
      <div className="-mb-2 mt-4 border-t border-[var(--card-border)] pt-1">
        <Link prefetch={false} href={`/fund/${fundId}/accuracy`} className={link}>估值误差报告<ArrowUpRight size={16} aria-hidden="true" /></Link>
      </div>
    </Surface>
  )
}
