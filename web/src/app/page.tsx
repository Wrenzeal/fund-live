'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { useCurrentUser } from '@/hooks/use-auth'
import { useUIPreferences } from '@/hooks/use-ui-preferences'
import { BrandHome } from '@/components/brand-home'
import { FundWorkspace } from '@/components/fund-workspace'

export default function Home() {
  return <Suspense fallback={<BrandHome />}><HomeWithSearchParams /></Suspense>
}

function HomeWithSearchParams() {
  const fundId = useSearchParams().get('fund')?.trim() || ''
  const { user } = useCurrentUser()
  const { viewMode } = useUIPreferences()
  // Preserve existing bookmarked queries; new links have their own /fund/[fundId] route.
  if (/^\d{6}$/.test(fundId)) return <FundWorkspace key={fundId} initialFundId={fundId} />
  if (user && viewMode === 'minimal') return <FundWorkspace initialFundId="" />
  return <BrandHome userId={user?.id} />
}
