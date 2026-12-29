'use client'

import { useState, useCallback, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useFundSearch } from '@/hooks/use-fund-data'
import { clearRecentSearches, recordFundSelection, toSearchSnapshot, useSearchPreferences } from '@/hooks/use-search-preferences'
import { cn } from '@/lib/utils'
import { Search, X, Loader2, RotateCcw } from 'lucide-react'
import { useDebounce } from '@/hooks/use-debounce'

interface FundSearchProps {
    onSelect: (fundId: string) => void
    currentFundId?: string
    className?: string
    variant?: 'icon' | 'toolbar' | 'primary' | 'custom'
    children?: React.ReactNode
    ariaLabel?: string
}

type SearchableFund = {
    id: string
    name: string
    type?: string
    manager?: string
    company?: string
    category_name?: string
    count?: number
}

const SAMPLE_FUNDS = [
    { id: '005827', name: '易方达蓝筹' },
    { id: '003095', name: '中欧医疗' },
    { id: '320007', name: '诺安成长' },
]

export function FundSearch({ onSelect, currentFundId, className, variant = 'icon', ariaLabel, children }: FundSearchProps) {
    const [inputValue, setInputValue] = useState('')
    const [isMounted, setIsMounted] = useState(false)
    const [overlayVisible, setOverlayVisible] = useState(false)
    const searchTitleId = useId()
    const expandedInputRef = useRef<HTMLInputElement | null>(null)
    const closeTimerRef = useRef<number | null>(null)
    const { recentFunds, quickSelectFunds } = useSearchPreferences()

    const debouncedQuery = useDebounce(inputValue, 300)
    const { results, isLoading, isQueryReady } = useFundSearch(debouncedQuery)

    const openSearch = useCallback(() => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current)
            closeTimerRef.current = null
        }

        setIsMounted(true)
        window.requestAnimationFrame(() => {
            setOverlayVisible(true)
            expandedInputRef.current?.focus({ preventScroll: true })
        })
    }, [])

    const trigger = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        if (variant !== 'toolbar') return
        const shortcut = (event: KeyboardEvent) => {
            if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return
            if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select,[role="textbox"]'))) return
            if (document.querySelector('dialog[open], [role="dialog"], [popover]:popover-open')) return
            event.preventDefault()
            openSearch()
        }
        document.addEventListener('keydown', shortcut)
        return () => document.removeEventListener('keydown', shortcut)
    }, [openSearch, variant])

    const closeSearch = useCallback(() => {
        setOverlayVisible(false)
        trigger.current?.focus({ preventScroll: true })

        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current)
        }

        closeTimerRef.current = window.setTimeout(() => {
            setIsMounted(false)
            closeTimerRef.current = null
        }, 260)
    }, [])

    const handleSelect = useCallback((fundId: string) => {
        onSelect(fundId)
        setInputValue('')
        closeSearch()
    }, [closeSearch, onSelect])

    const handleTrackedSelect = useCallback((fund: SearchableFund) => {
        recordFundSelection(toSearchSnapshot(fund))
        handleSelect(fund.id)
    }, [handleSelect])

    const fallbackFunds = quickSelectFunds.length > 0 ? quickSelectFunds : SAMPLE_FUNDS

    const handleClear = () => {
        setInputValue('')
        expandedInputRef.current?.focus()
    }

    const handleClearRecent = () => {
        clearRecentSearches()
    }

    useEffect(() => {
        if (!isMounted) {
            return
        }

        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'

        return () => {
            document.body.style.overflow = previousOverflow
        }
    }, [isMounted])

    useEffect(() => {
        if (!isMounted) {
            return
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                closeSearch()
            }
        }

        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [closeSearch, isMounted])

    useEffect(() => {
        return () => {
            if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current)
            }
        }
    }, [])

    const hasDebouncedQuery = Boolean(debouncedQuery.trim())
    const showResults = isQueryReady && results.length > 0
    const showQueryHint = hasDebouncedQuery && !isQueryReady
    const showEmpty = isQueryReady && !isLoading && !showResults
    const showDiscovery = !hasDebouncedQuery && !showResults

    return (
        <div className={cn('relative inline-flex', className)}>
            <button
                type="button"
                ref={trigger}
                onClick={openSearch}
                aria-keyshortcuts={variant === 'toolbar' ? '/' : undefined}
                className={cn(
                    variant === 'custom' ? 'inline-flex w-full items-center' : 'fund-search-trigger group inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border',
                    'transition-colors duration-160',
                    variant === 'toolbar' && 'lg:w-52 lg:justify-start lg:gap-2 lg:px-3',
                    variant === 'primary' && 'search-primary h-12 w-full justify-between px-4 font-semibold',
                    overlayVisible && 'ring-2 ring-[var(--input-focus)]/35'
                )}
                aria-label={ariaLabel ?? '搜索基金代码或名称'}
                title="搜索基金"
            >
                {variant === 'custom' ? children : <Search aria-hidden="true" className="h-5 w-5" />}
                {variant === 'toolbar' && <>
                    <span className="hidden text-sm lg:inline">搜索基金</span>
                    <kbd aria-hidden="true" className="ml-auto hidden rounded border border-[var(--card-border)] px-1.5 text-xs lg:inline">/</kbd>
                </>}
                {variant === 'primary' && <span>搜索基金代码或名称</span>}
            </button>

            {isMounted && typeof document !== 'undefined' && createPortal(
                <>
                    <div
                        className={cn(
                            'search-overlay-backdrop fixed inset-0 z-[80] transition-all duration-300 ease-out',
                            overlayVisible ? 'opacity-100' : 'opacity-0'
                        )}
                        onClick={closeSearch}
                    />

                    <section
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={searchTitleId}
                        className={cn(
                            'fixed left-3 right-3 top-4 z-[90] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-xl border border-[var(--card-border)]',
                            'search-expanded-panel shadow-none transition-all duration-300 ease-[cubic-bezier(.2,.8,.2,1)]',
                            'sm:left-1/2 sm:right-auto sm:top-20 sm:w-[min(48rem,calc(100vw-2rem))] sm:-translate-x-1/2',
                            overlayVisible ? 'translate-y-0 scale-100 opacity-100 blur-0' : 'translate-y-4 scale-[0.975] opacity-0 blur-[2px]'
                        )}
                    >
                        <div className="border-b border-[var(--card-border)] px-4 py-4 sm:px-5">
                            <div className="mb-3 flex items-center justify-between gap-4">
                                <div>
                                    <h2 id={searchTitleId} className="text-base font-bold text-theme-primary sm:text-lg">
                                        搜索基金
                                    </h2>
                                    <p className="mt-1 text-xs text-theme-muted">
                                        输入代码、名称或公司查看基金。
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={closeSearch}
                                    className="rounded-full border border-[var(--card-border)] bg-[var(--input-bg)]/80 p-2 text-theme-muted transition-colors hover:text-theme-primary"
                                    aria-label="关闭基金搜索"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="relative">
                                <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-theme-muted" />
                                <input
                                    ref={expandedInputRef}
                                    type="text"
                                    value={inputValue}
                                    onChange={(event) => setInputValue(event.target.value)}
                                    placeholder="例如 005827、蓝、易方达"
                                    className={cn(
                                        'w-full rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] py-4 pl-12 pr-12 text-base font-medium',
                                        'text-theme-primary placeholder:text-theme-muted focus:border-transparent focus:outline-none focus:ring-2 focus:ring-[var(--input-focus)]'
                                    )}
                                />
                                {inputValue && !isLoading && (
                                    <button
                                        type="button"
                                        onClick={handleClear}
                                        className="absolute right-4 top-1/2 -translate-y-1/2 text-theme-muted transition-colors hover:text-theme-primary"
                                        aria-label="清空搜索内容"
                                    >
                                        <X className="h-5 w-5" />
                                    </button>
                                )}
                                {isLoading && (
                                    <Loader2 className="absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-accent" />
                                )}
                            </div>
                        </div>

                        <div className="max-h-[calc(100dvh-12rem)] overflow-y-auto px-4 py-4 sm:max-h-[30rem] sm:px-5">
                            {showQueryHint && (
                                <div className="rounded-xl border border-[var(--card-border)] bg-[var(--input-bg)]/45 px-4 py-6 text-center text-sm leading-6 text-theme-secondary">
                                    中文名称可输入 1 个字；基金代码或英文至少输入 2 个字符。
                                </div>
                            )}

                            {showResults && (
                                <ul className="space-y-2">
                                    {results.map((fund) => (
                                        <li key={fund.id}>
                                            <FundSearchOption
                                                fund={fund}
                                                currentFundId={currentFundId}
                                                onSelect={handleTrackedSelect}
                                            />
                                        </li>
                                    ))}
                                </ul>
                            )}

                            {showEmpty && (
                                <div className="rounded-xl border border-dashed border-[var(--card-border)] bg-[var(--input-bg)]/45 px-4 py-8 text-center">
                                    <div className="text-sm font-semibold text-theme-primary">没有找到匹配基金</div>
                                    <p className="mt-2 text-xs leading-5 text-theme-muted">
                                        尝试输入 6 位基金代码、基金简称或基金公司。
                                    </p>
                                </div>
                            )}

                            {showDiscovery && (
                                <SearchDiscovery
                                    recentFunds={recentFunds}
                                    fallbackFunds={fallbackFunds}
                                    currentFundId={currentFundId}
                                    onSelect={handleTrackedSelect}
                                    onClearRecent={handleClearRecent}
                                />
                            )}
                        </div>
                    </section>
                </>,
                document.body
            )}
        </div>
    )
}

