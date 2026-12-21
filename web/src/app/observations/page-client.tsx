'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, ArrowUpRight, FileText, Search } from 'lucide-react'
import { AppTopBar } from '@/components/app-top-bar'
import { FundSearch } from '@/components/fund-search'
import { SiteFooter } from '@/components/site-footer'
import { Surface } from '@/components/ui/surface'
import { useSearchPreferences } from '@/hooks/use-search-preferences'
import { formatReportPeriod } from '@/lib/fund-observation'

export default function ObservationsPageClient({ directory = [] }: { directory?: { id: string; name: string; period: string }[] }) {
  const router = useRouter()
  const { recentFunds } = useSearchPreferences()
  const selectFund = (fundId: string) => router.push(`/observations/${encodeURIComponent(fundId)}`)

  return (
    <div className="min-h-[100dvh]">
      <AppTopBar onFundSelect={selectFund} />
      <main id="main-content" className="container mx-auto max-w-6xl space-y-7 px-4 py-6 sm:space-y-9 sm:px-6 sm:py-10 lg:px-8">
        <Surface as="section" tone="strong" aria-labelledby="observations-title" className="relative overflow-hidden border-l-4 border-l-accent sm:p-8">
          <header className="max-w-2xl">
            <p className="mb-3 inline-flex items-center gap-2 text-sm font-medium text-accent">
              <FileText aria-hidden="true" className="h-4 w-4" />公告与披露资料
            </p>
            <h1 id="observations-title" className="text-3xl font-semibold tracking-tight text-theme-primary sm:text-4xl">基金观察</h1>
            <p className="mt-3 text-sm leading-6 text-theme-secondary sm:text-base">
              查看基金和已披露持仓的近期公告，核对报告期、持仓覆盖及数据来源。
            </p>
          </header>
          <div className="mt-6 flex flex-col gap-4 border-t border-[var(--card-border)] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-base font-semibold text-theme-primary sm:text-lg">选择要观察的基金</h2>
            <FundSearch onSelect={selectFund} variant="primary" className="w-full shrink-0 sm:w-64" />
          </div>
        </Surface>

        {recentFunds.length > 0 && (
          <section aria-labelledby="recent-observations-title">
            <div className="mb-3 flex items-end justify-between gap-4 sm:mb-4">
              <div>
                <h2 id="recent-observations-title" className="text-lg font-semibold text-theme-primary sm:text-xl">最近查看</h2>
              </div>
              <span className="rounded-full border border-[var(--card-border)] bg-[var(--surface-subtle)] px-2.5 py-1 font-mono text-xs tabular-nums text-theme-secondary" aria-label={`最近查看 ${recentFunds.length} 个基金`}>
                {String(recentFunds.length).padStart(2, '0')}
              </span>
            </div>
            <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3" aria-label="最近查看的基金">
              {recentFunds.map((fund) => (
                <li key={fund.id}>
                  <Link
                    href={`/observations/${encodeURIComponent(fund.id)}`}
                    className="group flex min-h-[76px] items-center justify-between gap-4 rounded-lg border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-3.5 text-theme-primary transition-colors hover:border-[var(--accent-primary)] hover:bg-[var(--surface-subtle)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--input-focus)] sm:px-5"
                  >
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-semibold leading-5">{fund.name}</span>
                      <span className="mt-1.5 block font-mono text-xs tabular-nums text-theme-muted">{fund.id}</span>
                    </span>
                    <ArrowUpRight aria-hidden="true" className="h-4 w-4 shrink-0 text-theme-muted transition-colors group-hover:text-[var(--accent-primary)]" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {directory.length > 0 && (
          <section aria-labelledby="public-directory-title">
            <div className="mb-3 flex items-end justify-between gap-4 border-b border-[var(--card-border)] pb-3 sm:mb-4">
              <div>
                <h2 id="public-directory-title" className="text-lg font-semibold text-theme-primary sm:text-xl">公开基金资料</h2>
              </div>
              <span className="hidden text-xs text-theme-muted sm:block">补充入口 · 非完整目录</span>
            </div>
            <p className="mb-4 max-w-3xl text-sm leading-6 text-theme-secondary">
              这里列出来源状态完整的部分基金，顺序与投资表现无关。
            </p>
            <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {directory.map((fund) => (
                <li key={fund.id}>
                  <Link
                    href={`/observations/${fund.id}`}
                    className="group flex min-h-[76px] items-center justify-between gap-4 rounded-lg border border-[var(--card-border)] bg-[var(--surface-subtle)]/55 px-4 py-3.5 text-theme-primary transition-colors hover:border-[var(--accent-primary)] hover:bg-[var(--card-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--input-focus)] sm:px-5"
                  >
                    <span className="min-w-0">
                      <span className="block break-words text-sm font-medium leading-5">{fund.name}</span>
                      <span className="mt-1.5 block font-mono text-xs tabular-nums text-theme-muted">{fund.id} · 报告期 {formatReportPeriod(fund.period)}</span>
                    </span>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-theme-muted transition-colors group-hover:text-[var(--accent-primary)]" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <nav aria-label="相关数据工具" className="flex items-start gap-3 border-t border-[var(--card-border)] pt-5 text-sm leading-7 text-theme-secondary sm:pt-6">
          <Search aria-hidden="true" className="mt-1.5 h-4 w-4 shrink-0 text-[var(--accent-primary)]" />
          <p>
            其他数据工具：
            <Link href="/" className="mx-1 font-medium text-[var(--accent-primary)] underline decoration-[var(--accent-primary)]/40 underline-offset-4 hover:decoration-current">首页</Link>
            查看估值与持仓贡献；
            <Link href="/research" className="mx-1 font-medium text-[var(--accent-primary)] underline decoration-[var(--accent-primary)]/40 underline-offset-4 hover:decoration-current">研究</Link>
            查看市场走势与公式工具。
          </p>
        </nav>
      </main>
      <SiteFooter compact />
    </div>
  )
}
