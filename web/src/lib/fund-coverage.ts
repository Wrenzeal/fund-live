import type { FundEstimate, FundHoldingsDisplayItem } from '@/hooks/use-fund-data'
import { formatRatio } from '@/lib/utils'

export function holdingNumber(value?: string) {
  if (value == null || String(value).trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

// A provider may serialize an empty estimate with a default total of zero.
export function estimateRatio(estimate?: FundEstimate) {
  const ratio = holdingNumber(estimate?.total_hold_ratio)
  if (ratio === null || (ratio === 0 && !estimate?.holding_details?.length)) return null
  return ratio
}

export function disclosedRatio(items: FundHoldingsDisplayItem[]) {
  if (!items.length) return null
  let sum = 0
  for (const item of items) {
    const ratio = holdingNumber(item.holding_ratio)
    if (ratio === null) return '数据不全'
    sum += ratio
  }
  return formatRatio(String(sum))
}
