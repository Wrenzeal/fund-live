'use client'

import { useEffect, useState } from 'react'
import { useCurrentUser } from '@/hooks/use-auth'

// Do not expose a previous account's analysis during identity checks, even
// when SWR still holds a formerly successful response. Re-check on tab return.
export function useAnalysisSession() {
  const { user, error, isLoading, mutate, expiresAt } = useCurrentUser()
  const [checking, setChecking] = useState(false)
  const [expiredSession, setExpiredSession] = useState<string>()
  useEffect(() => {
    let revision = 0
    function recheck() {
      const check = ++revision
      setChecking(true)
      if (document.hidden) return
      void mutate().catch(() => undefined).finally(() => { if (check === revision) setChecking(false) })
    }
    window.addEventListener('focus', recheck)
    document.addEventListener('visibilitychange', recheck)
    return () => {
      revision++
      window.removeEventListener('focus', recheck)
      document.removeEventListener('visibilitychange', recheck)
    }
  }, [mutate])
  useEffect(() => {
    if (!expiresAt) return
    const delay = Date.parse(expiresAt) - Date.now()
    if (!Number.isFinite(delay) || delay > 2_147_483_647) return
    const timeout = window.setTimeout(() => {
      setExpiredSession(expiresAt)
      void mutate().catch(() => undefined)
    }, Math.max(0, delay))
    return () => window.clearTimeout(timeout)
  }, [expiresAt, mutate])
  return { user: expiresAt && expiresAt === expiredSession ? null : user, checking, error, isLoading, mutate }
}
