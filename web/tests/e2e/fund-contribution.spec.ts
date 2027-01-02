import { expect, test, type Page } from '@playwright/test'

const fund = { id: '005827', name: '成长精选混合 · 示例', type: 'hybrid', nav: '1.5' }
const period = '2026-09-30'
const time = '2026-11-03T10:24:30+08:00'
const items = [
  ['600001', '甲科技', '8'], ['600002', '乙制造', '6'], ['600003', '丙电子', '4'], ['600004', '丁能源', '3'],
].map(([code, name, holding_ratio]) => ({ code, name, holding_ratio, exchange: 'SH', item_type: 'stock', reporting_period: period }))
const quotes = items.slice(0, 3).map((item, i) => ({
  stock_code: item.code, stock_name: item.name, holding_ratio: item.holding_ratio, reporting_period: period,
  stock_change: ['2', '-4', '0'][i], prev_close: '100', current_price: ['102', '96', '100'][i],
  observation: { exchange: 'SH', quoted_at: time }, contribution: '88.88',
}))

async function openDetail(page: Page, options: {
  weekend?: boolean; details?: readonly unknown[]; stocks?: readonly unknown[]; source?: string; holdingsSource?: string; stale?: boolean; target?: boolean; auction?: boolean
} = {}) {
  const now = options.weekend ? '2026-11-07T10:25:00+08:00' : '2026-11-03T10:25:00+08:00'
  await page.clock.setFixedTime(new Date(now))
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname
    const ok = (data: unknown, meta?: unknown) => route.fulfill({ json: { success: true, data, meta } })
    if (path.endsWith('/auth/me')) return route.fulfill({ status: 401, json: { success: false } })
    if (path.endsWith('/market/status') && options.weekend) return ok({
      is_trading: false, is_trading_day: false, session: 'weekend', current_time: now, timezone: 'Asia/Shanghai',
      current_date: '2026-11-07', display_date: '2026-11-06', last_trading_day: '2026-11-06',
      previous_trading_day: '2026-11-06', next_trading_day: '2026-11-09',
    })
    if (path.endsWith('/market/status')) return ok({
      is_trading: !options.auction, is_trading_day: true, session: options.auction ? 'call_auction' : 'morning',
      current_time: time, current_date: '2026-11-03', display_date: '2026-11-03', last_trading_day: '2026-11-03',
      previous_trading_day: '2026-11-02', next_trading_day: '2026-11-04', timezone: 'Asia/Shanghai',
    })
    if (path.endsWith('/holdings')) return ok({
      fund, holdings: [], display_level: options.target ? 'target_layer' : 'stock_layer', display_items: options.stocks ?? items,
    }, { data_source: options.holdingsSource })
    if (path.endsWith('/dashboard')) return ok({ fund, time_series: [], estimate: {
      fund_id: fund.id, change_percent: '-0.4444', estimate_nav: '1.4933', prev_nav: '1.5', total_hold_ratio: '18',
      data_source: options.source ?? 'sina', calculated_at: options.weekend ? now : time, holding_details: options.details ?? quotes,
    } }, { cache_status: options.stale ? 'stale' : '' })
    if (path.endsWith('/history')) return ok({ fund_id: fund.id, points: [] })
    if (path.endsWith('/timeseries')) return ok({ points: [] })
    if (path.endsWith('/005827')) return ok(fund)
    return ok([])
  })
  await page.goto('/fund/005827')
  return page.getByRole('region', { name: '涨跌贡献' })
}

