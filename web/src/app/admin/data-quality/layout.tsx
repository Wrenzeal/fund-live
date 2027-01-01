import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: '数据质量',
  alternates: { canonical: null },
  robots: { index: false, follow: false },
}

export default function DataQualityLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children
}
