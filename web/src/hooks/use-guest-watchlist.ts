'use client'

import { useMemo, useSyncExternalStore } from 'react'

export type GuestFund = { id: string; name: string }
export const GUEST_WATCHLIST_KEY = 'fund-guest-watchlist-v1'
const changed = 'fund-guest-watchlist-change'
const unavailable = Symbol('storage unavailable')

// A stable primitive snapshot also lets hydration distinguish “not read yet” from an empty list.
function snapshot() {
  try {
    return window.localStorage.getItem(GUEST_WATCHLIST_KEY)
  } catch {
    return unavailable
  }
}

function subscribe(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === null || event.key === GUEST_WATCHLIST_KEY) notify()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(changed, notify)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(changed, notify)
  }
}

function normalize(fund: GuestFund): GuestFund {
  if (typeof fund?.id !== 'string' || !/^\d{6}$/.test(fund.id.trim()) || typeof fund.name !== 'string' || !fund.name.trim()) {
    throw new Error('基金代码或名称无效，未保存到本机自选。')
  }
  return { id: fund.id.trim(), name: fund.name.trim() }
}

function decode(raw: ReturnType<typeof snapshot> | undefined): GuestFund[] {
  if (raw == null) return []
  if (raw === unavailable) throw new Error('无法读取本机自选，请允许浏览器使用本地存储后重试。')
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) throw new Error()
    const funds = new Map<string, GuestFund>()
    for (const item of list) {
      const fund = normalize(item)
      if (!funds.has(fund.id)) funds.set(fund.id, fund)
    }
    return [...funds.values()]
  } catch {
    throw new Error('本机自选格式异常，原记录未覆盖。可确认清空后重新添加。')
  }
}

function save(funds: GuestFund[]) {
  try {
    if (funds.length) window.localStorage.setItem(GUEST_WATCHLIST_KEY, JSON.stringify(funds))
    else window.localStorage.removeItem(GUEST_WATCHLIST_KEY)
  } catch {
    throw new Error('无法保存本机自选，请检查浏览器存储权限或剩余空间。')
  }
  window.dispatchEvent(new Event(changed))
}

// Read at mutation time, not from a render closure: another tab may have changed the list.
function read() {
  return decode(snapshot())
}

function add(input: GuestFund) {
  const fund = normalize(input)
  const funds = read()
  if (!funds.some(item => item.id === fund.id)) save([fund, ...funds])
}

function removeMany(ids: string[]) {
  const removing = new Set(ids)
  const funds = read()
  const next = funds.filter(item => !removing.has(item.id))
  if (next.length !== funds.length) save(next)
}

function remove(id: string) {
  removeMany([id])
}

function clear() {
  save([])
}

export function useGuestWatchlist() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => undefined)
  return useMemo(() => {
    let funds: GuestFund[] = []
    let error = ''
    try {
      funds = decode(raw)
    } catch (cause) {
      error = cause instanceof Error ? cause.message : '无法读取本机自选。'
    }
    return { funds, ready: raw !== undefined, error, canClear: typeof raw === 'string', add, remove, clear, read, removeMany }
  }, [raw])
}