for (const width of [390, 1440]) {
  test(`raw disclosure contribution stays distinct from normalized estimate at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 })
    const panel = await openDetail(page)
    await expect(panel).toContainText('-0.0800 个百分点')
    await expect(panel).toContainText('已覆盖 18.00%')
    await expect(panel).toContainText('未覆盖 82.00%')
    await expect(panel).toContainText('2026-11-03 10:24:30')
    await expect(panel).toContainText(period)
    await expect(panel).toContainText('官方')
    await expect(panel.getByRole('listitem').first()).toContainText('乙制造')
    await expect(panel).toContainText('-0.2400')
    await expect(panel).toContainText('+0.1600')
    await expect(panel).not.toContainText('-0.4444')
    await expect(page.locator('#disclosures')).not.toContainText('88.8800')
    await expect(panel.getByRole('link', { name: '基金公告' })).toHaveAttribute('href', '/observations/005827')
    await expect(page.getByRole('link', { name: '估值误差报告' })).toHaveAttribute('href', '/fund/005827/accuracy')
    if (process.env.LENS_SCREENSHOT_DIR) await panel.screenshot({ path: `${process.env.LENS_SCREENSHOT_DIR}/contribution-${width}.png`, animations: 'disabled' })
    await panel.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(panel.getByText(/丁能源/)).toBeVisible()
    await expect(panel).toContainText('79.00%')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

test('different sessions, prices without a timestamp and changed weights do not count', async ({ page }) => {
  const panel = await openDetail(page, { details: [
    quotes[0], { ...quotes[1], observation: { exchange: 'SH', quoted_at: '2026-11-02T15:00:00+08:00' } },
    { ...quotes[2], observation: undefined }, { ...quotes[0], stock_code: '600004', holding_ratio: '9' },
  ] })
  await expect(panel).toContainText('已覆盖 8.00%')
  await expect(panel).toContainText('未覆盖 92.00%')
  await expect(panel).toContainText('+0.1600 个百分点')
  await expect(page.locator('#disclosures')).not.toContainText('-4.00%')
})

for (const [reason, options] of [
  ['同基金份额', { holdingsSource: 'portfolio_share:007639' }],
  ['同基金份额', { source: '同基金份额披露持仓（007639）' }],
  ['目标 ETF', { target: true }],
  ['目标 ETF', { holdingsSource: 'target_etf:510300' }],
  ['过期', { stale: true }],
  ['过期', { stocks: items.map(item => ({ ...item, reporting_period: '2025-12-31' })) }],
  ['报告期', { stocks: [...items.slice(1), { ...items[0], reporting_period: '2026-06-30' }] }],
  ['行情', { details: [] }],
  ['集合竞价', { auction: true }],
] as const) {
  test(`no direct contribution: ${reason} ${Object.keys(options)[0]}`, async ({ page }) => {
    const panel = await openDetail(page, options)
    await expect(panel).toContainText(reason)
    await expect(panel).not.toContainText('已覆盖')
    await expect(panel).not.toContainText('0.0000')
    await expect(page.locator('#disclosures')).not.toContainText('88.8800')
  })
}


test('post-close provider timestamps stay on the displayed trading day', async ({ page }) => {
  const stamps = ['2026-11-06T15:34:58+08:00', '2026-11-06T16:30:00+08:00', '2026-11-07T00:00:00+08:00']
  const panel = await openDetail(page, { weekend: true, details: quotes.map((row, i) => ({
    ...row, observation: { exchange: 'SH', quoted_at: stamps[i] },
  })) })
  await expect(panel).toContainText('已覆盖 14.00%')
  await expect(panel).toContainText('15:34:58–16:30:00')
  await expect(panel).toContainText('盘后')
  await expect(panel).toContainText('-0.0800 个百分点')
})

test('pre-close and previous-day prices cannot serve as post-close observations', async ({ page }) => {
  const stamps = ['2026-11-06T14:59:59+08:00', '2026-11-05T15:34:58+08:00', '2026-11-07T15:00:00+08:00']
  const panel = await openDetail(page, { weekend: true, details: quotes.map((row, i) => ({
    ...row, observation: { exchange: 'SH', quoted_at: stamps[i] },
  })) })
  await expect(panel).toContainText('暂不计算贡献')
  await expect(panel).not.toContainText('已覆盖')
})
