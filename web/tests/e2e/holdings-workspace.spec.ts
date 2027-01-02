import { expect, test, type Page } from '@playwright/test'

const compactNavPoints = [
  { date: '2026-10-27', net_asset_val: '127.4007', daily_return: '0.01' },
  { date: '2026-10-28', net_asset_val: '127.4809', daily_return: '0.06' },
  { date: '2026-10-29', net_asset_val: '127.6204', daily_return: '0.11' },
  { date: '2026-10-30', net_asset_val: '127.5302', daily_return: '-0.07' },
]

async function mockHoldings(page: Page, options: { empty?: boolean; pending?: boolean; partial?: boolean; missingPrevious?: boolean; mixedDates?: boolean; compactNavHistory?: typeof compactNavPoints; fail?: boolean; delay?: number } = {}) {
  const writes: { path: string; body: unknown }[] = []
  let added = false
  const fund = (id: string) => ({ id, name: id === '000001' ? '测试稳健基金' : '测试成长基金', type: 'hybrid', company: '测试基金公司', manager: '测试经理', nav: '2.4', scale: '0', updated_at: '2026-11-02T08:00:00Z' })
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (request.method() !== 'GET') {
      writes.push({ path, body: request.postDataJSON() })
      added = true
      return ok({ id: 'new-lot' })
    }
    if (path.endsWith('/auth/me')) return ok({ user: { id: 'test-user', email: 'test@example.com', display_name: '测试用户', is_admin: false, preferred_quote_source: 'sina', provider: 'email_code', email_verified: true }, expires_at: '2099-01-01T00:00:00Z' })
    if (path.endsWith('/auth/config')) return ok({ email_code_login_enabled: true, google_login_enabled: false })
    if (path.endsWith('/market/status')) return ok({ is_trading: false, is_trading_day: true, session: 'after_hours', current_time: '2026-11-02T16:00:00+08:00', current_date: '2026-11-02', display_date: '2026-11-02', previous_trading_day: '2026-10-30', last_trading_day: '2026-11-02', next_trading_day: '2026-11-03', time_until_next_session_seconds: 0, time_until_next_transition_seconds: 0, timezone: 'Asia/Shanghai', covered_years: [2026] })
    if (path.endsWith('/market/pricing-date')) return ok({ trade_at: '2026-11-02T15:01:00+08:00', trade_date: '2026-11-02', pricing_date: '2026-11-03', rule: 'next_trading_day', is_trading_day: true, after_cutoff: true, message: '将按下一交易日净值确认。', timezone: 'Asia/Shanghai' })
    if (path.endsWith('/user/holdings')) {
      if (options.delay) await new Promise(resolve => setTimeout(resolve, options.delay))
      if (options.fail) return route.fulfill({ status: 503, json: { success: false, error: { message: '测试持仓服务暂不可用' } } })
      if (options.empty && !added) return ok({ items: [], aggregates: [], summary: { total_principal: '0', real_metrics_ready_count: 0, total_holdings: 0 } })
      const items = ['000001', '000002'].map((id, index) => ({ id: `lot-${id}`, fund_id: id, amount: index ? '1100' : '1000', shares: index ? '400' : '500', confirmed_nav: index ? '2.75' : '2', confirmed_nav_date: '2026-10-15', as_of_date: '2026-10-15', actual_date: '2026-11-02', real_metrics_ready: !options.pending && !(options.partial && index === 1), current_market_value: options.pending ? undefined : index ? '800' : '1200', today_profit: options.pending ? undefined : index ? '-40' : '100', today_change_percent: index ? '-4.7619' : '9.0909', fund: fund(id), note: '', created_at: '2026-10-15T08:00:00Z', updated_at: '2026-11-02T08:00:00Z' }))
      if (options.mixedDates) items[1].actual_date = '2026-10-30'
      const aggregates = items.map(item => ({ fund_id: item.fund_id, fund: item.fund, holding_count: 1, confirmed_holding_count: 1, real_metrics_ready_count: item.real_metrics_ready ? 1 : 0, incomplete_holdings_count: item.real_metrics_ready ? 0 : 1, real_metrics_ready: item.real_metrics_ready, metrics_scope: item.real_metrics_ready ? 'full' : 'none', total_principal: item.amount, confirmed_principal: item.amount, ready_principal: item.real_metrics_ready ? item.amount : undefined, confirmed_shares: item.shares, official_current_market_value: item.current_market_value, official_today_profit: item.today_profit, official_today_change_percent: item.real_metrics_ready ? item.today_change_percent : undefined }))
      return ok({ items, aggregates, summary: { total_principal: '2100', ready_principal: options.pending ? '0' : '2100', total_current_market_value: options.pending ? undefined : '2000', total_today_profit: options.pending ? undefined : '60', total_today_change_percent: '3.09', real_metrics_ready_count: options.pending ? 0 : 2, total_holdings: 2, metrics_scope: options.pending ? 'none' : 'full' } })
    }
    if (path.endsWith('/user/watchlist/groups') || path.includes('/holdings/transactions') || path.includes('/announcements')) return ok([])
    if (path.endsWith('/fund/search')) return ok([fund('000001')])
    if (path.endsWith('/history/fund') && options.compactNavHistory) {
      return ok({
        '000001': {
          fund_id: '000001',
          days: 15,
          points: options.compactNavHistory.map(point => ({
            ...point,
            fund_id: '000001',
            accum_val: '140.0000',
            created_at: `${point.date}T12:00:00Z`,
          })),
        },
      })
    }
    const match = path.match(/\/fund\/(\d{6})(?:\/(\w+))?$/)
    if (match) {
      const [, id, endpoint] = match
      if (endpoint === 'estimate') return ok({ fund_id: id, fund_name: fund(id).name, change_percent: id === '000001' ? '9.0909' : '10', estimate_nav: id === '000001' ? '2.4' : '2.2', prev_nav: options.missingPrevious ? undefined : id === '000001' ? '2.2' : '2', calculated_at: '2026-11-02T08:00:00Z' })
      if (endpoint === 'holdings') return ok({ fund: fund(id), holdings: [] })
      if (endpoint === 'dashboard') return ok({ fund: fund(id) })
      if (!endpoint) return ok(fund(id))
    }
    return ok({})
  })
  return writes
}

