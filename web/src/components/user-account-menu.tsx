'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Bell, Bug, Check, ChevronDown, ClipboardCheck, Layers3, Loader2, LogOut, Radio, ShieldCheck, ShieldUser, Wallet } from 'lucide-react'
import { cn } from '@/lib/utils'
import { logout, updateQuoteSourcePreference, useCurrentUser, type QuoteSource } from '@/hooks/use-auth'
import { authRouteWithReturnTo } from '@/lib/auth-return-to'

function getInitials(name: string) {
  const normalized = name.trim()
  if (!normalized) {
    return 'U'
  }

  const parts = normalized.split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return normalized.slice(0, 1).toUpperCase()
  }

  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase()
}

interface AccountAvatarProps {
  src?: string
  displayName: string
  size: 'sm' | 'md'
}

const accountAvatarSizeClass = {
  sm: 'h-9 w-9 text-sm',
  md: 'h-11 w-11 text-sm',
}

function AccountAvatar({ src, displayName, size }: AccountAvatarProps) {
  const normalizedSrc = src?.trim() || ''
  const [failedSrc, setFailedSrc] = useState('')
  const showImage = normalizedSrc !== '' && failedSrc !== normalizedSrc

  return (
    <span
      role="img"
      aria-label={`${displayName}的头像`}
      data-avatar-state={showImage ? 'image' : 'fallback'}
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--card-border)]',
        accountAvatarSizeClass[size],
        !showImage && 'bg-[var(--accent-soft)]    font-bold text-theme-primary shadow-none'
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={normalizedSrc}
          alt=""
          referrerPolicy="no-referrer"
          className="block h-full w-full object-cover"
          onError={() => setFailedSrc(normalizedSrc)}
        />
      ) : (
        <span aria-hidden="true">{getInitials(displayName)}</span>
      )}
    </span>
  )
}

const accountMenuOptionClass =
  'account-menu-option group flex items-center gap-3 rounded-xl px-3 py-3 text-left'

const accountMenuButtonClass =
  'account-menu-option group flex w-full items-center justify-between rounded-xl px-3 py-3 text-left disabled:cursor-not-allowed disabled:opacity-60'

