'use client'

import { Suspense, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useSearchParams } from 'next/navigation'
import { useFund, useFundDashboard, useFundHistory, useFundHoldings, useTimeSeries } from '@/hooks/use-fund-data'
import { useMarketStatus, getSessionLabel, formatTimeUntil } from '@/hooks/use-market-status'
import { useUIPreferences } from '@/hooks/use-ui-preferences'
import { useCurrentUser } from '@/hooks/use-auth'
import { useUserWatchlistGroups, type WatchlistFundEntry } from '@/hooks/use-user-portfolio'
import { BrandHome } from '@/components/brand-home'
import { EstimateCard } from '@/components/estimate-card'
import Link from 'next/link'
import { FundSectorCard } from '@/components/fund-sector-card'
import { IntradayChart } from '@/components/intraday-chart'
import { FundHistoryTrend } from '@/components/fund-history-trend'
import { HoldingsTable } from '@/components/holdings-table'
import { TargetETFHoldingsCard } from '@/components/target-etf-holdings-card'
import { FundLoadingIndicator } from '@/components/loading-indicator'
import { ScrollReveal, ScrollRevealStack } from '@/components/scroll-reveal'
import { SiteFooter } from '@/components/site-footer'
import { AppTopBar } from '@/components/app-top-bar'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { StatusBanner } from '@/components/ui/status-banner'
import { EmptyState } from '@/components/ui/empty-state'
import { ValuationBasis } from '@/components/valuation-basis'
import { RefreshCw, Layers3, ArrowRight, MousePointer2, BookOpen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { summarizeReportPeriods } from '@/lib/fund-observation'
import { describeHoldingsProvenance } from '@/lib/fund-coverage'

// 默认基金 ID
const DEFAULT_FUND_ID = '005827'
const INITIAL_MINIMAL_WATCHLIST_COUNT = 4
const MINIMAL_WATCHLIST_BATCH_SIZE = 4

export default function Home() {
  return (
    <Suspense fallback={<BrandHome />}>
      <HomeWithSearchParams />
    </Suspense>
  )
}

function HomeWithSearchParams() {
  const searchParams = useSearchParams()
  const explicitFundId = searchParams.get('fund')?.trim() || ''
  const requestedFundId = explicitFundId || DEFAULT_FUND_ID
  const { user } = useCurrentUser()
  const { viewMode } = useUIPreferences()

  if (!explicitFundId && (!user || viewMode !== 'minimal')) {
    return <BrandHome userId={user?.id} />
  }

  return (
    <HomeContent
      key={requestedFundId}
      initialFundId={requestedFundId}
      hasExplicitFundParam={Boolean(explicitFundId)}
    />
  )
}

function HomeContent({
  initialFundId,
  hasExplicitFundParam,
}: {
  initialFundId: string
  hasExplicitFundParam: boolean
}) {
  // 当前选中的基金 ID
  const [currentFundId, setCurrentFundId] = useState<string>(initialFundId)

  const { viewMode, setViewMode } = useUIPreferences()
  const { user, isLoading: isUserLoading } = useCurrentUser()
  const shouldLoadWatchlist = isUserLoading || Boolean(user)
  const { watchlistGroups, isWatchlistLoading } = useUserWatchlistGroups(shouldLoadWatchlist ? (user?.id ?? null) : null)

  // React 18 useTransition 用于非阻塞更新
  const [isPending, startTransition] = useTransition()

  // 基金切换加载状态
  const [switchingFundId, setSwitchingFundId] = useState<string | null>(null)
  const [selectionError, setSelectionError] = useState<string | null>(null)
  const [hasExplicitFundSelection, setHasExplicitFundSelection] = useState(hasExplicitFundParam)
  const lastStableFundIdRef = useRef<string>(DEFAULT_FUND_ID)
  const switchingFundIdRef = useRef<string | null>(null)
  // 市场状态 hook
  const marketStatus = useMarketStatus()
  const isCallAuction = marketStatus.session === 'call_auction'

  const syncFundInUrl = (fundId: string) => {
    if (typeof window === 'undefined') {
      return
    }

    const url = new URL(window.location.href)
    // Explicitly choosing the default fund must still override the first watchlist entry.
    url.searchParams.set('fund', fundId)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const handleDashboardSuccess = (data: { estimate?: { fund_id?: string } }) => {
    const resolvedFundId = data?.estimate?.fund_id
    if (!resolvedFundId) return

    setSelectionError(null)
    lastStableFundIdRef.current = resolvedFundId
    if (switchingFundIdRef.current === resolvedFundId) {
      setSwitchingFundId(null)
    }
  }

  const handleDashboardError = (err: unknown) => {
    const failedFundId = switchingFundIdRef.current
    if (!failedFundId) return

    const message = err instanceof Error ? err.message : '加载失败'
    setSelectionError(`基金 ${failedFundId} 加载失败：${message}`)
    setSwitchingFundId(null)

    startTransition(() => {
      setCurrentFundId(lastStableFundIdRef.current)
      syncFundInUrl(lastStableFundIdRef.current)
    })
  }

  const shouldShowMinimalWatchlist = viewMode === 'minimal' && shouldLoadWatchlist
  const minimalWatchlistFunds = useMemo(() => {
    const seen = new Set<string>()
    const entries: WatchlistFundEntry[] = []

    for (const group of watchlistGroups) {
      for (const item of group.funds) {
        if (!item.fund_id || seen.has(item.fund_id)) {
          continue
        }
        seen.add(item.fund_id)
        entries.push(item)
      }
    }

    return entries
  }, [watchlistGroups])
  const firstWatchlistFundId = minimalWatchlistFunds[0]?.fund_id
  const displayFundId = !hasExplicitFundSelection && user && firstWatchlistFundId
    ? firstWatchlistFundId
    : currentFundId
  const currentWatchlistIndex = minimalWatchlistFunds.findIndex((item) => item.fund_id === displayFundId)
  const canNavigateWatchlist = Boolean(user && minimalWatchlistFunds.length > 1)
  const watchlistPositionLabel = currentWatchlistIndex >= 0
    ? `自选 ${currentWatchlistIndex + 1}/${minimalWatchlistFunds.length}`
    : `自选 ${minimalWatchlistFunds.length}`

  // SWR 数据获取 hooks - 首页统一用 dashboard 快照，避免卡片与图表分叉
  const {
    fund,
    estimate,
    sectorSnapshot,
    themeSnapshot,
    classificationOverride,
    cacheStatus,
    isLoading: isDashboardLoading,
    isError: isDashboardError,
    isValidating,
    mutate: refreshDashboard,
    isTrading,
    refreshInterval,
    isWarming: isDashboardWarming,
  } = useFundDashboard(isCallAuction ? null : displayFundId, {
    onSuccess: handleDashboardSuccess,
    onError: handleDashboardError,
  })
  const {
    timeSeries,
    displayDate,
    isHistorical,
    officialClose,
    isLoading: isTimeSeriesLoading,
    isError: isTimeSeriesError,
    mutate: refreshTimeSeries,
  } = useTimeSeries(isCallAuction ? null : displayFundId)
  const {
    fund: holdingsFund,
    isLoading: isFundInfoLoading,
    isError: isHoldingsError,
    cacheStatus: holdingsCache,
    mutate: refreshHoldings,
    holdings: resolvedHoldings,
    displayItems: holdingsDisplayItems,
    displayLevel: holdingsDisplayLevel,
    dataSource: holdingsDataSource,
    lookthroughAvailable,
  } = useFundHoldings(displayFundId)

  const [manualRefresh, setManualRefresh] = useState(false)
  const [historyDays, setHistoryDays] = useState(30)
  const {
    history: historySeries, points: historyPoints, isLoading: isHistoryLoading,
    isStale: isHistoryStale, error: historyError, mutate: refreshHistory,
  } = useFundHistory(displayFundId, historyDays)

  // 切换基金时使用 transition 避免阻塞
  const handleFundSelect = (fundId: string) => {
    if (shouldShowMinimalWatchlist) setViewMode('professional')
    if (fundId === displayFundId && !selectionError && hasExplicitFundSelection) return

    setHasExplicitFundSelection(true)

    setSelectionError(null)
    setSwitchingFundId(fundId)
    syncFundInUrl(fundId)

    startTransition(() => {
      setCurrentFundId(fundId)
    })
  }

  const handleNextWatchlistFund = () => {
    if (minimalWatchlistFunds.length === 0) return

    const nextIndex = currentWatchlistIndex >= 0
      ? (currentWatchlistIndex + 1) % minimalWatchlistFunds.length
      : 0
    const nextFundId = minimalWatchlistFunds[nextIndex]?.fund_id
    if (nextFundId) {
      handleFundSelect(nextFundId)
    }
  }

  const handleOpenProfessionalFund = (fundId: string) => {
    handleFundSelect(fundId)
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: 'smooth' })
      })
    }
  }

  const isFundSwitching = Boolean(
    !isCallAuction &&
    switchingFundId &&
    (isDashboardLoading || isDashboardWarming || estimate?.fund_id !== switchingFundId)
  )

  // 超时自动关闭加载指示器（防止无限加载）
  useEffect(() => {
    switchingFundIdRef.current = switchingFundId
  }, [switchingFundId])

  useEffect(() => {
    if (isFundSwitching && !isDashboardWarming) {
      const timeout = window.setTimeout(() => {
        setSwitchingFundId(null)
      }, 15000)
      return () => window.clearTimeout(timeout)
    }
  }, [isDashboardWarming, isFundSwitching, switchingFundId])

  const handleRefresh = async () => {
    setSelectionError(null)
    setManualRefresh(true)
    try {
      const requests = [refreshHoldings(), refreshHistory()]
      await Promise.allSettled(isCallAuction ? requests : [...requests, refreshDashboard(), refreshTimeSeries()])
    } finally {
      setManualRefresh(false)
    }
  }

  const warmupNotice = isDashboardWarming
    ? `正在更新基金 ${displayFundId} 的数据，稍后自动重试。`
    : cacheStatus === 'warming'
      ? `基金 ${displayFundId} 的资料正在同步，页面会自动更新。`
      : ''
  const activeEstimate = !isCallAuction && estimate?.fund_id === displayFundId ? estimate : undefined
  const activeFund = fund?.id === displayFundId ? fund : holdingsFund?.id === displayFundId ? holdingsFund : undefined
  const holdingsProvenance = describeHoldingsProvenance(holdingsDataSource)
  const siblingHoldingsId = holdingsDisplayLevel === 'stock_layer' && holdingsFund?.id === displayFundId && holdingsProvenance.kind === 'portfolio_share'
    ? holdingsProvenance.sourceFundId
    : undefined
  const siblingEstimateId = activeEstimate?.data_source?.match(/^同基金份额披露持仓（(\d{6})）$/)?.[1]
  const reportPeriod = summarizeReportPeriods(holdingsDisplayItems) ?? summarizeReportPeriods(resolvedHoldings)
  const activeTimeSeries = isCallAuction ? [] : timeSeries
  const activeLastUpdated = activeEstimate?.calculated_at ? new Date(activeEstimate.calculated_at) : null
  const warmupDetailText = isDashboardWarming
    ? '正在自动重试，等待数据源更新'
    : isCallAuction
      ? '集合竞价中，等待 09:30 开盘后更新基金数据'
      : warmupNotice

  const holdingsLoading = isFundInfoLoading || holdingsCache === 'warming'
  const holdingsStatus = holdingsLoading ? '读取中' : isHoldingsError ? '暂不可用' : '暂无数据'
  const estimateStatus = isDashboardLoading || isDashboardWarming ? '读取中' : isDashboardError ? '暂不可用' : '暂无数据'
  const history = (
    <FundHistoryTrend
      points={historyPoints}
      dateCheck={historySeries?.date_check}
      days={historyDays}
      onDaysChange={setHistoryDays}
      isLoading={isHistoryLoading}
      error={historyError}
      isStale={isHistoryStale}
      onRetry={() => { void refreshHistory().catch(() => undefined) }}
      title={`近 ${historyDays} 日官方净值`}
      description="按最近公布的净值记录计算，不含盘中估算。"
      className="min-w-0 rounded-2xl bg-[var(--card-bg)]"
    />
  )
  const marketStatusLabel = !marketStatus.mounted
    ? '正在读取…'
    : marketStatus.isTrading
      ? '交易中'
      : getSessionLabel(marketStatus.session)

  return (
    <div className="min-h-[100dvh]">
      {/* 基金切换全屏加载指示器 */}
      <FundLoadingIndicator
        isVisible={isFundSwitching}
        fundName={fund?.name}
        detailText={warmupDetailText}
      />
      <AppTopBar currentFundId={displayFundId} onFundSelect={handleFundSelect} />
      <main id="main-content" className="mx-auto w-full max-w-[1600px] px-3 pb-8 pt-3 sm:px-5 sm:pt-5 xl:px-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:mb-5">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-lg font-semibold text-theme-primary sm:text-2xl">{shouldShowMinimalWatchlist ? '自选概览' : '基金估值'}</h1>
            <span className="flex items-center gap-1.5 text-xs text-theme-secondary sm:text-sm">
              <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', marketStatus.isTrading ? 'bg-[var(--accent-primary)]' : 'bg-[var(--text-muted)]')} />
              {marketStatusLabel}
            </span>
            {marketStatus.mounted && !marketStatus.isTrading && marketStatus.timeUntilNextSession > 0 && (
              <span className="hidden text-xs text-theme-muted md:inline">距开盘 {formatTimeUntil(marketStatus.timeUntilNextSession)}</span>
            )}
            {isTrading && refreshInterval > 0 && <span className="hidden text-xs text-theme-muted md:inline">每 {refreshInterval / 1000} 秒刷新</span>}
          </div>
          <div className="flex items-center gap-2">
            <Link href="/methodology" className="inline-flex min-h-11 items-center gap-2 px-1 text-xs text-theme-secondary hover:text-accent sm:mr-2 sm:text-sm">
              <BookOpen aria-hidden="true" className="hidden h-4 w-4 sm:block" />数据口径
            </Link>
            {!shouldShowMinimalWatchlist && <button type="button" className="desk-button w-11" aria-label="手动刷新" title="手动刷新" disabled={manualRefresh} onClick={handleRefresh}>
              <RefreshCw aria-hidden="true" className={cn('h-4 w-4', manualRefresh && 'animate-spin')} />
            </button>}
          </div>
        </div>
        {!shouldShowMinimalWatchlist && !isCallAuction && isDashboardError && !selectionError && (
          <StatusBanner className="mb-4" tone="warning">
            {activeEstimate ? '估值更新失败，保留上次读取的结果。' : '估值暂时无法读取，可手动刷新。'}
          </StatusBanner>
        )}
        {selectionError && (
          <StatusBanner className="mb-6" tone="warning" onDismiss={() => setSelectionError(null)}>
            {selectionError}
          </StatusBanner>
        )}
        {warmupNotice && !isCallAuction && (
          <StatusBanner
            className="mb-6"
            tone="info"
            icon={<RefreshCw className={cn('h-4 w-4', isDashboardWarming ? 'animate-spin' : '')} />}
          >
            {warmupNotice}
          </StatusBanner>
        )}
        {/* 加载过渡状态指示 */}
        {isPending && (
          <div role="status" aria-live="polite" className="fixed left-1/2 top-20 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-2 text-sm text-theme-secondary shadow-lg">
            <RefreshCw className="w-4 h-4 animate-spin" />
            切换中...
          </div>
        )}

        {viewMode === 'minimal' ? (
          /* ===== Minimal Mode ===== */
          shouldShowMinimalWatchlist ? (
            <MinimalWatchlistGrid
              key={minimalWatchlistFunds.map((item) => item.fund_id).join('|')}
              funds={minimalWatchlistFunds}
              isLoading={isUserLoading || isWatchlistLoading}
              isCallAuction={isCallAuction}
              onOpenProfessionalFund={handleOpenProfessionalFund}
            />
          ) : (
            <ScrollReveal className="flex min-h-[60vh] items-center justify-center" variant="scale-in">
              <EstimateCard
                fundId={displayFundId}
                estimate={activeEstimate}
                fund={activeFund}
                isLoading={isCallAuction ? isFundInfoLoading : isDashboardLoading}
                isCallAuction={isCallAuction}
                isValidating={isValidating}
                lastUpdated={activeLastUpdated}
                className="w-full max-w-2xl"
              />
            </ScrollReveal>
          )
        ) : (
          /* ===== Professional Mode ===== */
          <div className="space-y-4 sm:space-y-5">
            <div className="valuation-desk grid min-w-0 grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-[minmax(21rem,0.8fr)_minmax(0,1.35fr)]">
              <EstimateCard
                fundId={displayFundId}
                estimate={activeEstimate}
                fund={activeFund}
                isLoading={isCallAuction ? holdingsLoading : isDashboardLoading}
                isCallAuction={isCallAuction}
                isValidating={isValidating}
                lastUpdated={activeLastUpdated}
                action={canNavigateWatchlist && (
                  <ActionButton type="button" variant="subtle" title={watchlistPositionLabel} onClick={handleNextWatchlistFund} className="min-h-11 shrink-0">
                    下一只<ArrowRight className="h-4 w-4" />
                  </ActionButton>
                )}
              />
              {isCallAuction ? history : (
                <IntradayChart
                  timeSeries={activeTimeSeries}
                  estimate={activeEstimate}
                  isLoading={isTimeSeriesLoading}
                  error={isTimeSeriesError}
                  displayDate={displayDate}
                  isHistorical={isHistorical}
                  officialClose={officialClose}
                  siblingEstimateSource={siblingEstimateId ? activeEstimate?.data_source : undefined}
                  estimateDisclosurePeriod={siblingEstimateId && siblingEstimateId === siblingHoldingsId ? reportPeriod : undefined}
                  className="min-w-0 rounded-2xl"
                />
              )}
              <ValuationBasis
                fundId={displayFundId}
                estimate={activeEstimate}
                items={holdingsDisplayItems}
                reportPeriod={reportPeriod}
                targetLayer={holdingsDisplayLevel === 'target_layer'}
                auction={isCallAuction}
                holdingsStatus={holdingsStatus}
                estimateStatus={estimateStatus}
              />
              {!isCallAuction && history}
              {isCallAuction && (
                <div className="min-w-0">
                  <HoldingsTable displayLevel={holdingsDisplayLevel} items={holdingsDisplayItems} lookthroughAvailable={lookthroughAvailable}
                    holdingsProvenance={holdingsProvenance} reportPeriod={reportPeriod} isCallAuction isLoading={holdingsLoading} error={isHoldingsError} />
                </div>
              )}
            </div>

            <FundSectorCard
              key={displayFundId}
              fund={activeFund}
              sectorSnapshot={sectorSnapshot?.fund_id === displayFundId ? sectorSnapshot : undefined}
              themeSnapshot={themeSnapshot?.fund_id === displayFundId ? themeSnapshot : undefined}
              classificationOverride={classificationOverride?.fund_id === displayFundId ? classificationOverride : undefined}
              isLoading={!isCallAuction && isDashboardLoading}
              error={!isCallAuction && isDashboardError}
              isPaused={isCallAuction}
              onRetry={() => { void refreshDashboard().catch(() => undefined) }}
              onClassificationOverrideUpdated={() => {
                void refreshDashboard()
              }}
            />

            {!isCallAuction && (
              <HoldingsTable
                estimate={activeEstimate}
                displayLevel={holdingsDisplayLevel}
                items={holdingsDisplayItems}
                holdingsProvenance={holdingsProvenance}
                reportPeriod={reportPeriod}
                lookthroughAvailable={lookthroughAvailable}
                isLoading={holdingsLoading}
                error={isHoldingsError}
              />
            )}

            {holdingsDisplayLevel === 'target_layer' && resolvedHoldings.length > 0 && (
              <TargetETFHoldingsCard
                targetName={holdingsDisplayItems[0]?.name}
                holdings={resolvedHoldings}
              />
            )}

          </div>
        )}
      </main>

      <SiteFooter className="mt-12" compact />
    </div>
  )
}