test('holds market value and fund list together and keeps pricing choice explicit', async ({ page }) => {
  await mockHoldings(page)
  await page.goto('/holdings')
  const summary = page.getByTestId('holdings-summary')
  await expect(summary.getByText('¥2,000.00', { exact: true })).toBeVisible()
  await expect(summary.getByText('-¥100.00', { exact: true })).toBeVisible()
  await expect(page.getByTestId('holding-aggregate-row')).toHaveCount(2)
  await page.getByRole('button', { name: '盘中预估', exact: true }).click()
  await expect(summary.getByText('¥2,080.00', { exact: true })).toBeVisible()
  await expect(summary.getByText('预估日 2026-11-02', { exact: true })).toBeVisible()
  await expect(summary.getByText(/预估仅供参考/)).toBeVisible()
  await page.getByRole('button', { name: '官方净值', exact: true }).click()
  await expect(summary.getByText('¥2,000.00', { exact: true })).toBeVisible()
})

for (const [layout, viewport] of [
  ['desktop', { width: 1440, height: 1000 }],
  ['narrow mobile', { width: 360, height: 900 }],
] as const) {
  test(`collapsed funds show amounts and link to valuation separately from details on ${layout}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const writes = await mockHoldings(page)
    await page.goto('/holdings')
    const summary = page.getByTestId('holdings-summary')
    await expect(summary.getByText(/已计价 2\/2 笔/)).toBeInViewport({ ratio: 1 })
    await expect(summary.getByRole('meter', { name: '持仓计价进度' })).toBeInViewport({ ratio: 1 })

    const rows = page.getByTestId('holding-aggregate-row')
    const first = rows.first()
    const fund = first.getByRole('link', { name: '测试稳健基金', exact: true })
    await expect(fund).toHaveAttribute('href', '/fund/000001')
    await expect(rows.nth(1).getByRole('link', { name: '测试成长基金', exact: true })).toHaveAttribute('href', '/fund/000002')
    const toggle = first.getByRole('button', { name: /测试稳健基金 明细/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    for (const target of [fund, toggle]) {
      await expect(target).toBeInViewport({ ratio: 1 })
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    for (const amount of ['¥1,200.00', '+¥200.00', '+¥100.00']) {
      await expect(first.getByText(amount, { exact: true })).toBeInViewport({ ratio: 1 })
    }
    await expect(page.getByTestId('holding-detail-row')).toHaveCount(0)
    await toggle.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(first.getByTestId('holding-detail-row')).toBeVisible()
    await expect(rows.nth(1).getByTestId('holding-detail-row')).toHaveCount(0)
    await toggle.press('Space')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(first.getByTestId('holding-detail-row')).toHaveCount(0)
    await expect(page).toHaveURL(/\/holdings$/)
    expect(writes).toEqual([])
  })

  test(`compact official NAV keeps small changes readable on ${layout}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport)
    await page.addInitScript(() => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: 'classic', viewMode: 'professional' })))
    await mockHoldings(page, { compactNavHistory: compactNavPoints })
    await page.goto('/holdings')
    const row = page.getByTestId('holding-aggregate-row').filter({
      has: page.getByRole('heading', { name: '测试稳健基金', exact: true }),
    })
    await row.getByRole('button', { name: '查看 测试稳健基金 明细' }).click()
    await row.getByText('近 15 日官方净值', { exact: true }).click()

    // Check the stroke before the labelling contract so the old flat line fails here.
    const stroke = 'path.recharts-area-curve, path.recharts-line-curve'
    const legacyCompatibleCurve = row.locator(stroke)
    await expect(legacyCompatibleCurve).toBeVisible()
    await expect.poll(() => legacyCompatibleCurve.evaluate(path => (path as SVGPathElement).getBBox().height), {
      message: 'Official NAV stroke should span more than 12 SVG units vertically',
    }).toBeGreaterThan(12)

    const chart = page.getByLabel('近 15 日官方净值走势', { exact: true })
    await expect(chart).toHaveCount(1)
    await expect(chart).toBeVisible()
    await expect(chart).toContainText(/区间净值变化\s*[：:]?\s*\+0\.10%/)
    await expect(chart).toContainText(/最新日涨跌\s*[：:]?\s*-0\.07%/)

    const navTicks = chart.locator('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value')
    await expect.poll(() => navTicks.count()).toBeGreaterThanOrEqual(2)
    const tickValues = (await navTicks.allTextContents()).map(text => Number(text.trim()))
    expect(new Set(tickValues).size).toBeGreaterThanOrEqual(2)
    for (const value of tickValues) {
      expect(value).toBeGreaterThan(127)
      expect(value).toBeLessThan(128)
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width)

    const curve = chart.locator(stroke)
    await curve.scrollIntoViewIfNeeded()
    const bounds = (await curve.boundingBox())!
    for (const [index, point] of compactNavPoints.entries()) {
      const offset = bounds.width * index / (compactNavPoints.length - 1)
      // Stay just inside the plot at each end; the four fixture dates are equally spaced.
      await page.mouse.move(bounds.x + Math.max(10, Math.min(offset, bounds.width - 10)), bounds.y + bounds.height / 2)
      await expect(chart.getByText(point.date, { exact: true })).toBeInViewport()
      await expect(chart.getByText(`净值 ${point.net_asset_val}`, { exact: true })).toBeInViewport()
      const daily = Number(point.daily_return)
      await expect(chart.getByText(`日涨跌 ${daily > 0 ? '+' : ''}${daily.toFixed(2)}%`, { exact: true })).toBeInViewport()
    }
    await page.mouse.move(0, 0)
    await chart.screenshot({ path: testInfo.outputPath(`official-nav-${viewport.width}.png`), animations: 'disabled' })
  })
}

