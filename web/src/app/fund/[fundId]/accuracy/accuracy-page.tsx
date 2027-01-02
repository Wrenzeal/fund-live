'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import useSWR from 'swr'
import { AppTopBar } from '@/components/app-top-bar'
import { SiteFooter } from '@/components/site-footer'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { fetchEnvelopeWithTimeout } from '@/hooks/use-fund-data'
import { API_BASE_URL } from '@/lib/api-base-url'

type Sample = {
  estimate_percent: string
  captured_at: string
  reporting_period: string
  coverage_percent: string
  stock_count: number
}
type Day = { date: string } & (
  | { reason: string; sample?: Sample }
  | { sample: Sample; official_percent: string; error_pp: string; direction_match: boolean }
)
type Report = {
  fund_id: string
  fund_name: string
  status: string
  as_of: string
  method: string
  estimate_source: string
  official_source: string
  official_checked_at?: string
  target: number
  sample_count: number
  insufficient: boolean
  mean_absolute_error_pp: string | null
  max_absolute_error_pp: string | null
  direction_match_percent: string | null
  missing: Record<string, number>
  rows: Day[]
}

const messages: Record<string, string> = {
  disabled: '服务未开启事前留样。历史分时可能包含回填，不能代替当时的估值。',
  not_tracked: '该份额未纳入留样范围。其他份额的估值不能代替本份额。',
  full: '本机留样目录已满，新留样已暂停。',
  no_sample: '未取得事前留样',
  invalid_sample: '留样不完整或口径不符',
  pending_close: '等待收盘后核对',
  official_unavailable: '官方数据源暂时无法核验',
  missing_official: '缺少同日正式净值',
  incomparable_return: '缺少明确日涨跌幅或当日有分红等事件',
  base_mismatch: '前一交易日净值缺失或有修订',
}
const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const time = (stamp: string) => clock.format(new Date(stamp))
function number(value: string | null, precision = 4, signed = false) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—'
  const n = Number(value)
  return `${signed && n > 0 ? '+' : ''}${n.toFixed(precision)}`
}

function Provenance({ sample }: { sample: Sample }) {
  return <p className="mt-1 text-xs leading-5 text-theme-muted">
    留样 {time(sample.captured_at)} · 报告期 {sample.reporting_period} · {sample.stock_count} 只股票覆盖净值 {number(sample.coverage_percent, 2)}%
  </p>
}

