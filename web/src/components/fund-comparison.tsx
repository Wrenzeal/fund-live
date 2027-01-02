'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Plus, Replace, X } from 'lucide-react'
import { FundSearch } from '@/components/fund-search'
import { useFundHoldings } from '@/hooks/use-fund-data'
import { compareFundHoldings } from '@/lib/fund-overlap'
import { formatRatio } from '@/lib/utils'
import { summarizeReportPeriods } from '@/lib/fund-observation'

// Brand illustration, not a chart. No price, allocation or overlap is implied.
function CrossingRibbons() {
  return (
    <svg viewBox="0 0 520 184" aria-hidden="true" className="-mx-6 my-2 w-[calc(100%+3rem)] sm:-mx-9 sm:my-4 sm:w-[calc(100%+4.5rem)]" fill="none">
      {['#65e5d6', '#a8acff', '#d4ff72'].map((color, band) => (
        <g key={color} stroke={color} strokeWidth="1.1">
          {Array.from({ length: 30 }, (_, i) => {
            const y = i - 15
            const a = (1 - band) * 55
            return <path key={i} d={`M-5 ${92 + a + y} C134 ${92 + a - 2 * y} 160 ${92 - a * 1.65 + y} 260 92 S403 ${92 - a - y * 2.8} 525 ${92 - a + y}`} />
          })}
        </g>
      ))}
    </svg>
  )
}

type Disclosure = ReturnType<typeof useFundHoldings>

function ComparisonResult({ left, right, ids }: { left: Disclosure; right: Disclosure; ids: string[] }) {
  if (ids[0] === ids[1]) return <p>请选择两只不同的基金。</p>
  if (left.isLoading || right.isLoading) return <p>正在读取披露持仓…</p>
  const retry = <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => {
    void Promise.allSettled([left.mutate(), right.mutate()])
  }}>重新获取</button>
  if (left.isError || right.isError) return <p>持仓暂时无法读取。{retry}</p>
  if (left.cacheStatus === 'warming' || right.cacheStatus === 'warming') return <p>正在补充披露记录，请稍后再看。{retry}</p>
  if (left.fund?.id !== ids[0] || right.fund?.id !== ids[1]) return <p>暂时无法确认持仓对应的基金。{retry}</p>
  if ([left, right].some(side => side.displayLevel !== 'stock_layer' || side.dataSource)) {
    return <p>仅比较基金自身披露的股票，暂不使用目标 ETF 或其他份额的持仓。</p>
  }
  const result = compareFundHoldings(left.holdings, right.holdings)
  if (result.status === 'missing') return <p>缺少可比较的股票记录。{retry}</p>
  if (result.status === 'mixed-period') return (
    <>
      <p>报告期不同，暂不计算重合。</p>
      {[left, right].map((side, index) => (
        <p key={ids[index]}>{ids[index]} · {summarizeReportPeriods(side.holdings) ?? '报告期不明'}</p>
      ))}
    </>
  )
  if (result.status === 'unknown-period') return <p>报告期不明确，暂不计算重合。</p>
  return (
    <>
      <p className="font-semibold text-lg">{result.common.length ? `发现 ${result.common.length} 只共同股票` : '在已比较的记录中未发现共同股票'}</p>
      <p className="my-2 text-xs">报告期末 {result.period} · 分别比较 {result.leftCount} / {result.rightCount} 只股票</p>
      {result.common.length > 0 && (
        <table className="w-full text-right tabular-nums">
          <caption className="sr-only">共同股票占各自基金净值的比例</caption>
          <thead><tr><th className="text-left">共同股票</th><th>{ids[0]}</th><th>{ids[1]}</th></tr></thead>
          <tbody>{result.common.map((stock, index) => (
            <tr key={`${stock.code}-${index}`} className="border-t border-white/15">
              <th className="py-2 text-left font-medium break-all">{stock.name}<span className="block text-xs font-normal">{stock.code}</span></th>
              <td className="pl-2">{formatRatio(String(stock.leftWeight))}</td><td className="pl-2">{formatRatio(String(stock.rightWeight))}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p className="mt-3 text-xs leading-5">各取同期可用披露中权重最高的十只股票，权重按各自基金净值计算，不代表全部或实时持仓。</p>
    </>
  )
}

export function FundComparison() {
  const [leftId, setLeftId] = useState('')
  const [rightId, setRightId] = useState('')
  const left = useFundHoldings(leftId || null)
  const right = useFundHoldings(rightId || null)
  const comparing = Boolean(leftId && rightId)
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    // Removing the ribbons can move the controls behind the sticky app bar.
    // Reposition only on selection, not on background refreshes or manual scrolling.
    const heading = title.current
    if (!leftId || !rightId || !heading) return
    const bounds = heading.getBoundingClientRect()
    if (bounds.top < 80 || bounds.bottom > window.innerHeight - 240) {
      heading.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
  }, [leftId, rightId])
  return (
    <section className="home-comparison min-w-0 overflow-hidden rounded-3xl border px-6 py-6 sm:px-9 sm:py-8" aria-labelledby="compare-title">
      <div className="flex min-h-6 items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex" aria-hidden="true"><i className="size-4 rounded-full border-2" /><i className="-ml-1.5 size-4 rounded-full border-2" /></span>
          基金撞衫图
        </span>
        {(leftId || rightId) && <button className="-my-2.5 flex min-h-11 items-center gap-1 text-sm" onClick={() => { setLeftId(''); setRightId('') }}><X size={15} aria-hidden="true" />清空</button>}
      </div>
      <h2 ref={title} tabIndex={-1} className="mt-3 scroll-mt-32 text-[clamp(1.35rem,3vw,2rem)] leading-tight font-bold tracking-tight" id="compare-title">两只基金，买重了吗？</h2>
      {!comparing && <CrossingRibbons />}
      <div className={`grid grid-cols-2 gap-3 ${comparing ? 'mt-6' : ''}`}>
        {([
          ['第一', leftId, left, setLeftId], ['第二', rightId, right, setRightId],
        ] as const).map(([ordinal, id, disclosure, select]) => (
          <FundSearch key={ordinal} variant="custom" className="compare-picker min-w-0" ariaLabel={`选择${ordinal}只基金${id ? `，已选 ${id}` : ''}`} onSelect={select}>
            {id ? <><Replace size={16} aria-hidden="true" className="shrink-0" /><span className="truncate">{disclosure.fund?.id === id ? disclosure.fund.name || id : id}</span></>
              : <><Plus size={16} aria-hidden="true" className="shrink-0" />{ordinal}只基金</>}
          </FundSearch>
        ))}
      </div>
      <section aria-label="重仓对比结果" aria-live="polite" className="mt-4 text-sm leading-6">
        {comparing ? <>
          <ComparisonResult ids={[leftId, rightId]} left={left} right={right} />
          <div className="mt-3 flex flex-wrap gap-x-5 text-xs">
            {[...new Set([leftId, rightId])].map(id => <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href={`/fund/${encodeURIComponent(id)}`} key={id}>查看 {id} 详情</Link>)}
          </div>
        </> : <p className="text-xs sm:text-sm">{leftId || rightId ? '再选一只基金，查看共同重仓股。' : '任选两只基金，对比同一报告期的前十大重仓股。'}</p>}
      </section>
      <Link href="/compare" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4">多基金撞衫图 · 查看行业与季度变化 →</Link>
    </section>
  )
}
