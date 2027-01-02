import type { Metadata } from 'next'
import { AppTopBar } from '@/components/app-top-bar'
import { SiteFooter } from '@/components/site-footer'
import { ReturnCalendar } from './return-calendar'

export const metadata: Metadata = {
  title: '收益日历',
  alternates: { canonical: null },
  robots: { index: false, follow: false },
}

export default function CalendarPage() {
  return (
    <div className="min-h-[100dvh]">
      <AppTopBar />
      <main id="main-content" className="mx-auto min-h-[70dvh] max-w-[1280px] px-4 pt-5 pb-12 sm:px-7 sm:pt-8">
        <ReturnCalendar />
      </main>
      <SiteFooter compact />
    </div>
  )
}
