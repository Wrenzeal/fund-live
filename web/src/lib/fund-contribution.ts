import type { FundEstimate, FundHoldingsDisplayItem, HoldingDetail } from '@/hooks/use-fund-data'
import type { MarketStatus } from '@/hooks/use-market-status'

// Optional on old caches and absent on proxy instruments. Never use calculated_at
// as a substitute for the provider's price timestamp.
type Detail = HoldingDetail & {
  reporting_period?: string
  observation?: { exchange: string; quoted_at: string }
}

type Input = {
  fundId: string
  holdingsFundId?: string
  items: FundHoldingsDisplayItem[]
  holdingsSource?: string
  targetLayer: boolean
  estimate?: FundEstimate
  market: Pick<MarketStatus, 'session' | 'currentTime' | 'currentDate' | 'displayDate'>
  loading: boolean
  failed: boolean
  stale: boolean
}

type Row = { detail: Detail; weight: number; change: number; points: number; time: string }
export type ContributionReport = { reason: string } | {
  period: string
  day: string
  source: string
  rows: Row[]
  excluded: { name: string; weight: number; reason: string }[]
  disclosed: number
  covered: number
  points: number
}

const dayMs = 86_400_000
const maxLag = 5 * 60_000
const quarterEnds = ['03-31', '06-30', '09-30', '12-31']

function quarterEnd(value = '') {
  const match = /^(\d{4})-?Q([1-4])$/i.exec(value)
  if (match) return `${match[1]}-${quarterEnds[Number(match[2]) - 1]}`
  return /^\d{4}-(03-31|06-30|09-30|12-31)$/.test(value) ? value : ''
}

function decimal(value?: string) {
  return typeof value === 'string' && /^-?\d{1,12}(?:\.\d{1,16})?$/.test(value) ? Number(value) : NaN
}

