import Link from 'next/link'

import { cn } from '@/lib/utils'

interface BrandMarkProps {
  subtitle: string
  href?: string | null
  className?: string
  compact?: boolean
}

export function BrandMark({ subtitle, href = '/', className, compact = false }: BrandMarkProps) {
  const content = (
    <>
      <div>
        <div className={cn(
          'flex items-center justify-center bg-[var(--accent-primary)] text-[var(--on-accent)]',
          compact ? 'h-9 w-9 rounded-lg' : 'h-11 w-11 rounded-lg'
        )}>
          <svg aria-hidden="true" width="28" height="28" viewBox="0 0 32 32" fill="none">
            <path d="M4 22L12 10L19 20L26 9M19 9H26V16" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="11" cy="23" r="2" fill="currentColor" />
          </svg>
        </div>
      </div>
      <div>
        <div className={cn('whitespace-nowrap font-bold tracking-tight text-theme-primary', compact ? 'text-lg' : 'text-lg')}>涨了多少</div>
        {!compact && <div className="text-xs text-theme-muted">{subtitle}</div>}
      </div>
    </>
  )

  if (href === null) {
    return <div className={cn('flex items-center', compact ? 'gap-2' : 'gap-3', className)}>{content}</div>
  }

  return (
    <Link href={href} className={cn('flex min-h-11 items-center', compact ? 'gap-2' : 'gap-3', className)}>
      {content}
    </Link>
  )
}
