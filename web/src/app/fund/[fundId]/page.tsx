import { cache } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { FundWorkspace } from '@/components/fund-workspace'
import { PRODUCTION_API_BASE_URL, resolveBackendBaseUrl } from '@/lib/api-base-url'
import { publicPageMetadata } from '@/lib/site-metadata'

type RouteProps = { params: Promise<{ fundId: string }> }

// Profile only: never send cookies or render account-specific quote preferences in public HTML.
const identity = cache(async (id: string) => {
  if (!/^\d{6}$/.test(id)) return null
  const base = resolveBackendBaseUrl(process.env.BACKEND_URL, process.env.VERCEL ? PRODUCTION_API_BASE_URL : 'http://127.0.0.1:8080')
  try {
    const response = await fetch(`${base}/api/v1/fund/${id}`, {
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000), next: { revalidate: 600 },
    })
    const body = await response.json()
    if (response.status === 404 && body?.success === false && body.error?.code === 'FUND_NOT_FOUND') return null
    if (response.ok && body?.success === true && body.data?.id === id && typeof body.data.name === 'string') {
      return body.data.name.trim().slice(0, 120) as string
    }
  } catch { /* The browser can retry via the existing dashboard and holdings endpoints. */ }
  return ''
})

export async function generateMetadata({ params }: RouteProps): Promise<Metadata> {
  const { fundId } = await params
  const name = await identity(fundId)
  if (name === null) return { title: '基金未找到', alternates: { canonical: null }, robots: { index: false, follow: true } }
  const title = name ? `${name}（${fundId}）` : `基金 ${fundId}`
  return {
    ...publicPageMetadata(`${title}净值与估值`, `查看${title}的盘中估值、官方净值历史、已披露持仓与基金公告。`, `/fund/${fundId}`),
    // Keep thin or unavailable pages out of search until the data-quality gate is in place.
    robots: { index: false, follow: true },
  }
}

export default async function FundDetail({ params }: RouteProps) {
  const { fundId } = await params
  const name = await identity(fundId)
  if (name === null) notFound()
  return <FundWorkspace key={fundId} initialFundId={fundId} standalone initialName={name} />
}
