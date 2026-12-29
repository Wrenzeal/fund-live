import Link from 'next/link'

import { cn } from '@/lib/utils'

interface BrandMarkProps {
  subtitle: string
  href?: string | null
  className?: string
  compact?: boolean
}

// Keep the three strokes aligned with public/favicon.svg, including at 16px.
export function BrandSymbol({ size, inverse = false }: { size: number; inverse?: boolean }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" className="shrink-0">
      <rect
        width="32" height="32" rx="10"
        fill={inverse ? '#111520' : '#d4ff72'}
        className={inverse ? undefined : "brand-tile"}
      />
      <path
        d="M6 8.5C16.5 8.5 15.5 23.5 26 23.5M6 16H26M6 23.5C16.5 23.5 15.5 8.5 26 8.5"
        fill="none" stroke={inverse ? '#d4ff72' : '#111520'} strokeWidth="3" strokeLinecap="round"
        className={inverse ? undefined : "brand-strokes"}
      />
    </svg>
  )
}

export function BrandMark({ subtitle, href = '/', className, compact = false }: BrandMarkProps) {
  const classes = cn('flex items-center gap-2', !compact && 'gap-2.5', href !== null && 'min-h-11', className)
  const content = (
    <>
      <BrandSymbol size={compact ? 32 : 44} />
      <div>
        <div className="whitespace-nowrap text-xl leading-6 font-extrabold tracking-[-0.04em] text-theme-primary">涨了多少<span className="ml-2 hidden text-base font-semibold tracking-tight text-theme-secondary sm:inline">FundLive</span></div>
        {!compact && <div className="text-xs text-theme-muted">{subtitle}</div>}
      </div>
    </>
  )

  if (href === null) return <div className={classes}>{content}</div>

  return <Link href={href} className={classes}>{content}</Link>
}