function Results({ report }: { report: Report }) {
  const pairs = report.rows.filter(row => 'direction_match' in row)
  const gaps = report.rows.filter(row => 'reason' in row)
  const first = report.rows.at(-1)?.date
  return <>
    <Surface as="section" aria-label="误差统计" className="tabular-nums" padding="sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-theme-primary">有效配对 {report.sample_count} / {report.target} 日</h2>
        {first && <p className="text-xs text-theme-secondary">核对区间 {first} 至 {report.rows[0].date}</p>}
      </div>
      {report.insufficient && <p className="mt-2 text-sm leading-6 text-theme-secondary">样本不足 {report.target} 日，{pairs.length ? '仅统计已有配对。' : '暂不计算误差和方向。'}</p>}
      {messages[report.status] && <p className="mt-1 text-sm leading-6 text-theme-secondary">{messages[report.status]}</p>}
      {pairs.length > 0 && <dl className="mt-5 grid grid-cols-2 gap-y-4 sm:grid-cols-3">
        {[
          ['平均绝对误差', number(report.mean_absolute_error_pp), '百分点'],
          ['最大绝对误差', number(report.max_absolute_error_pp), '百分点'],
          ['方向一致率', `${number(report.direction_match_percent, 2)}%`, ''],
        ].map(([label, value, unit]) => <div key={label}>
          <dt className="text-sm text-theme-secondary">{label}</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight text-theme-primary sm:text-3xl">{value} <span className="text-xs font-normal text-theme-muted">{unit}</span></dd>
        </div>)}
      </dl>}
      {gaps.length > 0 && <div className="mt-4 border-t border-[var(--card-border)] pt-3 text-sm leading-6 text-theme-secondary">
        <p>{Object.entries(report.missing).map(([key, count]) => `${messages[key] ?? '无法核验'} ${count} 日`).join(' · ')}</p>
        <details>
          <summary className="w-fit cursor-pointer py-2.5 text-accent">查看缺配日期（{gaps.length}）</summary>
          <ul className="max-h-64 space-y-2 overflow-y-auto" tabIndex={0} aria-label="缺配日期">
            {gaps.map(row => <li key={row.date}>{row.date} · {messages[row.reason] ?? '无法核验'}
              {row.sample && <Provenance sample={row.sample} />}
            </li>)}
          </ul>
        </details>
      </div>}
    </Surface>
    {pairs.length > 0 && <section aria-labelledby="accuracy-days">
      <h2 className="mb-3 text-lg font-semibold text-theme-primary" id="accuracy-days">逐日核对</h2>
      <ul className="divide-y divide-[var(--card-border)] border-y border-[var(--card-border)] tabular-nums">
        {pairs.map(row => <li key={row.date} className="py-4">
          <div className="items-end gap-4 md:flex">
            <time className="font-semibold text-theme-primary" dateTime={row.date}>{row.date}</time>
            <dl className="mt-2 grid flex-1 grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4 md:mt-0 md:text-right">
              {[
                ['估算涨跌', `${number(row.sample.estimate_percent, 4, true)}%`],
                ['官方涨跌', `${number(row.official_percent, 4, true)}%`],
                ['误差（百分点）', number(row.error_pp, 4, true)],
                ['方向', row.direction_match ? '同向' : '不同向'],
              ].map(([label, value]) => <div key={label}>
                <dt className="text-xs text-theme-muted">{label}</dt><dd className="mt-1 font-medium text-theme-primary">{value}</dd>
              </div>)}
            </dl>
          </div>
          <Provenance sample={row.sample} />
        </li>)}
      </ul>
    </section>}
    <section className="space-y-2 text-sm leading-6 text-theme-secondary" aria-label="方法与来源">
      <h2 className="font-semibold text-theme-primary">方法与来源</h2>
      <p>{report.estimate_source}。北京时间 14:55 至收盘前，冻结首个通过校验的估算。覆盖率是披露股票权重之和，不代表当前全部持仓。此固定方法可能与详情页选用的行情源或估值方式不同。</p>
      <p>{report.official_source}。仅比较同一份额、同一净值日的涨跌幅。误差为估算减官方，正值表示高估；上涨、下跌、持平分别判断，双方都持平也算同向。</p>
      <p className="break-words text-xs text-theme-muted">方法 {report.method} · 报告时间 {report.as_of.slice(0, 10)} {time(report.as_of)}{report.official_checked_at && ` · 官方源核对 ${time(report.official_checked_at)}`}（北京时间）</p>
    </section>
  </>
}

export function AccuracyPage({ fundId }: { fundId: string }) {
  const router = useRouter()
  const { data, error, isValidating, mutate } = useSWR<Report, Error>(
    `${API_BASE_URL}/api/v1/fund/${fundId}/accuracy`,
    async (url: string) => {
      const { data } = await fetchEnvelopeWithTimeout<Report>(url, 12_000)
      if (data?.fund_id !== fundId || !Array.isArray(data.rows) || data.rows.filter(row => 'direction_match' in row).length !== data.sample_count) {
        throw new Error('报告份额或配对数据不一致，请重新读取。')
      }
      return data
    },
    { revalidateOnFocus: false, shouldRetryOnError: false, keepPreviousData: false },
  )
  return <div className="min-h-[100dvh]">
    <AppTopBar currentFundId={fundId} onFundSelect={id => router.push(`/fund/${encodeURIComponent(id)}/accuracy`)} />
    <main id="main-content" className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex items-center justify-between gap-3">
        <Link href={`/fund/${fundId}`} className="inline-flex min-h-11 items-center gap-2 text-sm text-theme-secondary hover:text-theme-primary"><ArrowLeft aria-hidden className="size-4" />返回基金详情</Link>
        <ActionButton disabled={isValidating} onClick={() => void mutate()}><RefreshCw aria-hidden className="size-4" />{error ? '重试' : '刷新报告'}</ActionButton>
      </div>
      <header>
        <h1 className="text-2xl font-semibold text-theme-primary sm:text-3xl">估值误差报告</h1>
        <p className="mt-2 text-sm text-theme-secondary">{data?.fund_name} {fundId} · 最近 30 个有效配对交易日</p>
      </header>
      {error && <p role="alert" className="text-sm text-theme-secondary">{data ? '刷新失败，保留上次报告。' : '报告读取失败。'}{error.message}</p>}
      {!error && !data && <p role="status">正在核对收盘前留样与正式净值…</p>}
      {data && <Results report={data} />}
    </main>
    <SiteFooter compact />
  </div>
}
