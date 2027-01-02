import { useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Surface } from '@/components/ui/surface'
import { cn } from '@/lib/utils'

interface FundNode {
  fund: string; name?: string; shares: string[]; status: string; coverage_percent?: string; classified_percent?: string
  evidence?: { url: string; pages: string; published_on: string }
}
interface Match { name: string; security?: string; left_percent: string; right_percent: string; minimum_percent: string }
interface Side { only?: { security: string; name: string; weight_percent: string }[] }
interface Pair {
  left_index: number; right_index: number; sector_overlap_percent?: string; sectors?: Match[]
  current: { overlap_percent?: string; common?: Match[]; left: Side; right: Side }
  previous?: { period: string; overlap_percent: string }; change_pp?: string
  changes?: { name: string; security: string; current_percent?: string; previous_percent?: string; change_pp: string }[]
}
export interface MatrixResult { nodes: FundNode[]; pairs: Pair[]; period: string; periods?: string[]; ready_pairs: number }
const pct = (v?: string) => v == null ? '—' : `${Number(v).toFixed(2)}%`
const delta = (v: string) => `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(2)}`
const value = (p: Pair, sector: boolean) => sector ? p.sector_overlap_percent : p.current.overlap_percent
const letter = (i: number) => String.fromCharCode(65 + i)
const columns = 'grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,0.72fr))] items-center gap-1 py-2 text-right text-xs sm:text-sm'

function Only({ fund, side }: { fund: string; side: Side }) {
  return <div className="min-w-0"><h4 className="mb-2 font-semibold">仅 {fund}</h4>
    {!side.only?.length ? '无' : side.only.map(stock => <p key={stock.security} className="flex flex-wrap justify-between gap-1 py-1 text-theme-secondary"><span>{stock.name}</span>{pct(stock.weight_percent)}</p>)}
  </div>
}

function PairDetail({ data, pair, sector }: { data: MatrixResult; pair: Pair; sector: boolean }) {
  const left = data.nodes[pair.left_index], right = data.nodes[pair.right_index]
  const amount = value(pair, sector)
  const rows = (sector ? pair.sectors : pair.current.common) ?? []
  return <Surface as="section" aria-label="对比明细" className="min-w-0 tabular-nums" padding="sm">
    <h2 className="font-semibold">{letter(pair.left_index)} · {left.name || left.fund}<br />{letter(pair.right_index)} · {right.name || right.fund}</h2>
    {amount == null ? <div className="my-6"><h3 className="text-xl font-semibold">本期无法比较</h3>
      <p className="mt-2 text-sm leading-6 text-theme-secondary">{sector && pair.current.overlap_percent != null ? '至少一方没有可用行业分类。可切回股票重合。' : '至少一方缺少已核验的份额关系或本期重仓表，不能将缺失视为零。'}</p></div> : <>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1">
        <strong className="text-4xl tracking-tight text-accent sm:text-5xl">{pct(amount)}</strong>
        <p className="text-sm leading-6">{rows.length} {sector ? '个' : '只'}共同{sector ? '行业' : '重仓股'}<br />
          {!sector && <span className="text-theme-secondary">{pair.previous && pair.change_pp != null ? `上季 ${pct(pair.previous.overlap_percent)} · ${delta(pair.change_pp)} 个百分点` : '上季无可比记录'}</span>}
        </p>
      </div>
      <p className="my-4 text-xs leading-5 text-theme-secondary">{sector ? `按 FundLive 分类，先汇总行业再取较小值。两侧已分类权重分别为 ${pct(left.classified_percent)}、${pct(right.classified_percent)}，未分类不参与匹配。` : '按交易市场和代码对齐，逐只取两侧较小权重再求和。占各自基金净值的比例，不放大到 100%。'}</p>
      {!rows.length ? <p className="mb-3 text-sm">样本中没有共同{sector ? '行业' : '股票'}，不代表全部资产没有重合。</p> : <div>
        <div className={cn(columns, 'text-theme-secondary')}><span className="text-left">{sector ? '行业' : '股票'}</span><span>{left.fund}</span><span>{right.fund}</span><span>计入</span></div>
        {rows.map(row => <div key={row.security || row.name} className={cn(columns, 'border-t border-[var(--card-border)]')}>
          <span className="text-left [overflow-wrap:anywhere]">{row.name}{row.security && <small className="block text-[11px] text-theme-muted">{row.security}</small>}</span>
          <span>{pct(row.left_percent)}</span><span>{pct(row.right_percent)}</span><strong className="text-accent">{pct(row.minimum_percent)}</strong>
        </div>)}
      </div>}
      {!sector && <details className="border-t border-[var(--card-border)] text-sm"><summary className="cursor-pointer py-3 font-semibold">各自独有的重仓股</summary>
        <div className="grid grid-cols-2 gap-4 text-xs sm:text-sm"><Only fund={left.fund} side={pair.current.left} /><Only fund={right.fund} side={pair.current.right} /></div>
      </details>}
      {!sector && !!pair.changes?.length && <details className="border-t border-[var(--card-border)]"><summary className="cursor-pointer py-3 text-sm font-semibold">与 {pair.previous?.period} 相比，哪些股票有变化？</summary>
        <p className="text-xs leading-5 text-theme-secondary">看每只股票计入的重合权重。横线表示不在该季共同样本中，不等于清仓。</p>
        <div className={columns}><span className="text-left">股票</span><span>上季</span><span>本季</span><span>百分点</span></div>
        {pair.changes.map(row => <div key={row.security} className={columns}><span className="text-left">{row.name}</span><span>{pct(row.previous_percent)}</span><span>{pct(row.current_percent)}</span><strong>{delta(row.change_pp)}</strong></div>)}
      </details>}
    </>}
  </Surface>
}