test('compact official NAV does not draw a trend for a single published value', async ({ page }) => {
  await mockHoldings(page, { compactNavHistory: compactNavPoints.slice(0, 1) })
  await page.goto('/holdings')
  const row = page.getByTestId('holding-aggregate-row').filter({ has: page.getByRole('heading', { name: '测试稳健基金', exact: true }) })
  await row.getByRole('button', { name: '查看 测试稳健基金 明细' }).click()
  await row.getByText('近 15 日官方净值', { exact: true }).click()
  const chart = row.getByRole('region', { name: '近 15 日官方净值走势' })
  await expect(chart.getByText('区间净值变化').locator('..')).toContainText('--')
  await expect(chart.locator('.recharts-area-dot')).toBeVisible()
  await expect(chart.locator('.recharts-area-curve')).toHaveCount(0)
})

test('different NAV dates stay visible alongside the amount', async ({ page }) => {
  await mockHoldings(page, { mixedDates: true })
  await page.goto('/holdings')
  await expect(page.getByTestId('holdings-summary').getByText(/净值日 2026-10-30 至 2026-11-02，日期不一致/)).toBeVisible()
})

test('workspace URLs restore tabs, preserve context and follow browser history', async ({ page }) => {
  const writes = await mockHoldings(page)
  const nav = page.getByRole('navigation', { name: '持仓工作区' })
  const tab = (name: string) => nav.getByRole('button', { name, exact: true })
  await page.goto('/holdings?source=test&tab=ledger#workspace')
  await expect(tab('交易记录')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: '流水记录' })).toBeVisible()
  await tab('复核与提醒').click()
  await expect(page).toHaveURL(/\/holdings\?source=test&tab=risk#workspace$/)
  await expect(page.getByText('组合体检', { exact: true })).toBeVisible()
  await tab('导入与对账').click()
  await expect(page).toHaveURL(/\/holdings\?source=test&tab=tools#workspace$/)
  await page.reload()
  await expect(page.getByLabel('CSV 数据')).toBeVisible()
  await tab('导入与对账').click()
  await page.goBack()
  await expect(tab('复核与提醒')).toHaveAttribute('aria-current', 'page')
  await page.goForward()
  await expect(tab('导入与对账')).toHaveAttribute('aria-current', 'page')
  await tab('持仓').click()
  await expect(page).toHaveURL(/\/holdings\?source=test#workspace$/)
  await page.getByRole('button', { name: '记一笔', exact: true }).click()
  await expect(page).toHaveURL(/\/holdings\?source=test&tab=record#workspace$/)
  await page.reload()
  await expect(page.getByLabel('买入金额（元）')).toBeVisible()
  await page.getByRole('button', { name: '返回持仓', exact: true }).click()
  await expect(page.getByTestId('holdings-summary')).toBeVisible()
  expect(writes).toEqual([])
})

test('empty overview, legacy tab and review keep a single set of entry actions', async ({ page }) => {
  const writes = await mockHoldings(page, { empty: true })
  for (const tab of ['unknown', 'list', 'risk']) {
    await page.goto('/holdings?tab=' + tab)
    await expect(page.getByRole('button', { name: '录入已有持仓', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '记一笔', exact: true })).toHaveCount(0)
  }
  await page.getByRole('button', { name: '录入已有持仓', exact: true }).click()
  await expect(page.getByLabel('持有份额', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('持有份额', { exact: true })).toBeVisible()
  expect(writes).toEqual([])
})

test('zero official coverage cannot silently display estimate figures', async ({ page }) => {
  await mockHoldings(page, { pending: true })
  await page.goto('/holdings')
  const summary = page.getByTestId('holdings-summary')
  await expect(summary.getByText('等待净值更新')).toBeVisible()
  await expect(summary.getByText(/已计价 0\/2 笔/)).toBeVisible()
  await expect(summary.getByRole('meter', { name: '持仓计价进度' })).toHaveAttribute('aria-valuenow', '0')
  await expect(summary.getByText('¥2,080.00', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '盘中预估', exact: true }).click()
  await expect(summary.getByText('¥2,080.00', { exact: true })).toBeVisible()
})

test('loading and failure do not look like an empty portfolio', async ({ page }) => {
  await mockHoldings(page, { fail: true })
  await page.goto('/holdings')
  await expect(page.getByText('测试持仓服务暂不可用')).toBeVisible()
  await expect(page.getByRole('button', { name: '记录第一笔' })).toHaveCount(0)
})

test('first record does not seed demo data and saves the original buy contract', async ({ page }) => {
  const writes = await mockHoldings(page, { empty: true })
  await page.goto('/holdings')
  await expect(page.getByRole('button', { name: '记录第一笔', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '记一笔', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '导入历史记录', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '记录第一笔' }).click()
  await page.getByLabel('基金', { exact: true }).fill('000001')
  await page.getByRole('list', { name: '基金搜索结果' }).getByRole('button', { name: /测试稳健基金/ }).click()
  await page.getByLabel('买入金额（元）').fill('1000')
  await page.getByRole('button', { name: '保存买入记录' }).click()
  await expect(page.getByTestId('holdings-summary')).toBeVisible()
  await expect(page).toHaveURL(/\/holdings$/)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({ path: '/api/v1/user/holdings', body: { fund_id: '000001', amount: '1000' } })
})

test('mobile money, controls and secondary actions remain usable in all themes', async ({ page }) => {
  await mockHoldings(page)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const theme of ['classic', 'dark', 'cyber']) {
    await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
    await page.goto('/holdings')
    await expect(page.getByTestId('holdings-summary')).toBeVisible()
    await expect(page.getByTestId('holding-aggregate-row')).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    await page.getByRole('button', { name: '交易记录', exact: true }).click()
    await expect(page.getByRole('button', { name: '持仓', exact: true })).toBeVisible()
  }
})


test('partial official coverage compares only the priced market value and its cost', async ({ page }) => {
  await mockHoldings(page, { partial: true })
  await page.goto('/holdings')
  const summary = page.getByTestId('holdings-summary')
  await expect(summary.getByText('已计价持仓市值', { exact: true })).toBeVisible()
  await expect(summary.getByText('¥1,200.00', { exact: true })).toBeVisible()
  await expect(summary.getByText('+¥200.00', { exact: true })).toBeVisible()
  await expect(summary.getByText(/已计价 1\/2 笔/)).toBeVisible()
  await expect(summary.getByRole('meter', { name: '持仓计价进度' })).toHaveAttribute('aria-valuenow', '1')
  await expect(summary.getByRole('meter')).toHaveAttribute('aria-valuemax', '2')
  await page.getByRole('button', { name: '分笔明细' }).click()
  await expect(page.getByTestId('holding-detail-row').nth(1).getByText('¥880.00', { exact: true })).toHaveCount(0)
})

test('waiting for holdings never shows first-record onboarding', async ({ page }) => {
  await mockHoldings(page, { delay: 1500 })
  await page.goto('/holdings')
  await expect(page.getByRole('status', { name: '' }).filter({ hasText: '正在读取持仓' })).toBeVisible()
  await expect(page.getByRole('button', { name: '记录第一笔' })).toHaveCount(0)
  await expect(page.getByTestId('holdings-summary')).toBeVisible()
})

test('sale keeps share and cost contracts explicit and correction dividend adjustment remain reachable', async ({ page }) => {
  const writes = await mockHoldings(page)
  await page.goto('/holdings')
  await page.getByRole('button', { name: '查看 测试稳健基金 明细' }).click()
  const row = page.getByTestId('holding-detail-row')
  await row.getByRole('button', { name: '校正 测试稳健基金 持仓' }).click()
  await expect(row.getByText('校正持仓口径', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: '记录 测试稳健基金 分红' }).click()
  await expect(row.getByText('记录分红 / 红利再投', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: '调整 测试稳健基金 份额' }).click()
  await expect(row.getByText('记录份额调整', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: '卖出/减仓 测试稳健基金 持仓' }).click()
  const cost = row.getByLabel('减少成本本金（非到账金额）')
  const shares = row.getByLabel('卖出份额（优先填写）')
  await cost.fill('200')
  await shares.fill('50')
  await expect(cost).toHaveValue('')
  await row.getByRole('button', { name: '确认减仓', exact: true }).click()
  expect(writes).toHaveLength(1)
  expect(writes[0].path).toBe('/api/v1/user/holdings/lot-000001/sell')
  expect(writes[0].body).toMatchObject({ shares: '50', sell_all: false })
})

test('desktop and narrow mobile reference captures', async ({ page }, testInfo) => {
  await mockHoldings(page)
  for (const theme of ['classic', 'dark', 'cyber']) {
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: width > 1000 ? 1000 : 900 })
      await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
      await page.goto('/holdings')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const summary = page.getByTestId('holdings-summary')
      const record = page.getByRole('button', { name: '记一笔', exact: true })
      for (const text of ['¥2,000.00', '-¥100.00', '+¥60.00', '净值日 2026-11-02']) {
        await expect(summary.getByText(text, { exact: true })).toBeInViewport({ ratio: 1 })
      }
      await expect(record).toBeInViewport({ ratio: 1 })
      const nav = page.getByRole('navigation', { name: '持仓工作区' })
      const controls = nav.getByRole('button').or(record).or(page.getByRole('group', { name: '净值口径' }).getByRole('button'))
      await expect(controls).toHaveCount(7)
      expect(await controls.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44 && node.getBoundingClientRect().width >= 44))).toBe(true)
      await expect(page.getByTestId('holding-aggregate-row')).toHaveCount(2)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: testInfo.outputPath(theme + '-' + width + '.png'), fullPage: true })
    }
  }
})


