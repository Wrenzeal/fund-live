'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useFund, useFundDashboard, useFundHistory, useFundHoldings, useTimeSeries } from '@/hooks/use-fund-data'
import { useMarketStatus, getSessionLabel, formatTimeUntil } from '@/hooks/use-market-status'
import { useUIPreferences } from '@/hooks/use-ui-preferences'
import { useCurrentUser } from '@/hooks/use-auth'
import { useUserWatchlistGroups, type WatchlistFundEntry } from '@/hooks/use-user-portfolio'
import { FundDetailHeader } from '@/components/fund-detail-header'
import { EstimateCard } from '@/components/estimate-card'
import Link from 'next/link'
import { FundSectorCard } from '@/components/fund-sector-card'
import { IntradayChart } from '@/components/intraday-chart'
import { FundHistoryTrend } from '@/components/fund-history-trend'
import { HoldingsTable } from '@/components/holdings-table'
import { TargetETFHoldingsCard } from '@/components/target-etf-holdings-card'
import { ScrollReveal, ScrollRevealStack } from '@/components/scroll-reveal'
import { SiteFooter } from '@/components/site-footer'
import { AppTopBar } from '@/components/app-top-bar'
import { ActionButton } from '@/components/ui/action-button'
import { Surface } from '@/components/ui/surface'
import { StatusBanner } from '@/components/ui/status-banner'
import { EmptyState } from '@/components/ui/empty-state'
import { FundContribution } from '@/components/fund-contribution'
import { contributionTableEstimate, fundContribution } from '@/lib/fund-contribution'
import { ValuationBasis } from '@/components/valuation-basis'
import { RefreshCw, Layers3, ArrowRight, MousePointer2, BookOpen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { summarizeReportPeriods } from '@/lib/fund-observation'
import { describeHoldingsProvenance } from '@/lib/fund-coverage'

const INITIAL_MINIMAL_WATCHLIST_COUNT = 4
const MINIMAL_WATCHLIST_BATCH_SIZE = 4

export function FundWorkspace({ initialFundId: displayFundId, initialName = '', standalone = false }: {
  initialFundId: string
  initialName?: string
  standalone?: boolean
}) {
  const router = useRouter()
  const { viewMode } = useUIPreferences()
  const { user, isLoading: isUserLoading } = useCurrentUser()
  const { watchlistGroups, isWatchlistLoading } = useUserWatchlistGroups(user?.id ?? null)
  const [isPending, startTransition] = useTransition()
  const marketStatus = useMarketStatus()
  const isCallAuction = marketStatus.session === 'call_auction'
  const shouldShowMinimalWatchlist = !displayFundId
  const compact = !standalone && viewMode === 'minimal'
  const selectedId = displayFundId || null
  const watchlistFunds = useMemo(() => {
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
  const currentWatchlistIndex = watchlistFunds.findIndex((item) => item.fund_id === displayFundId)
  const canNavigateWatchlist = Boolean(user && watchlistFunds.length > 1)
  const watchlistPositionLabel = currentWatchlistIndex >= 0
    ? `自选 ${currentWatchlistIndex + 1}/${watchlistFunds.length}`
    : `自选 ${watchlistFunds.length}`

  // Keep the estimate and sector panels on the same dashboard snapshot.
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
  } = useFundDashboard(isCallAuction ? null : selectedId)
  const {
    timeSeries,
    displayDate,
    isHistorical,
    officialClose,
    isLoading: isTimeSeriesLoading,
    isError: isTimeSeriesError,
    mutate: refreshTimeSeries,
  } = useTimeSeries(isCallAuction ? null : selectedId)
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
  } = useFundHoldings(selectedId)

  const [manualRefresh, setManualRefresh] = useState(false)
  const [historyDays, setHistoryDays] = useState(30)
  const {
    history: historySeries, points: historyPoints, isLoading: isHistoryLoading,
    isStale: isHistoryStale, error: historyError, mutate: refreshHistory,
  } = useFundHistory(selectedId, historyDays)

  // Route identity owns all data keys. Back/forward and watchlist changes cannot
  // put the previous fund's values under a new heading.
  const handleFundSelect = (fundId: string) => {
    if (fundId === displayFundId || !/^\d{6}$/.test(fundId)) return
    startTransition(() => router.push(`/fund/${fundId}`))
  }

  const handleNextWatchlistFund = () => {
    if (watchlistFunds.length === 0) return

    const nextIndex = currentWatchlistIndex >= 0
      ? (currentWatchlistIndex + 1) % watchlistFunds.length
      : 0
    const nextFundId = watchlistFunds[nextIndex]?.fund_id
    if (nextFundId) {
      handleFundSelect(nextFundId)
    }
  }

  const handleRefresh = async () => {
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
  const navFirst = isCallAuction || (standalone && !isTimeSeriesLoading && activeTimeSeries.length === 0)
  const activeLastUpdated = activeEstimate?.calculated_at ? new Date(activeEstimate.calculated_at) : null
  const name = activeFund?.name || activeEstimate?.fund_name || initialName
  const published = historyPoints.at(-1)
  const latestNAV = historySeries?.date_check !== 'unverified' && !isHistoryStale && !historyError
    && published?.date && Number(published.net_asset_val) > 0 ? published : undefined

  const holdingsLoading = isFundInfoLoading || holdingsCache === 'warming'
  const holdingsStatus = holdingsLoading ? '读取中' : isHoldingsError ? '暂不可用' : '暂无数据'
  const estimateStatus = isDashboardLoading || isDashboardWarming ? '读取中' : isDashboardError ? '暂不可用' : '暂无数据'
  const contribution = standalone ? fundContribution({
    fundId: displayFundId,
    holdingsFundId: holdingsFund?.id,
    holdingsSource: holdingsDataSource,
    targetLayer: holdingsDisplayLevel === 'target_layer',
    items: holdingsDisplayItems,
    estimate: activeEstimate,
    market: marketStatus,
    loading: holdingsLoading || isDashboardLoading || isDashboardWarming || marketStatus.isLoading,
    failed: isHoldingsError || isDashboardError || Boolean(marketStatus.error),
    stale: cacheStatus === 'stale' || holdingsCache === 'stale',
  }) : undefined
  const tableEstimate = contribution ? contributionTableEstimate(contribution, activeEstimate) : activeEstimate
  const disclosures = (
    <div className="min-w-0 scroll-mt-32" id="disclosures">
      <HoldingsTable estimate={tableEstimate} displayLevel={holdingsDisplayLevel} items={holdingsDisplayItems}
        lookthroughAvailable={lookthroughAvailable} holdingsProvenance={holdingsProvenance} reportPeriod={reportPeriod}
        isCallAuction={isCallAuction} isLoading={holdingsLoading} error={isHoldingsError} />
    </div>
  )
  const history = (
    <div id="nav-history" className="min-w-0 scroll-mt-32">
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
        className="h-full min-w-0 rounded-2xl bg-[var(--card-bg)]"
      />
    </div>
  )
  const marketStatusLabel = !marketStatus.mounted
    ? '正在读取…'
    : marketStatus.isTrading
      ? '交易中'
      : getSessionLabel(marketStatus.session)

  return (
    <div className="min-h-[100dvh]">
      <AppTopBar currentFundId={displayFundId} onFundSelect={handleFundSelect} />
      <main id="main-content" className={cn('mx-auto w-full px-3 pb-8 pt-3 sm:px-5 sm:pt-5 xl:px-8', standalone ? 'max-w-[1440px]' : 'max-w-[1600px]')}>
        {standalone ? <FundDetailHeader id={displayFundId} name={name} category={activeFund?.category_name}
          market={marketStatusLabel} refreshing={manualRefresh} refresh={handleRefresh} /> : (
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
        )}
        {!shouldShowMinimalWatchlist && !isCallAuction && isDashboardError && (
          <StatusBanner className="mb-4" tone="warning">
            {activeEstimate ? '估值更新失败，保留上次读取的结果。' : '估值暂时无法读取，可手动刷新。'}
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

        {compact || shouldShowMinimalWatchlist ? (
          /* ===== Minimal Mode ===== */
          shouldShowMinimalWatchlist ? (
            <MinimalWatchlistGrid
              key={watchlistFunds.map((item) => item.fund_id).join('|')}
              funds={watchlistFunds}
              isLoading={isUserLoading || isWatchlistLoading}
              isCallAuction={isCallAuction}
              onOpenProfessionalFund={handleFundSelect}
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
            <div id="overview" className="valuation-desk scroll-mt-32 grid min-w-0 grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-[minmax(21rem,0.8fr)_minmax(0,1.35fr)]">
              <EstimateCard
                fundId={displayFundId}
                estimate={activeEstimate}
                fund={activeFund}
                isLoading={isCallAuction ? holdingsLoading : isDashboardLoading}
                isCallAuction={isCallAuction}
                isValidating={isValidating}
                lastUpdated={activeLastUpdated}
                detail={standalone}
                seriesNotice={navFirst && !isCallAuction && activeEstimate ? (isTimeSeriesError ? '分时走势暂时无法读取，可手动刷新。' : '尚无分时记录，先看官方净值走势。') : undefined}
                published={latestNAV}
                action={canNavigateWatchlist && (
                  <ActionButton type="button" variant="subtle" title={watchlistPositionLabel} onClick={handleNextWatchlistFund} className="min-h-11 shrink-0">
                    下一只<ArrowRight className="h-4 w-4" />
                  </ActionButton>
                )}
              />
              {navFirst ? history : (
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
              {contribution ? (
                <FundContribution key={displayFundId} fundId={displayFundId} report={contribution} />
              ) : (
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
              )}
              {navFirst ? disclosures : history}
            </div>

            <div id="structure" className="scroll-mt-32">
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
            </div>
            {!navFirst && disclosures}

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
