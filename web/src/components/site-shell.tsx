'use client'

import { ArrowUp } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AppTopBar } from '@/components/app-top-bar'
import { SiteFooter } from '@/components/site-footer'
import { PageHeading } from '@/components/ui/page-heading'
import { useMobileTopSection } from '@/hooks/use-mobile-top-section'

interface SiteShellProps {
  title: string
  description: string
  eyebrowLabel?: string
  EyebrowIcon?: LucideIcon
  children: React.ReactNode
}

export function SiteShell({ title, description, eyebrowLabel = '社区动态', EyebrowIcon, children }: SiteShellProps) {
  const { showBackToTop, scrollToTop } = useMobileTopSection()

  return (
    <div className="min-h-[100dvh]">
      <AppTopBar />
      <main id="main-content" className="mx-auto w-full max-w-[1600px] px-3 py-5 sm:px-5 sm:py-7 xl:px-8">
        <PageHeading eyebrow={eyebrowLabel} eyebrowIcon={EyebrowIcon} title={title} description={description} />
        {children}
      </main>
      <SiteFooter compact />
      {showBackToTop && (
        <button type="button" onClick={scrollToTop} className="fixed bottom-5 right-4 z-50 inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-3 text-sm font-medium text-theme-primary shadow-lg backdrop-blur md:hidden" aria-label="回到顶部">
          <ArrowUp className="h-4 w-4" />
          顶部
        </button>
      )}
    </div>
  )
}
