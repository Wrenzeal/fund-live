import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface PageHeadingProps {
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
  eyebrowIcon?: LucideIcon
  className?: string
}

export function PageHeading({ eyebrow, title, description, action, eyebrowIcon: Icon, className }: PageHeadingProps) {
  return (
    <header className={cn('mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3', className)}>
      <div className="min-w-0 max-w-3xl">
        {eyebrow && <p className="mb-2 flex items-center gap-2 text-xs font-medium text-accent">
          {Icon && <Icon aria-hidden="true" className="h-4 w-4" />}{eyebrow}
        </p>}
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-theme-primary sm:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-6 text-theme-secondary">{description}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2 has-[nav]:max-md:hidden">{action}</div>}
    </header>
  )
}
