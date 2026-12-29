import type { FundHoldingRecord } from '@/hooks/use-fund-data'

export interface FundOverlap {
  status: 'ready' | 'missing' | 'mixed-period' | 'unknown-period'
  period: string
  leftCount: number
  rightCount: number
  common: { code: string; name: string; leftWeight: number; rightWeight: number }[]
}

function normalizePeriod(value?: string) {
  const period = value?.trim() ?? ''
  const quarter = /^(\d{4})-?Q([1-4])$/i.exec(period)
  if (quarter) {
    const end = ['03-31', '06-30', '09-30', '12-31'][Number(quarter[2]) - 1]
    return `${quarter[1]}-${end}`
  }
  const date = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(period)
  if (!date) return ''
  const normalized = `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`
  const timestamp = new Date(`${normalized}T00:00:00Z`)
  return Number.isFinite(timestamp.getTime()) && timestamp.toISOString().slice(0, 10) === normalized ? normalized : ''
}

function topHoldings(records: FundHoldingRecord[]) {
  const periods = new Set<string>()
  const unique = new Map<string, { code: string; name: string; weight: number }>()
  for (const record of records) {
    const exchange = record.exchange?.trim().toUpperCase()
    const code = record.stock_code?.trim().toUpperCase()
    const ratio = record.holding_ratio?.trim().replace(/%$/, '').trim()
    if (!exchange || !code || !ratio || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(ratio)) continue
    const weight = Number(ratio)
    if (!Number.isFinite(weight) || weight <= 0) continue

    // 去重或截取前十都不能掩盖混期、缺期的披露记录。
    periods.add(normalizePeriod(record.reporting_period))
    const key = `${exchange}:${code}`
    const previous = unique.get(key)
    if (!previous || weight > previous.weight) {
      unique.set(key, { code, name: record.stock_name?.trim() ?? '', weight })
    }
  }

  const top = new Map([...unique]
    .sort(([keyA, a], [keyB, b]) => b.weight - a.weight || keyA.localeCompare(keyB))
    .slice(0, 10))
  return { periods, top }
}

/**
 * 仅比较调用方提供的披露股票，不推断基金关系或持仓来源。
 * 缺少交易所、代码或正权重的记录不可用，计数为可用记录去重后前十的数量。
 * 缺少一侧可用记录优先返回 missing；多种已知报告期优先返回 mixed-period，其次检查 unknown-period。
 * 权重保留披露百分数，非 ready 时 period 为空，common 不能解读为零重合。
 */
export function compareFundHoldings(left: FundHoldingRecord[], right: FundHoldingRecord[]): FundOverlap {
  const a = topHoldings(left)
  const b = topHoldings(right)
  const periods = new Set([...a.periods, ...b.periods])
  const counts = { leftCount: a.top.size, rightCount: b.top.size }
  if (!a.top.size || !b.top.size) return { ...counts, status: 'missing', period: '', common: [] }
  const hasUnknown = periods.delete('')
  if (periods.size > 1) return { ...counts, status: 'mixed-period', period: '', common: [] }
  if (hasUnknown) return { ...counts, status: 'unknown-period', period: '', common: [] }

  const common: FundOverlap['common'] = []
  for (const [key, holding] of a.top) {
    const other = b.top.get(key)
    if (!other) continue
    common.push({
      code: holding.code,
      name: holding.name || other.name || holding.code,
      leftWeight: holding.weight,
      rightWeight: other.weight,
    })
  }
  // 优先展示双方都重仓的股票，而不是单边权重最大的股票。
  common.sort((x, y) => Math.min(y.leftWeight, y.rightWeight) - Math.min(x.leftWeight, x.rightWeight)
    || x.code.localeCompare(y.code))
  const [period] = periods
  return { ...counts, status: 'ready', period, common }
}
