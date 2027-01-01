'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import type { Ref } from 'react'
import { BarChart3, Bookmark, Eye, House, Wallet } from 'lucide-react'
import { BrandMark } from '@/components/brand-mark'
import { FundSearch } from '@/components/fund-search'
import { ThemeSwitcher } from '@/components/theme-switcher'
import { UserAccountMenu } from '@/components/user-account-menu'
import { useUIPreferences } from '@/hooks/use-ui-preferences'
import { cn } from '@/lib/utils'

interface AppTopBarProps {
  currentFundId?: string
  onFundSelect?: (fundId: string) => void
  headerRef?: Ref<HTMLElement>
  standaloneResearch?: boolean
}

const navItems = [
  { href: '/', label: '首页', icon: House },
  { href: '/watchlist', label: '自选', icon: Bookmark },
  { href: '/holdings', label: '持仓', icon: Wallet },
  { href: '/observations', label: '观察', icon: Eye },
  { href: '/research', label: '研究', icon: BarChart3 },
]

export function AppTopBar({ currentFundId, onFundSelect, headerRef, standaloneResearch }: AppTopBarProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { themeType, setThemeType, viewMode, setViewMode } = useUIPreferences()

  return (
    <header ref={headerRef} className="app-topbar sticky top-0 z-50 border-b border-[var(--card-border)] bg-[var(--card-bg)]">
      <div className="mx-auto grid w-full max-w-[1600px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-3 py-2 sm:px-5 xl:grid-cols-[auto_1fr_auto] xl:gap-x-8 xl:px-8 xl:py-3">
        <BrandMark compact subtitle="基金数据观察" className="w-fit" />
        <nav aria-label="主要页面" className="app-primary-nav grid grid-cols-5 gap-1 md:col-span-2 md:row-start-2 xl:col-span-1 xl:col-start-2 xl:row-start-1 xl:w-fit">
          {navItems.map(({ href, label, icon: Icon }) => {
            const active = pathname === href || pathname.startsWith(`${href}/`) || (href === '/' && pathname.startsWith('/fund/'))
            return (
              <Link key={href} href={href} aria-current={active ? 'page' : undefined} className={cn(
                'flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg text-xs transition-colors md:flex-row md:gap-2 md:text-sm xl:px-4',
                active ? 'bg-[var(--accent-soft)] font-semibold text-accent' : 'text-theme-secondary hover:bg-[var(--surface-subtle)]',
              )}>
                <Icon aria-hidden="true" className="size-5 md:size-4" strokeWidth={active ? 2.3 : 1.8} />{label}
              </Link>
            )
          })}
        </nav>
        <div className="col-start-2 row-start-1 flex items-center justify-self-end gap-1.5 sm:gap-2 xl:col-start-3">
          {!standaloneResearch && (
            <FundSearch
              onSelect={onFundSelect ?? (id => router.push(`/fund/${encodeURIComponent(id)}`))}
              currentFundId={currentFundId}
              variant="toolbar"
            />
          )}
          {!standaloneResearch && <UserAccountMenu />}
          <ThemeSwitcher hideViewMode={pathname !== '/'} themeType={themeType} setThemeType={setThemeType} viewMode={viewMode} setViewMode={setViewMode} />
        </div>
      </div>
    </header>
  )
}
