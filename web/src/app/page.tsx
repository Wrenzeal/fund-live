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
  const params = useSearchParams()
  const fundId = params.get('fund')?.trim() || ''
  const { user } = useCurrentUser()
  const { viewMode } = useUIPreferences()
  // Preserve existing bookmarked queries; new links have their own /fund/[fundId] route.
  if (/^\d{6}$/.test(fundId)) return <FundWorkspace key={fundId} initialFundId={fundId} />
  // An explicit comparison is public and should not load an account's holdings.
  if (params.get('view') === 'compare') return <BrandHome userId={user?.id} comparing />
  if (user && viewMode === 'minimal') return <FundWorkspace initialFundId="" />
  return <BrandHome userId={user?.id} />
}