function Heatmap({ data, sector, selected, select }: { data: MatrixResult; sector: boolean; selected: Pair; select: (p: Pair) => void }) {
  const { nodes, pairs } = data
  const cell = (p: Pair, i: number, j: number) => {
    const amount = value(p, sector)
    const label = `${nodes[i].fund} 与 ${nodes[j].fund}，${amount == null ? '待核' : pct(amount)}`
    return <button key={`${i}-${j}`} type="button" aria-label={label} title={label} aria-pressed={selected === p}
      onClick={() => select(p)}
      style={amount == null ? undefined : { backgroundColor: `color-mix(in srgb, var(--accent-primary) ${Math.min(32, 6 + Number(amount) * 0.6)}%, var(--card-bg))` }}
      className={cn('min-h-12 rounded-lg text-[11px] font-semibold tabular-nums sm:min-h-14 sm:text-sm', amount == null && 'border border-dashed border-[var(--input-border)] text-theme-secondary', selected === p && 'ring-2 ring-[var(--accent-primary)] ring-inset', 'hover:underline')}>
      {amount == null ? '待核' : pct(amount)}
    </button>
  }
  return <div role="group" aria-label="基金重合矩阵" className="overflow-x-auto p-1">
    <div className="grid gap-1 sm:gap-1.5" style={{ gridTemplateColumns: `1rem repeat(${nodes.length}, minmax(3.25rem, 1fr))` }}>
      <span />{nodes.map((node, i) => <span key={node.fund} className="text-center text-sm font-bold">{letter(i)}</span>)}
      {nodes.map((node, i) => <div key={node.fund} className="contents">
        <span className="self-center text-sm font-bold">{letter(i)}</span>
        {nodes.map((other, j) => {
          const pair = pairs.find(p => p.left_index === Math.min(i,j) && p.right_index === Math.max(i,j))
          return pair ? cell(pair, i, j) : <span key={other.fund} className="self-center text-center text-theme-muted">—</span>
        })}
      </div>)}
    </div>
  </div>
}

export function Comparison({ data, replay, onPeriod }: { data: MatrixResult; replay: boolean; onPeriod: (period: string) => void }) {
  const detail = useRef<HTMLDivElement>(null)
  function select(pair: Pair) {
    setPicked(pair)
    if (window.innerWidth < 1024) requestAnimationFrame(() => {
      detail.current?.focus({ preventScroll: true })
      detail.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
    })
  }
  const [sector, setSector] = useState(false)
  const [picked, setPicked] = useState<Pair>()
  const { nodes, pairs } = data
  const selected = picked ?? pairs.reduce<Pair | undefined>((best, p) =>
    Number(value(p, sector) ?? -1) > Number(best ? (value(best, sector) ?? -1) : -1) ? p : best, pairs[0])
  const ready = sector ? pairs.filter(p => p.sector_overlap_percent != null).length : data.ready_pairs
  return <section className="mt-5 min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      {replay ? <p className="font-semibold text-accent">季报示例 · {data.period} · 非个人持仓</p> : <label>报告期 <select className="min-h-11 rounded-lg border border-[var(--input-border)] bg-surface px-2" value={data.period} onChange={e => onPeriod(e.target.value)}>
        {data.periods?.map(p => <option key={p}>{p}</option>)}</select></label>}
      <div className="flex rounded-lg border border-[var(--card-border)] bg-surface-subtle p-1">
        {['股票重合', '行业重合'].map((tab, i) => <button key={tab} aria-pressed={sector === !!i} className={cn('min-h-11 rounded-md px-4', sector === !!i ? 'bg-accent-soft font-semibold text-accent' : 'text-theme-secondary')} onClick={() => setSector(!!i)}>{tab}</button>)}
      </div>
    </div>
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <Surface padding="sm" className="min-w-0 space-y-4">
        <h2 className="font-semibold">{nodes.length === 1 ? '所选份额属于同一组合' : `${nodes.length} 组基金 · ${ready} / ${pairs.length} 对可比较`}</h2>
        {selected && <><Heatmap data={data} sector={sector} selected={selected} select={select} />
          <p className="text-xs leading-5 text-theme-secondary">{nodes.length > 5 && '左右滑动矩阵。'}点选格子查看明细。上下两半结果相同，不能相加。待核不是 0%。</p></>}
        <div className="divide-y divide-[var(--card-border)]">{nodes.map((node, i) => <div key={node.fund} className="flex items-center gap-3 py-2 text-sm">
          <strong className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-subtle">{letter(i)}</strong>
          <div className="min-w-0 grow">
            <p className="font-semibold">{node.name || '本期份额关系待核'}</p>
            <p className="text-xs leading-5 text-theme-secondary">{node.shares.join(' / ')}{node.shares.length > 1 && ' · 同组合已合并'} · {node.status === 'ready' ? `覆盖 ${pct(node.coverage_percent)}` : node.status === 'pending' ? '新版本待核' : '无可用重仓表'}</p>
          </div>
          {node.evidence && <a href={node.evidence.url} aria-label={`${node.fund} 披露原文`} title={`${node.evidence.published_on} · 第 ${node.evidence.pages} 页`} target="_blank" rel="noopener noreferrer" className="flex min-h-11 shrink-0 items-center text-xs text-accent hover:underline">原文<ArrowUpRight size={14} /></a>}
        </div>)}</div>
      </Surface>
      {selected && <div className="min-w-0 scroll-mt-24" ref={detail} tabIndex={-1}><PairDetail key={`${selected.left_index}-${selected.right_index}`} data={data} pair={selected} sector={sector} /></div>}
    </div>
  </section>
}
