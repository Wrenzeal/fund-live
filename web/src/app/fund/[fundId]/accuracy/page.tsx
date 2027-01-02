import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { AccuracyPage } from './accuracy-page'

export const metadata: Metadata = {
  title: '估值误差报告',
  alternates: { canonical: null },
  robots: { index: false, follow: true },
}

export default async function Page({ params }: { params: Promise<{ fundId: string }> }) {
  const { fundId } = await params
  if (!/^\d{6}$/.test(fundId)) notFound()
  return <AccuracyPage key={fundId} fundId={fundId} />
}
