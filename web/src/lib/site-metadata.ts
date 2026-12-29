import type { Metadata } from 'next'

export const SITE_URL = 'https://fund.wrenzeal.top'
export const SITE_NAME = '涨了多少 · FundLive'
export const SITE_DESCRIPTION = '涨了多少 · FundLive 支持免登录查基金、区分盘中估值与官方净值、对比同一报告期的已披露重仓股，也可管理自选与持仓、查看基金公告和市场研究。仅供观察，不构成投资建议。'

export function isSearchIndexingEnabled() {
  return process.env.SEO_NOINDEX !== 'true' && (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'production')
}

export const SOCIAL_IMAGE = {
  url: '/opengraph-image',
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}｜不止涨了多少，更要知道为什么。`,
}

// Next.js replaces nested metadata objects rather than deeply merging them.
export function publicPageMetadata(title: string, description: string, path: string): Metadata {
  return {
    title: { absolute: `${title} | 涨了多少 FundLive` },
    description,
    alternates: { canonical: path },
    robots: { index: isSearchIndexingEnabled(), follow: true },
    openGraph: {
      title: `${title} | FundLive`,
      description,
      url: path,
      type: 'website',
      siteName: SITE_NAME,
      locale: 'zh_CN',
      images: [SOCIAL_IMAGE],
    },
    twitter: { card: 'summary_large_image', title: `${title} | FundLive`, description, images: [SOCIAL_IMAGE.url] },
  }
}