export function UserAccountMenu() {
  const pathname = usePathname()
  const { user, isLoading, mutate } = useCurrentUser()
  const [isOpen, setIsOpen] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [isUpdatingQuoteSource, setIsUpdatingQuoteSource] = useState(false)

  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!isOpen) return
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setIsOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [isOpen])

  if (isLoading) {
    return (
      <div className="flex">
        <div className="glass h-11 w-12 animate-pulse rounded-xl border border-[var(--card-border)] md:w-36" />
      </div>
    )
  }

  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <Link
          href={authRouteWithReturnTo('/auth/login', pathname)}
          className={cn(
            'group relative inline-flex h-11 items-center overflow-hidden rounded-xl border border-[var(--input-border)] bg-[var(--input-bg)] px-3 text-sm text-theme-secondary transition-all duration-200',
            'hover:border-[var(--accent-primary)] hover:bg-[var(--accent-primary)]/10 hover:text-theme-primary'
          )}
        >
          <span className="relative z-10">登录</span>
        </Link>
        <Link
          href={authRouteWithReturnTo('/auth/register', pathname)}
          className={cn(
            'group relative hidden h-11 items-center overflow-hidden rounded-xl bg-[var(--accent-primary)] px-3 text-sm font-medium text-[var(--on-accent)] transition-[filter] md:inline-flex',
            'hover:brightness-105'
          )}
        >
          <span className="relative z-10">注册</span>
        </Link>
      </div>
    )
  }

  const displayName = user.display_name?.trim() || user.email

  const handleLogout = async () => {
    setIsLoggingOut(true)
    try {
      await logout()
      await mutate(null, { revalidate: false })
      setIsOpen(false)
    } finally {
      setIsLoggingOut(false)
    }
  }

  const handleQuoteSourceChange = async (quoteSource: QuoteSource) => {
    if (isUpdatingQuoteSource || user.preferred_quote_source === quoteSource) {
      return
    }

    setIsUpdatingQuoteSource(true)
    try {
      const updated = await updateQuoteSourcePreference(quoteSource)
      await mutate((current) => {
        if (!current) return current
        return {
          ...current,
          user: {
            ...current.user,
            preferred_quote_source: updated.effective_quote_source,
          },
        }
      }, { revalidate: false })
    } finally {
      setIsUpdatingQuoteSource(false)
    }
  }

  const quoteSources: { id: QuoteSource; label: string; description: string }[] = [
    { id: 'sina', label: 'Sina', description: '当前默认源，盘口回退更稳' },
    { id: 'tencent', label: 'Tencent', description: '盘前现价更完整' },
  ]

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        ref={trigger}
        aria-label={`打开${displayName}的账户菜单`}
        aria-expanded={isOpen}
        className={cn(
          'flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-[var(--input-border)] p-0.5 transition-colors md:px-2',
          'glass hover:bg-[var(--input-bg)]'
        )}
      >
        <AccountAvatar src={user.avatar_url} displayName={displayName} size="sm" />

        <div className="hidden min-w-0 text-left 2xl:block">
          <div className="max-w-36 truncate text-sm font-semibold text-theme-primary">{displayName}</div>
          <div className="max-w-36 truncate text-xs text-theme-muted">{user.email}</div>
        </div>

        <ChevronDown className={cn('hidden h-4 w-4 text-theme-muted transition-transform md:block', isOpen && 'rotate-180')} />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="absolute -right-[50px] top-full z-50 mt-2 max-h-[calc(100dvh-5rem)] w-[calc(100vw-1.5rem)] max-w-96 overflow-y-auto rounded-xl shadow-[var(--popover-shadow)] sm:right-0 sm:w-96">
            <div className="glass switcher-dropdown-panel overflow-hidden rounded-xl border border-[var(--card-border)] shadow-none">
              <div className="border-b border-[var(--card-border)] px-4 py-4">
                <div className="mb-3 flex items-center gap-3">
                  <AccountAvatar src={user.avatar_url} displayName={displayName} size="md" />

                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-theme-primary">{displayName}</div>
                    <div className="truncate text-xs text-theme-muted">{user.email}</div>
                  </div>
                </div>

                <div className="inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent/10 px-3 py-1 text-xs text-accent">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  用户 ID: {user.id}
                </div>
                {user.is_admin && (
                  <div className="mt-2 inline-flex items-center gap-2 rounded-full border border-warning/25 bg-warning/10 px-3 py-1 text-xs text-warning">
                    <ShieldUser className="h-3.5 w-3.5" />
                    管理员
                  </div>
                )}
              </div>

              <div className="border-b border-[var(--card-border)] p-2">
                <div className="px-3 pb-2 pt-1">
                  <div className="account-menu-section-title">账户入口</div>
                  <div className="text-xs text-theme-muted">常用页面与账户相关功能</div>
                </div>

                <Link
                  href="/watchlist"
                  onClick={() => setIsOpen(false)}
                  className={accountMenuOptionClass}
                >
                  <div className="account-menu-icon shrink-0 rounded-xl bg-accent/15 p-2 text-accent">
                    <Layers3 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-theme-primary">我的自选</div>
                    <div className="truncate text-xs text-theme-muted">按分组查看关注基金的走势与预估涨跌幅</div>
                  </div>
                </Link>

                <Link
                  href="/holdings"
                  onClick={() => setIsOpen(false)}
                  className={accountMenuOptionClass}
                >
                  <div className="account-menu-icon shrink-0 rounded-xl bg-warning/15 p-2 text-warning">
                    <Wallet className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-theme-primary">持仓明细</div>
                    <div className="truncate text-xs text-theme-muted">查看持仓金额与实时预估涨跌额</div>
                  </div>
                </Link>

                {user.is_admin && (
                  <Link
                    href="/admin/data-quality"
                    onClick={() => setIsOpen(false)}
                    className={accountMenuOptionClass}
                  >
                    <div className="account-menu-icon shrink-0 rounded-xl bg-accent/15 p-2 text-accent">
                      <ClipboardCheck className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-theme-primary">数据质量</div>
                      <div className="truncate text-xs text-theme-muted">查看目录同步和净值巡检快照</div>
                    </div>
                  </Link>
                )}

                <Link
                  href="/issues"
                  onClick={() => setIsOpen(false)}
                  className={accountMenuOptionClass}
                >
                  <div className="account-menu-icon shrink-0 rounded-xl bg-danger/15 p-2 text-danger">
                    <Bug className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-theme-primary">反馈与想法</div>
                    <div className="truncate text-xs text-theme-muted">把问题、功能诉求和改进建议发出来</div>
                  </div>
                </Link>

                <Link
                  href="/announcements"
                  onClick={() => setIsOpen(false)}
                  className={accountMenuOptionClass}
                >
                  <div className="account-menu-icon shrink-0 rounded-xl bg-success/15 p-2 text-success">
                    <Bell className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-theme-primary">更新公告</div>
                    <div className="truncate text-xs text-theme-muted">查看站点公告和历史更新记录</div>
                  </div>
                </Link>
              </div>

              <div className="border-b border-[var(--card-border)] p-2">
                <div className="px-3 py-2">
                  <div className="account-menu-section-title">行情数据源</div>
                  <div className="text-xs text-theme-muted">点击切换，保存后立即生效</div>
                </div>

                {quoteSources.map((source) => {
                  const active = user.preferred_quote_source === source.id
                  return (
                    <button
                      key={source.id}
                      type="button"
                      onClick={() => void handleQuoteSourceChange(source.id)}
                      disabled={isUpdatingQuoteSource}
                      data-active={active}
                      className={accountMenuButtonClass}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className={cn(
                          'account-menu-icon shrink-0 rounded-xl p-2',
                          active ? 'bg-accent/15 text-accent' : 'bg-[var(--input-bg)] text-theme-muted'
                        )}>
                          {active ? <Check className="h-4 w-4" /> : <Radio className="h-4 w-4" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-theme-primary">{source.label}</div>
                          <div className="truncate text-xs text-theme-muted">{source.description}</div>
                        </div>
                      </div>
                      {active && <span className="shrink-0 whitespace-nowrap rounded-full border border-accent/25 bg-accent/10 px-2 py-1 text-xs text-accent">当前使用</span>}
                    </button>
                  )
                })}
              </div>

              <div className="p-2">
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={isLoggingOut}
                  data-tone="danger"
                  className={accountMenuButtonClass}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="account-menu-icon shrink-0 rounded-xl bg-danger/15 p-2 text-danger">
                      {isLoggingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-theme-primary">退出登录</div>
                      <div className="truncate text-xs text-theme-muted">清除当前浏览器会话</div>
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