function FundSearchOption({
    fund,
    currentFundId,
    onSelect,
}: {
    fund: SearchableFund
    currentFundId?: string
    onSelect: (fund: SearchableFund) => void
}) {
    const meta = [fund.id, fund.manager, fund.company].filter(Boolean).join(' · ')

    return (
        <button
            type="button"
            onClick={() => onSelect(fund)}
            className={cn(
                'group w-full rounded-xl border px-4 py-3 text-left transition-all duration-200',
                'border-[var(--card-border)] bg-[var(--input-bg)]/62 hover:-translate-y-0.5 hover:border-[var(--accent-primary)]',
                'hover:shadow-none',
                currentFundId === fund.id && 'border-accent/30 bg-accent/10'
            )}
        >
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-theme-primary sm:text-base">
                        {fund.name}
                    </div>
                    <div className="mt-1 text-xs text-theme-muted">
                        {meta}
                    </div>
                </div>
                <div className="shrink-0 text-right">
                    {fund.type && (
                        <div className="rounded-full border border-accent/22 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-theme-primary">
                            {fund.type}
                        </div>
                    )}
                    {fund.category_name && (
                        <div className="mt-1 text-[11px] text-theme-muted">
                            {fund.category_name}
                        </div>
                    )}
                </div>
            </div>
        </button>
    )
}