test('missing previous NAV preserves current valuation and leaves daily movement unknown', async ({ page }) => {
  await mockHoldings(page, { missingPrevious: true })
  await page.goto('/holdings')
  await page.getByRole('button', { name: '盘中预估', exact: true }).click()
  await expect(page.getByTestId('holdings-summary').getByText('¥2,080.00', { exact: true })).toBeVisible()
  const first = page.getByTestId('holding-aggregate-row').first()
  await expect(first.getByText('¥1,200.00', { exact: true })).toBeVisible()
  await expect(first.getByText('--', { exact: true })).toBeVisible()
})

test('redemption proceeds and fees are a pair, never the removed cost', async ({ page }) => {
  const writes = await mockHoldings(page)
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/holdings')
  await page.getByRole('button', { name: '查看 测试稳健基金 明细' }).click()
  const row = page.getByTestId('holding-detail-row')
  await row.getByRole('button', { name: '卖出/减仓 测试稳健基金 持仓' }).click()
  await row.getByLabel('卖出份额（优先填写）').fill('50')
  await row.getByLabel('实际到账（元）').fill('54.90')
  const save = row.getByRole('button', { name: '确认减仓', exact: true })
  await save.click()
  await expect(row).toContainText('请同时填写实际到账和赎回费')
  expect(writes).toHaveLength(0)
  await row.getByLabel('赎回费（元）').fill('0.10')
  await save.click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0].path).toBe('/api/v1/user/holdings/lot-000001/sell/settled')
  expect(writes[0].body).toMatchObject({ shares: '50', redemption_net: '54.90', redemption_fee: '0.10' })
  expect(writes[0].body).not.toHaveProperty('amount', '54.90')
})
