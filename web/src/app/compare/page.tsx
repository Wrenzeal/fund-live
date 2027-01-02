import type { Metadata } from 'next'
import { AppTopBar } from '@/components/app-top-bar'
import { SiteFooter } from '@/components/site-footer'
import { Matrix } from './matrix'

export const metadata: Metadata = {
  title: '多基金撞衫图',
  alternates: { canonical: null },
  robots: { index: false, follow: false },
}

export default function MatrixPage() {
  return (
    <div className="min-h-[100dvh]">
      <AppTopBar />
      <main id="main-content" className="mx-auto min-h-[70dvh] max-w-[1280px] px-4 pt-5 pb-12 sm:px-7 sm:pt-8">
        <Matrix />
      </main>
      <SiteFooter compact />
    </div>
  )
}