function SearchDiscovery({
    recentFunds,
    fallbackFunds,
    currentFundId,
    onSelect,
    onClearRecent,
}: {
    recentFunds: SearchableFund[]
    fallbackFunds: SearchableFund[]
    currentFundId?: string
    onSelect: (fund: SearchableFund) => void
    onClearRecent: () => void
}) {
    return (
        <div className="space-y-5">
            {recentFunds.length > 0 && (
                <div>
                    <div className="mb-3 flex items-center justify-between gap-3">
                        <div>
                            <div className="text-sm font-semibold text-theme-primary">历史搜索</div>
                            <div className="mt-1 text-xs text-theme-muted">最近切换过的基金</div>
                        </div>
                        <button
                            type="button"
                            onClick={onClearRecent}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--input-bg)]/60 px-3 py-1.5 text-xs text-theme-muted transition-colors hover:text-theme-primary"
                        >
                            <RotateCcw className="h-3.5 w-3.5" />
                            清空
                        </button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                        {recentFunds.map((fund) => (
                            <CompactFundButton
                                key={fund.id}
                                fund={fund}
                                currentFundId={currentFundId}
                                onSelect={onSelect}
                            />
                        ))}
                    </div>
                </div>
            )}

            <div>
                <div className="mb-3">
                    <div className="text-sm font-semibold text-theme-primary">快速选择</div>
                    <div className="mt-1 text-xs text-theme-muted">常用基金会自动排在前面</div>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                    {fallbackFunds.map((fund) => (
                        <CompactFundButton
                            key={fund.id}
                            fund={fund}
                            currentFundId={currentFundId}
                            onSelect={onSelect}
                        />
                    ))}
                </div>
            </div>
        </div>
    )
}

function CompactFundButton({
    fund,
    currentFundId,
    onSelect,
}: {
    fund: SearchableFund
    currentFundId?: string
    onSelect: (fund: SearchableFund) => void
}) {
    return (
        <button
            type="button"
            onClick={() => onSelect(fund)}
            className={cn(
                'rounded-xl border border-[var(--card-border)] bg-[var(--input-bg)]/55 px-3 py-3 text-left transition-all duration-200',
                'hover:-translate-y-0.5 hover:border-[var(--accent-primary)] hover:text-theme-primary',
                currentFundId === fund.id && 'border-accent/30 bg-accent/10'
            )}
        >
            <div className="truncate text-sm font-semibold text-theme-primary">{fund.name}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-theme-muted">
                <span className="font-mono">{fund.id}</span>
                {typeof fund.count === 'number' && fund.count > 0 && (
                    <span className="rounded-full border border-[var(--card-border)] px-2 py-0.5">
                        {fund.count} 次
                    </span>
                )}
            </div>
        </button>
    )
}
