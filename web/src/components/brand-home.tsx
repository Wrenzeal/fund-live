'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, BookOpen, ChartNoAxesCombined, Search, Wallet } from 'lucide-react'
import { AppTopBar } from '@/components/app-top-bar'
import { FundSearch } from '@/components/fund-search'
import { SiteFooter } from '@/components/site-footer'
import { HomePortfolio } from '@/components/home-portfolio'
import { cn } from '@/lib/utils'
import { FundComparison } from '@/components/fund-comparison'
import { useGuestWatchlist } from '@/hooks/use-guest-watchlist'
import { useSearchPreferences } from '@/hooks/use-search-preferences'
import { useUserWatchlistGroups } from '@/hooks/use-user-portfolio'

const examples = [
  { id: '005827', name: '易方达蓝筹' },
  { id: '003095', name: '中欧医疗' },
  { id: '320007', name: '诺安成长' },
]

function QuickFunds({ userId }: { userId?: string }) {
  const { recentFunds } = useSearchPreferences()
  const guest = useGuestWatchlist()
  const local = !userId && guest.funds.length > 0
  const { watchlistGroups, isWatchlistLoading, groupsError } = useUserWatchlistGroups(userId ?? null)
  const saved = new Map<string, string>()
  for (const group of watchlistGroups) {
    for (const item of group.funds) {
      if (item.fund_id) saved.set(item.fund_id, item.fund?.name || item.fund_id)
      if (saved.size === 3) break
    }
    if (saved.size === 3) break
  }
  const funds = saved.size ? Array.from(saved, ([id, name]) => ({ id, name })) : local ? guest.funds.slice(0, 3) : recentFunds.length ? recentFunds : examples
  const label = saved.size ? '我的自选' : local ? '本机自选' : recentFunds.length ? '最近查看' : '试试看'
  return (
    <div className="mt-3">
      <nav aria-label={label} aria-busy={isWatchlistLoading} className="flex flex-wrap items-center gap-x-3 text-sm text-theme-muted">
        <span className="text-xs">{label}</span>
        {funds.map(({ id, name }) => (
          <Link key={id} href={`/fund/${encodeURIComponent(id)}`} title={`${name} · ${id}`}
            className="flex min-h-11 min-w-0 max-w-full items-center text-theme-secondary hover:text-accent">
            <span className="max-w-[12em] truncate border-b border-dotted border-current pb-0.5">{name}</span>
          </Link>
        ))}
      </nav>
      {userId && guest.funds.length > 0 && <Link href="/watchlist" className="inline-flex min-h-11 items-center gap-1 text-sm text-accent">本机还有 {guest.funds.length} 只自选，预览合并 <ArrowRight size={15} /></Link>}
      {userId && groupsError && <Link href="/watchlist" className="text-sm text-theme-muted underline">自选暂时无法读取，前往自选页重试</Link>}
    </div>
  )
}

export function BrandHome({ userId, comparing = false }: { userId?: string; comparing?: boolean }) {
  const router = useRouter()
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <AppTopBar />
      <main id="main-content" className={cn('mx-auto w-full max-w-[1272px] flex-1 sm:px-9', userId ? 'px-3 py-5 sm:py-9' : 'px-5 py-7 sm:py-12 xl:py-20')}>
        {userId && !comparing && <div className="mb-7 sm:mb-10">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-1">
            <h1 className="text-2xl font-bold tracking-tight text-theme-primary sm:text-3xl">我的基金</h1>
            <Link href="/holdings?tab=tools" className="inline-flex min-h-11 items-center gap-2 text-sm text-theme-secondary hover:text-accent">导入与对账 <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
          <HomePortfolio key={userId} userId={userId} />
        </div>}
        <div className="grid items-start gap-6 sm:gap-10 lg:grid-cols-[1fr_0.96fr] lg:gap-[6%]">
          <section className={cn('min-w-0', !userId && 'lg:py-7')}>
            {userId && !comparing ? <h2 className="mb-4 text-xl font-bold text-theme-primary">查基金</h2> : <>
              <p className="flex items-center gap-2 text-sm font-medium text-theme-secondary">
                <span aria-hidden="true" className="h-0.5 w-6 bg-accent" />不止涨了多少，更要知道为什么。
              </p>
              <h1 className="my-4 text-[clamp(2.35rem,10vw,3.8rem)] leading-[1.13] font-extrabold tracking-[-.055em] text-theme-primary sm:my-7 lg:text-[clamp(3.65rem,5.25vw,4.7rem)]">
                你的基金里，<br /><span className="text-accent">都装了什么？</span>
              </h1>
              <p className="mb-5 text-sm leading-6 text-theme-secondary sm:mb-8 sm:text-base">
                查盘中估值、官方净值和已披露持仓。{!userId && '无需登录。'}
              </p>
            </>}
            <FundSearch variant="custom" ariaLabel="在 FundLive 搜索基金" className="home-search flex w-full"
              onSelect={id => router.push(`/fund/${encodeURIComponent(id)}`)}>
              <Search size={20} aria-hidden="true" />输入基金名称或代码
              <span className="ml-auto flex h-11 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-on-accent">搜索<ArrowRight size={17} aria-hidden="true" /></span>
            </FundSearch>
            <QuickFunds userId={userId} />
          </section>
          <FundComparison />
        </div>
        <nav aria-label="常用功能" className="mt-7 grid border-y border-[var(--card-border)] sm:mt-12 md:grid-cols-3 xl:mt-16">
          {[
            { icon: ChartNoAxesCombined, title: '查看自选', body: '跟踪关注的基金', href: '/watchlist' },
            { icon: BookOpen, title: '读基金公告', body: '查阅季报和披露原文', href: '/observations' },
            { icon: Wallet, title: '核对持仓', body: '查看收益和交易记录', href: '/holdings' },
          ].map(({ icon: Icon, title, body, href }) => (
            <Link key={href} href={href} className="group flex items-center gap-4 border-[var(--card-border)] py-5 text-theme-primary not-last:border-b hover:text-accent md:my-6 md:py-2 md:not-first:pl-6 md:not-last:border-r md:not-last:border-b-0 md:not-last:pr-6 xl:gap-5 xl:not-first:pl-10 xl:not-last:pr-10">
              <Icon size={24} strokeWidth={1.6} aria-hidden="true" />
              <span><strong className="font-semibold sm:text-lg">{title}</strong><span className="mt-1 block text-sm text-theme-muted">{body}</span></span>
              <ArrowRight size={19} aria-hidden="true" className="ml-auto" />
            </Link>
          ))}
        </nav>
        <p className="mt-5 text-xs leading-6 text-theme-muted sm:text-sm">
          盘中估值仅供参考，实际净值以基金公司公布为准。 <Link className="inline-block underline underline-offset-4 hover:text-accent" href="/methodology">方法与数据来源</Link>
        </p>
      </main>
      <SiteFooter />
    </div>
  )
}