function MinimalWatchlistGrid({
  funds,
  isLoading,
  isCallAuction,
  onOpenProfessionalFund,
}: {
  funds: WatchlistFundEntry[]
  isLoading: boolean
  isCallAuction: boolean
  onOpenProfessionalFund: (fundId: string) => void
}) {
  const [visibleCount, setVisibleCount] = useState(INITIAL_MINIMAL_WATCHLIST_COUNT)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  const hasMore = visibleCount < funds.length
  const visibleFunds = funds.slice(0, visibleCount)

  useEffect(() => {
    if (!hasMore) {
      return
    }

    const element = sentinelRef.current
    if (!element) {
      return
    }

    if (typeof IntersectionObserver === 'undefined') {
      const frame = window.requestAnimationFrame(() => {
        setVisibleCount((count) => Math.min(count + MINIMAL_WATCHLIST_BATCH_SIZE, funds.length))
      })
      return () => window.cancelAnimationFrame(frame)
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting || entry.intersectionRatio > 0) {
          setVisibleCount((count) => Math.min(count + MINIMAL_WATCHLIST_BATCH_SIZE, funds.length))
        }
      },
      { rootMargin: '220px 0px', threshold: 0 }
    )

    observer.observe(element)
    return () => observer.disconnect()
  }, [funds.length, hasMore, visibleCount])

  if (isLoading) {
    return (
      <ScrollRevealStack className="grid gap-6 md:grid-cols-2" itemClassName="h-full" stagger={70}>
        {Array.from({ length: INITIAL_MINIMAL_WATCHLIST_COUNT }).map((_, index) => (
          <MinimalWatchlistCardSkeleton key={index} />
        ))}
      </ScrollRevealStack>
    )
  }

  if (funds.length === 0) {
    return (
      <ScrollReveal className="min-h-[60vh]" variant="scale-in">
        <EmptyState
          icon={<Layers3 className="h-10 w-10" />}
          title="还没有自选基金"
          description="添加后会在这里显示估值卡片。"
          action={<ActionButton href="/watchlist" variant="primary">去添加自选</ActionButton>}
        />
      </ScrollReveal>
    )
  }

  return (
    <div className="space-y-6">
      <ScrollReveal className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs font-semibold tracking-[0.22em] text-theme-muted">自选</div>
          <h2 className="mt-2 text-2xl font-semibold text-theme-primary sm:text-3xl">自选基金</h2>
        </div>
        <div className="text-sm tabular-nums text-theme-secondary">
          {visibleFunds.length}/{funds.length}
        </div>
      </ScrollReveal>

      <ScrollRevealStack className="grid gap-6 md:grid-cols-2" itemClassName="h-full" stagger={70}>
        {visibleFunds.map((item) => (
          <MinimalWatchlistEstimateCard
            key={item.fund_id}
            fundId={item.fund_id}
            isCallAuction={isCallAuction}
            onOpenProfessionalFund={onOpenProfessionalFund}
          />
        ))}
      </ScrollRevealStack>

      <div ref={sentinelRef} className="flex min-h-12 items-center justify-center text-sm text-theme-muted">
        {hasMore ? '加载更多' : '全部显示'}
      </div>
    </div>
  )
}