function timestamp(value?: string) {
  return value && /(Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN
}

// At lunch and outside trading hours require a quote from the end of the
// corresponding session, not a fresh fetch of an old intraday price.
function quoteWindow({ session, displayDate, currentTime, currentDate }: Input['market']) {
  const now = currentTime.getTime()
  const dayStart = Date.parse(`${displayDate}T00:00:00+08:00`)
  const localDay = Date.parse(`${currentDate}T00:00:00+08:00`)
  if (!(dayStart <= localDay && now >= localDay && now < localDay + dayMs)) return
  const live = session === 'morning' || session === 'afternoon'
  if ((live || session === 'lunch_break') && displayDate !== currentDate) return
  const at = (hour: number, minute = 0) => dayStart + (hour * 60 + minute) * 60_000
  if (live) {
    const morning = session === 'morning'
    const start = morning ? at(9, 30) : at(13)
    const end = morning ? at(11, 30) : at(15)
    if (now < start || now > end) return
    return { from: Math.max(start, now - maxLag), to: now }
  }
  if (session === 'lunch_break') return { from: at(11, 30), to: Math.min(at(11, 35), now) }
  // Providers can re-stamp the final daily quote long after 15:00. This is a
  // post-close observation, never a timestamp for prospective accuracy samples.
  if (session === 'after_hours' ? displayDate !== currentDate : displayDate === currentDate) return
  return { from: at(15), to: Math.min(dayStart + dayMs - 1, now) }
}

function observe(item: FundHoldingsDisplayItem, weight: number, detail: Detail | undefined, period: string,
  window: { from: number; to: number }): Row | string {
  if (!detail?.observation) return '缺少可核验行情'
  const mainlandStock = item.exchange === 'SH' ? /^6\d{5}$/ : /^[03]\d{5}$/
  if (!['SH', 'SZ'].includes(item.exchange ?? '') || !mainlandStock.test(item.code) || item.exchange !== detail.observation.exchange
    || quarterEnd(detail.reporting_period) !== period || decimal(detail.holding_ratio) !== weight) return '市场、报告期或权重不一致'
  const at = timestamp(detail.observation.quoted_at)
  if (!(at >= window.from && at <= window.to)) return '行情过期或时点不符'
  const price = decimal(detail.current_price)
  const previous = decimal(detail.prev_close)
  const change = decimal(detail.stock_change)
  // The providers round the previous-close change to four decimal places.
  if (!(price > 0 && previous > 0 && Math.abs((price / previous - 1) * 100 - change) <= 0.00005001)) return '现价、昨收或涨跌幅不符'
  const time = new Date(at + 8 * 3_600_000).toISOString().slice(11, 19)
  return { detail, weight, change, points: weight * change / 100, time }
}

export function fundContribution(input: Input): ContributionReport {
  const { fundId, holdingsFundId, estimate, items, market, holdingsSource, targetLayer } = input
  const source = estimate?.data_source ?? ''
  if (market.session === 'call_auction') return { reason: '集合竞价中，开盘后再核对个股行情。' }
  if (input.loading) return { reason: '正在核对持仓和行情…' }
  if (input.failed) return { reason: '持仓或行情暂不可用，请刷新后重试。' }
  if (input.stale) return { reason: '持仓或行情缓存已过期，暂不计算。' }
  if (targetLayer || holdingsSource?.startsWith('target_etf:') || source.includes('目标ETF') || items.some(i => i.item_type === 'target_fund')) {
    return { reason: '目标 ETF 或追踪标的不是本基金直接披露的股票，不计算穿透贡献。' }
  }
  if (holdingsSource?.startsWith('portfolio_share:') || source.includes('同基金份额')) {
    return { reason: '参考了同基金份额的持仓，不作为本份额直接披露。' }
  }
  if (holdingsFundId !== fundId || !items.length || holdingsSource || items.some(i => i.item_type !== 'stock' || i.source)) {
    return { reason: '暂无可核验的本基金直接披露持仓。' }
  }
  const period = quarterEnd(items[0].reporting_period)
  if (!period || items.some(item => quarterEnd(item.reporting_period) !== period)) return { reason: '披露报告期缺失或不一致。' }
  const day = market.displayDate
  const window = quoteWindow(market)
  if (!window) return { reason: '暂时无法核对行情交易日和时段。' }
  const age = (Date.parse(day) - Date.parse(period)) / dayMs
  if (age <= 0 || age > 120) return { reason: `报告期 ${period} 已过期或与行情日期不符，仅采用此前 120 天内的披露。` }
  if (estimate?.fund_id !== fundId || !['sina', 'tencent'].includes(source)) return { reason: '暂无可核验的沪深个股行情。' }
  const calculated = timestamp(estimate.calculated_at)
  if (!(calculated >= window.from && calculated <= market.currentTime.getTime() + 60_000)) return { reason: '估值快照已过期或缺少有效时间。' }
  window.to = Math.min(window.to, calculated)

  const byCode = new Map<string, Detail | undefined>()
  for (const detail of estimate.holding_details ?? []) {
    const code = detail.stock_code
    byCode.set(code, byCode.has(code) ? undefined : detail)
  }
  const seen = new Set<string>()
  const rows: Row[] = []
  const excluded = []
  let disclosed = 0
  let covered = 0
  let points = 0
  for (const item of items) {
    const weight = decimal(item.holding_ratio)
    disclosed += weight
    if (!item.code || seen.has(item.code) || !(weight > 0 && disclosed <= 100 + 1e-9)) {
      return { reason: '持仓代码重复、缺失或披露权重异常，无法核算覆盖。' }
    }
    seen.add(item.code)
    const row = observe(item, weight, byCode.get(item.code), period, window)
    if (typeof row === 'string') {
      excluded.push({ name: `${item.name} ${item.code}`, weight, reason: row })
      continue
    }
    rows.push(row)
    covered += weight
    // Sum unrounded percentage points, never the normalized estimate, the
    // dashboard's total_hold_ratio or rounded per-stock contributions.
    points += row.points
  }
  if (!rows.length) return { reason: `报告期 ${period} 的持仓没有匹配 ${day} 的有效行情，暂不计算贡献。` }
  rows.sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
  return { period, day, source: source === 'sina' ? '新浪' : '腾讯', rows, excluded, disclosed, covered, points }
}

// Keep the existing holdings table on exactly the same basis as the summary.
export function contributionTableEstimate(report: ContributionReport, estimate?: FundEstimate) {
  if (!estimate || 'reason' in report) return undefined
  return {
    ...estimate, total_hold_ratio: String(report.covered),
    holding_details: report.rows.map(({ detail, points }) => ({ ...detail, contribution: String(points) })),
  }
}
