import Link from 'next/link'
import { AppTopBar } from '@/components/app-top-bar'
import { EmptyState } from '@/components/ui/empty-state'

export default function FundNotFound() {
  return <>
    <AppTopBar />
    <main id="main-content" className="mx-auto max-w-2xl px-4 py-16">
      <EmptyState title="没有找到这只基金" description="请检查六位基金代码，或重新搜索基金名称。"
        action={<Link href="/" className="inline-flex min-h-11 items-center text-accent underline">返回首页查基金</Link>} />
    </main>
  </>
}