function MinimalWatchlistEstimateCard({
  fundId,
  isCallAuction,
  onOpenProfessionalFund,
}: {
  fundId: string
  isCallAuction: boolean
  onOpenProfessionalFund: (fundId: string) => void
}) {
  const {
    estimate,
    fund,
    isLoading,
    isValidating,
  } = useFundDashboard(isCallAuction ? null : fundId)
  const { fund: auctionFund, isLoading: isAuctionFundLoading } = useFund(isCallAuction ? fundId : null)
  const displayedFund = isCallAuction ? auctionFund : fund
  const lastUpdated = estimate?.calculated_at ? new Date(estimate.calculated_at) : null

  return (
    <button
      type="button"
      onClick={() => onOpenProfessionalFund(fundId)}
      className={cn(
        'group block h-full w-full rounded-xl text-left transition-all duration-200',
        'hover:-translate-y-1 hover:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45'
      )}
      aria-label={`查看 ${displayedFund?.name || estimate?.fund_name || fundId} 详情`}
    >
      <div className="relative h-full">
        <EstimateCard
          fundId={fundId}
          estimate={isCallAuction ? undefined : estimate}
          fund={displayedFund}
          isLoading={isCallAuction ? isAuctionFundLoading : isLoading}
          isCallAuction={isCallAuction}
          isValidating={isValidating}
          lastUpdated={isCallAuction ? null : lastUpdated}
          className="h-full min-h-[25rem]"
        />
        <div className="pointer-events-none absolute bottom-4 right-4 inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent opacity-0 shadow-none transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          <MousePointer2 className="h-3.5 w-3.5" />
          查看详情
        </div>
      </div>
    </button>
  )
}

function MinimalWatchlistCardSkeleton() {
  return (
    <Surface padding="lg" radius="lg" className="h-full min-h-[25rem] overflow-hidden">
      <div className="h-6 w-2/3 rounded-full bg-[var(--input-bg)]" />
      <div className="mt-3 h-4 w-28 rounded-full bg-[var(--input-bg)]" />
      <div className="mt-10 flex items-center gap-4">
        <div className="h-14 w-14 rounded-full bg-[var(--input-bg)]" />
        <div className="h-14 w-44 rounded-full bg-[var(--input-bg)]" />
      </div>
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        <div className="h-24 rounded-xl bg-[var(--input-bg)]" />
        <div className="h-24 rounded-xl bg-[var(--input-bg)]" />
      </div>
      <div className="mt-8 h-4 w-48 rounded-full bg-[var(--input-bg)]" />
    </Surface>
  )
}
