'use client'

import { useState } from 'react'
import { Layers, List, SlidersHorizontal } from 'lucide-react'
import type { HoldingFilterMode, HoldingSortMode } from '@/lib/holding-display'
import { cn } from '@/lib/utils'

const sortOptions = [
  ['default', '默认顺序'], ['principal_desc', '剩余成本最多'], ['profit_desc', '当日增加最多'], ['profit_asc', '当日减少最多'],
  ['change_desc', '涨幅最大'], ['change_asc', '跌幅最大'], ['recent_desc', '最近记录'], ['count_desc', '记录笔数最多'],
] as const
const filterOptions = [
  ['all', '全部'], ['profit', '当日增加'], ['loss', '当日减少'], ['ready', '数据齐全'],
  ['partial', '待确认或待更新'], ['single', '只有一笔'], ['multiple', '多笔记录'],
] as const
const selectClass = 'min-h-11 rounded-xl border border-[var(--input-border)] bg-surface px-1.5 text-[13px] text-theme-primary hover:border-accent min-[360px]:text-sm sm:px-3'

interface HoldingsViewControlsProps {
  viewMode: 'aggregate' | 'detail'
  sortMode: HoldingSortMode
  filterMode: HoldingFilterMode
  showIncompleteOnly: boolean
  incompleteCount: number
  onViewModeChange: (mode: 'aggregate' | 'detail') => void
  onSortModeChange: (mode: HoldingSortMode) => void
  onFilterModeChange: (mode: HoldingFilterMode) => void
  onToggleIncompleteOnly: () => void
}

export function HoldingsViewControls({ viewMode, sortMode, filterMode, showIncompleteOnly, incompleteCount, onViewModeChange, onSortModeChange, onFilterModeChange, onToggleIncompleteOnly }: HoldingsViewControlsProps) {
  const [expanded, setExpanded] = useState(false)
  const filtered = filterMode !== 'all' || showIncompleteOnly
  return (
    <div role="group" aria-label="持仓列表选项" className="flex flex-wrap items-center gap-1.5 text-sm text-theme-secondary sm:gap-3">
      <div className="mr-auto inline-flex rounded-xl border border-[var(--card-border)] bg-surface-subtle p-0.5">
        {([['aggregate', '按基金', Layers], ['detail', '分笔明细', List]] as const).map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            aria-pressed={viewMode === id}
            onClick={() => onViewModeChange(id)}
            className={cn('inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-1.5 text-[13px] transition-colors min-[360px]:px-2 min-[360px]:text-sm sm:px-4',
              viewMode === id ? 'bg-surface font-semibold text-accent' : 'hover:text-theme-primary')}
          >
            <Icon className="hidden size-4 sm:block" aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <label className="inline-flex items-center gap-2">
        <span className="hidden sm:inline">排序</span>
        <select aria-label="持仓排序" className={selectClass} value={sortMode} onChange={event => onSortModeChange(event.target.value as HoldingSortMode)}>
          {sortOptions.map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select>
      </label>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="holding-filters"
        aria-label={filtered ? '筛选 · 已启用' : '筛选'}
        onClick={() => setExpanded(value => !value)}
        className={cn('inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border sm:px-3',
          filtered || expanded ? 'border-accent bg-accent-soft text-accent' : 'border-[var(--input-border)] bg-surface hover:border-accent')}
      >
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        <span className="hidden sm:inline">筛选{filtered && ' · 已启用'}</span>
      </button>
      <div id="holding-filters" hidden={!expanded} className="flex w-full [&[hidden]]:hidden flex-wrap items-center gap-x-5 gap-y-2 rounded-xl bg-surface-subtle p-3">
        <label className="flex items-center gap-2">范围
          <select aria-label="持仓筛选" className={selectClass} value={filterMode} onChange={event => onFilterModeChange(event.target.value as HoldingFilterMode)}>
            {filterOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
          <input className="size-4 accent-accent" type="checkbox" checked={showIncompleteOnly} onChange={onToggleIncompleteOnly} />
          仅看待处理（{incompleteCount}）
        </label>
      </div>
    </div>
  )
}
