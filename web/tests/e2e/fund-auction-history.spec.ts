import { expect, test, type Page } from '@playwright/test'
import { readabilityIssues } from '../helpers/readability'

const names: Record<string, string> = { '005827': '易方达蓝筹精选混合', '003095': '中欧医疗健康混合' }

async function mockAuction(page: Page, options: { holdingState?: 'empty' | 'error' | 'zero' | 'partial'; minimal?: boolean; authenticated?: boolean; session?: 'call_auction' | 'morning'; historyError?: boolean; emptyHistory?: boolean; delayedSecondFund?: boolean } = {}) {
  const requested: string[] = []
  let historyError = options.historyError
  await page.addInitScript(minimal => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: 'classic', viewMode: minimal ? 'minimal' : 'professional' })), options.minimal)
  const fund = (id: string) => ({ id, name: names[id], type: '混合型', manager: '测试经理', company: '测试基金公司', net_asset_val: '1.5', scale: '0', updated_at: '2026-11-02T15:00:00Z' })
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    requested.push(url.pathname)
    const ok = (data: unknown, meta?: unknown) => route.fulfill({ json: { success: true, data, ...(meta ? { meta } : {}) } })
    if (url.pathname.endsWith('/auth/me')) return options.minimal || options.authenticated
      ? ok({ user: { id: 'test-user', email: 'test@example.com', display_name: '测试用户' }, expires_at: '2099-01-01T00:00:00Z' })
      : route.fulfill({ status: 401, json: { success: false } })
    if (url.pathname.endsWith('/auth/config')) return ok({ email_code_login_enabled: true, google_login_enabled: false })
    if (url.pathname.includes('/announcements')) return ok([])
    if (url.pathname.endsWith('/market/status')) return ok({ is_trading: options.session === 'morning', is_trading_day: true, session: options.session || 'call_auction', current_time: '2026-11-03T09:20:00+08:00', current_date: '2026-11-03', display_date: '2026-11-03', previous_trading_day: '2026-11-02', last_trading_day: '2026-11-02', next_trading_day: '2026-11-04', time_until_next_session_seconds: 600, time_until_next_transition_seconds: 600, timezone: 'Asia/Shanghai', covered_years: [2026] })
    if (url.pathname.endsWith('/user/watchlist/groups')) return ok([{ id: 'group', name: '自选基金', funds: Object.keys(names).map(id => ({ fund_id: id, fund: fund(id) })) }])
    if (url.pathname.endsWith('/fund/search')) return ok(Object.keys(names).map(fund))
    const match = url.pathname.match(/\/fund\/(\d{6})(?:\/(.+))?$/)
    if (match) {
      const [, id, endpoint] = match
      if (endpoint === 'holdings') {
        if (options.holdingState === 'error') return route.fulfill({ status: 503, json: { success: false } })
        const item = { item_type: 'stock', code: '600001', name: '测试持仓', holding_ratio: '0', reporting_period: '2026-09-30' }
        const items = options.holdingState === 'zero' ? [item] : options.holdingState === 'partial' ? [item, { ...item, code: '600002', holding_ratio: undefined }] : []
        return ok({ fund: fund(id), holdings: [], display_items: items })
      }
      if (endpoint === 'history') {
        if (options.delayedSecondFund && id === '003095') await new Promise(resolve => setTimeout(resolve, 1400))
        if (historyError) return route.fulfill({ status: 503, json: { success: false, error: { message: '历史数据服务暂不可用' } } })
        return ok({ fund_id: id, days: 30, points: options.emptyHistory ? [] : [
          { fund_id: id, date: '2026-10-30', net_asset_val: id === '005827' ? '1.4' : '2.1', daily_return: '1' },
          { fund_id: id, date: '2026-11-02', net_asset_val: id === '005827' ? '1.5' : '2.2', daily_return: '2' },
        ] })
      }
      if (endpoint === 'dashboard') return ok({ fund: fund(id), estimate: { fund_id: id, fund_name: names[id], change_percent: '9.99', estimate_nav: '1.6', prev_nav: '1.5', ...(options.holdingState === 'empty' && { holding_details: [], total_hold_ratio: '0' }) }, time_series: [], session: 'call_auction' })
      if (endpoint === 'timeseries') return ok({ points: [] })
      if (!endpoint) return ok(fund(id))
    }
    return ok({})
  })
  return { requested, recover: () => { historyError = false } }
}

test('auction keeps fund name and code while hiding intraday estimates', async ({ page }) => {
  await mockAuction(page)
  await page.goto('/?fund=005827')
  await expect(page.getByRole('heading', { name: names['005827'], exact: true })).toBeVisible()
  await expect(page.getByText('基金代码：005827', { exact: true })).toBeVisible()
  await expect(page.getByText('等待开盘', { exact: true })).toBeVisible()
  await expect(page.getByText('+9.99%', { exact: true })).toHaveCount(0)
})

test('auction still requests and displays published official NAV history', async ({ page }) => {
  const { requested } = await mockAuction(page)
  await page.goto('/?fund=005827')
  await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeVisible()
  await expect(page.getByText('区间变化', { exact: true })).toBeVisible()
  expect(requested).toContain('/api/v1/fund/005827/history')
  await expect(page.getByText('官方净值公布后会自动补上。', { exact: true })).toHaveCount(0)
})

test('minimal auction cards retain distinct fund identities', async ({ page }) => {
  await mockAuction(page, { minimal: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  for (const [id, name] of Object.entries(names)) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    await expect(page.getByText('基金代码：' + id, { exact: true })).toBeVisible()
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
})

test('opening the first minimal watchlist card lands on that fund rather than returning to the brand entry', async ({ page }) => {
  await mockAuction(page, { minimal: true })
  await page.goto('/')
  await page.getByRole('button', { name: `查看 ${names['005827']} 详情` }).click()
  await expect(page).toHaveURL('/fund/005827')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(names['005827'])
  await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeVisible()
})

test('history failure is recoverable and never described as unpublished NAV', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const mock = await mockAuction(page, { historyError: true })
  await page.goto('/?fund=005827')
  await expect(page.getByText('历史净值暂时无法读取', { exact: true })).toBeVisible()
  await expect(page.getByText('官方净值公布后会自动补上。', { exact: true })).toHaveCount(0)
  const failedRetry = page.waitForResponse(response => response.url().includes('/history?') && response.status() === 503)
  await page.getByRole('button', { name: '重试历史净值' }).click()
  await failedRetry
  await expect(page.getByText('历史净值暂时无法读取', { exact: true })).toBeVisible()
  mock.recover()
  await page.getByRole('button', { name: '重试历史净值' }).click()
  await expect(page.getByText('区间变化', { exact: true })).toBeVisible()
  expect(pageErrors).toEqual([])
})

test('empty history describes missing collected records without implying no publication', async ({ page }) => {
  await mockAuction(page, { emptyHistory: true })
  await page.goto('/?fund=005827')
  await expect(page.getByText('暂无已收录的官方净值记录', { exact: true })).toBeVisible()
  await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeVisible()
})

test('switching funds during auction cannot show the previous fund history', async ({ page }) => {
  await mockAuction(page, { authenticated: true, delayedSecondFund: true })
  await page.goto('/?fund=005827')
  await expect(page.getByText('+7.14%', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '下一只', exact: true }).click()
  await expect(page.getByRole('heading', { name: names['003095'], exact: true })).toBeVisible()
  await expect(page.getByText('历史净值正在同步', { exact: true })).toBeVisible()
  await expect(page.getByText('+7.14%', { exact: true })).toHaveCount(0)
  await expect(page.getByText('+4.76%', { exact: true })).toBeVisible()
})

test('missing holding coverage is not presented as a verified zero', async ({ page }) => {
  await mockAuction(page, { session: 'morning' })
  await page.goto('/?fund=005827')
  await expect(page.getByText('交易中', { exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: '估值依据' }).getByText('重仓股覆盖', { exact: true }).locator('xpath=..')).toContainText('暂无数据')
  await expect(page.getByRole('region', { name: '估值依据' }).getByText('持仓占比', { exact: true }).locator('xpath=..')).toContainText('暂无数据')
  await expect(page.getByText('0.00%', { exact: true })).toHaveCount(0)
})

for (const [session, holdingState, coverage, ratio] of [
  ['call_auction', 'empty', '暂无数据', '暂无数据'],
  ['call_auction', 'error', '暂不可用', '暂不可用'],
  ['call_auction', 'zero', '1 只', '0.00%'],
  ['call_auction', 'partial', '2 只', '数据不全'],
  ['morning', 'empty', '暂无数据', '暂无数据'],
] as const) {
  test(session + ' holding metrics distinguish ' + holdingState, async ({ page }) => {
    await mockAuction(page, { session, holdingState })
    await page.goto('/?fund=005827')
    const summary = page.getByRole('region', { name: '估值依据' })
    await expect(summary.getByText('重仓股覆盖', { exact: true }).locator('..')).toContainText(coverage)
    await expect(summary.getByText('持仓占比', { exact: true }).locator('..')).toContainText(ratio)
    if (holdingState === 'zero') {
      await expect(summary).toContainText('2026-09-30')
      await expect(page.getByText('持仓来源：基金自身披露持仓 · 披露报告期：2026-09-30', { exact: true })).toBeVisible()
    }
  })
}

test('open trading still shows intraday estimates alongside official history', async ({ page }) => {
  await mockAuction(page, { session: 'morning' })
  await page.goto('/?fund=005827')
  await expect(page.getByRole('heading', { name: names['005827'], exact: true })).toBeVisible()
  await expect(page.getByText('+9.99%', { exact: true })).toBeVisible()
  await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeVisible()
})

test('auction identity and history remain readable on desktop and mobile', async ({ page }, testInfo) => {
  await mockAuction(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, theme] of [[1440, 'classic'], [390, 'dark'], [320, 'cyber']] as const) {
    await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/?fund=005827')
    await expect(page.getByRole('heading', { name: names['005827'], exact: true })).toBeVisible()
    await expect(page.getByText('区间变化', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    await page.getByText('近 30 日官方净值', { exact: true }).scrollIntoViewIfNeeded()
    const historyPanel = page.getByText('近 30 日官方净值', { exact: true }).locator('xpath=ancestor::section[1]')
    await expect(historyPanel.locator('.recharts-area-curve')).toBeVisible()
    await expect.poll(() => readabilityIssues(page, '[aria-label="官方净值区间"] button')).toEqual([])
    await historyPanel.screenshot({ path: testInfo.outputPath(`history-${theme}-${width}.png`), animations: 'disabled' })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: testInfo.outputPath(`auction-${theme}-${width}.png`), fullPage: true, animations: 'disabled' })
  }
})

test('intraday slots follow Beijing time and the largest drag stays visible', async ({ page }, testInfo) => {
  await mockAuction(page, { session: 'morning' })
  const fund = { id: '005827', name: '成长精选混合 · 示例', category_name: '混合型', manager: '示例经理', company: '示例基金管理有限公司' }
  const stocks = [
    ['云川科技', '8.46', '0.1832'], ['山海智造', '7.85', '-0.2472'], ['海川电子', '6.25', '0.0802'], ['新辰能源', '5.20', '0.1352'],
  ].map(([name, ratio, contribution], i) => ({ stock_name: name, stock_code: String(600001 + i), holding_ratio: ratio, contribution }))
  const points = [0.12, 0.25, 0.18, 0.32, 0.29, 0.39, 0.3, 0.16, 0.2, 0.31, 0.34, 0.35, 0.44, 0.40, 0.49, 0.55, 0.48, 0.43, 0.36, 0.31, 0.27, 0.18, 0.24, 0.17, 0.1514]
    .map((change, i) => ({ timestamp: new Date(Date.UTC(2026, 10, 3, 1, 30 + i * 5)).toISOString(), change_percent: String(change) }))
  await page.route('**/fund/005827/**', async route => {
    const path = new URL(route.request().url()).pathname
    const ok = (data: unknown, meta?: unknown) => route.fulfill({ json: { success: true, data, ...(meta ? { meta } : {}) } })
    if (path.endsWith('/dashboard')) return ok({ fund, estimate: {
      fund_id: fund.id, change_percent: '0.1514', estimate_nav: '1.5023', prev_nav: '1.5000', total_hold_ratio: '27.76',
      data_source: '同基金份额披露持仓（007639）', calculated_at: points.at(-1)!.timestamp, holding_details: stocks,
    } }, { data_source: '同基金份额披露持仓（007639）' })
    if (path.endsWith('/holdings')) return ok({ fund, display_items: stocks.map(item => ({
      code: item.stock_code, name: item.stock_name, item_type: 'stock', holding_ratio: item.holding_ratio, reporting_period: '2026-09-30',
    })) }, { data_source: 'portfolio_share:007639' })
    if (path.endsWith('/history')) {
      const navs = [1.422, 1.434, 1.425, 1.418, 1.441, 1.448, 1.471, 1.463, 1.475, 1.454, 1.467, 1.487, 1.479, 1.493, 1.483, 1.492, 1.5]
      const dates = ['09', '12', '13', '14', '15', '16', '19', '20', '21', '22', '23', '26', '27', '28', '29', '30']
      return ok({ fund_id: fund.id, days: 30, points: navs.map((nav, i) => ({
        date: dates[i] ? '2026-10-' + dates[i] : '2026-11-02', net_asset_val: String(nav),
      })) })
    }
    if (path.endsWith('/timeseries')) return ok({ display_date: '2026-11-03', points })
    return route.fallback()
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, theme] of [[1440, 'dark'], [390, 'classic']] as const) {
    await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
    await page.setViewportSize({ width, height: 1000 })
    await page.goto('/?fund=005827')
    await expect(page.getByText(/北京时间 .*11:30:00/)).toBeVisible()
    await expect(page.getByText('分时最高 +0.55%')).toBeVisible()
    const basis = page.getByRole('region', { name: '估值依据' })
    await expect(basis.getByRole('listitem').first()).toContainText('山海智造')
    await expect(basis.getByRole('listitem').first()).toContainText('-0.2472%')
    await expect(basis).toContainText('27.76%')
    await expect(basis).toContainText('2026-09-30')
    await expect(page.getByText('当前估值参考：同基金份额披露持仓（007639） · 披露报告期：2026-09-30', { exact: true })).toBeVisible()
    await expect(page.getByText('持仓来源：同基金份额披露持仓（007639） · 披露报告期：2026-09-30', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
    await expect(page.locator('.recharts-area-curve').last()).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.screenshot({ path: testInfo.outputPath(`valuation-${width}.png`), animations: 'disabled' })
  }
})

test('switching NAV periods uses the requested window without leaking the previous series', async ({ page }) => {
  await mockAuction(page, { session: 'morning' })
  await page.setViewportSize({ width: 360, height: 800 })
  await page.route('**/fund/005827/history?days=90', route => route.fulfill({ json: { success: true, data: {
    fund_id: '005827', days: 90, points: [{ date: '2026-11-02', net_asset_val: '2.3489', daily_return: '1.27' }],
  } } }))
  await page.route('**/fund/005827/history?days=180', route => route.fulfill({ json: { success: true, data: {
    fund_id: '003095', days: 180, points: [{ date: '2026-11-02', net_asset_val: '9.9999' }],
  } } }))
  await page.goto('/?fund=005827')
  const ranges = page.getByRole('group', { name: '官方净值区间' })
  await expect(page.getByText('+7.14%', { exact: true })).toBeVisible()
  await ranges.getByRole('button', { name: '90 日' }).click()
  await expect(page.getByText('近 90 日官方净值', { exact: true })).toBeVisible()
  await expect(page.getByText('最新净值').locator('..')).toContainText('2.3489')
  await expect(ranges.getByRole('button', { name: '90 日' })).toBeFocused()
  await expect(page.getByText('区间变化').locator('..')).toContainText('--')
  await expect(page.getByText('+7.14%', { exact: true })).toHaveCount(0)
  await ranges.getByRole('button', { name: '180 日' }).click()
  await expect(page.getByText('历史净值暂时无法读取', { exact: true })).toBeVisible()
  await expect(page.getByText('9.9999')).toHaveCount(0)
  await ranges.getByRole('button', { name: '30 日' }).click()
  await expect(page.getByText('+7.14%', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('a repeating warming response keeps retrying until disclosure arrives', async ({ page }) => {
  await mockAuction(page)
  let reads = 0
  await page.route('**/fund/005827/holdings', async route => {
    reads++
    const warming = reads <= 2
    const fund = { id: '005827', name: names['005827'] }
    const display_items = warming ? [] : [{ item_type: 'stock', code: '600001', name: '测试持仓', holding_ratio: '7.56', reporting_period: '2026-09-30' }]
    await route.fulfill({ json: { success: true, data: { fund, holdings: [], display_items }, meta: { cache_status: warming ? 'warming' : '' } } })
  })
  await page.goto('/?fund=005827')
  const basis = page.getByRole('region', { name: '估值依据' })
  await expect(basis).toContainText('7.56%', { timeout: 16000 })
  expect(reads).toBe(3)
})

test('failed upstream refresh keeps available NAVs visible with a retry action', async ({ page }) => {
  await mockAuction(page)
  let failed = true
  await page.route('**/fund/005827/history?days=30', route => route.fulfill({ json: {
    success: true, meta: { cache_status: failed ? 'stale' : '' },
    data: { fund_id: '005827', days: 30, points: [{ date: '2026-10-30', net_asset_val: '1.1234' }] },
  } }))
  await page.goto('/?fund=005827')
  await expect(page.getByText('最新净值').locator('..')).toContainText('1.1234')
  await expect(page.getByText(/历史净值更新失败/)).toBeVisible()
  failed = false
  await page.getByRole('button', { name: '重试历史净值' }).click()
  await expect(page.getByText(/历史净值更新失败/)).toHaveCount(0)
})

test('unverified NAV dates suppress interval changes until a verified chart is returned', async ({ page }) => {
  await mockAuction(page)
  let aligned = false
  await page.route('**/fund/005827/history?days=30', route => route.fulfill({ json: { success: true, data: {
    fund_id: '005827', days: 30, date_check: aligned ? 'aligned' : 'unverified', points: [
      { date: aligned ? '2026-09-14' : '2026-09-13', net_asset_val: '1.4' },
      { date: '2026-09-15', net_asset_val: '1.5' },
    ],
  } } }))
  await page.goto('/?fund=005827')
  const panel = page.getByRole('region', { name: '近 30 日官方净值' })
  await expect(panel).toContainText('部分净值日期待核对')
  await expect(panel).not.toContainText('+7.14%')
  await expect(panel.locator('.recharts-area-curve')).toHaveCount(0)
  aligned = true
  await panel.getByRole('button', { name: '重新核对日期' }).click()
  await expect(panel).toContainText('已按来源核对净值日期')
  await expect(panel).toContainText('2026-09-14')
  await expect(panel).toContainText('+7.14%')
})

for (const width of [390, 1440]) {
  test(`standalone fund page supports section links and private local favorites at ${width}`, async ({ page }, testInfo) => {
    const { requested } = await mockAuction(page, { session: 'morning' })
    await page.setViewportSize({ width, height: 960 })
    await page.goto('/fund/005827')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(names['005827'])
    await expect(page.getByText('+9.99%', { exact: true })).toBeVisible()
    const nav = page.getByRole('navigation', { name: '基金详情导航' })
    await expect(nav.getByRole('link', { name: '公告' })).toHaveAttribute('href', '/observations/005827')
    await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '加入本机自选' }).click()
    await expect(page.getByRole('button', { name: '移出本机自选' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: '移出本机自选' })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath(`detail-${width}.png`), animations: 'disabled' })
    await nav.getByRole('link', { name: '净值' }).click()
    await expect(page.getByRole('group', { name: '官方净值区间' })).toBeInViewport()
    await nav.getByRole('link', { name: '持仓' }).click()
    await expect(page.locator('#disclosures')).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.goto('/')
    await expect(page.getByRole('navigation', { name: '本机自选' }).getByRole('link', { name: names['005827'] })).toHaveAttribute('href', '/fund/005827')
    expect(requested.some(url => url.includes('/user/'))).toBe(false)
  })
}

test('standalone route respects explicit fund with a signed-in minimal preference', async ({ page }) => {
  await mockAuction(page, { minimal: true })
  await page.goto('/fund/003095')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(names['003095'])
  await expect(page.getByText('等待开盘', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '已在自选' })).toHaveAttribute('href', '/watchlist')
  await page.getByRole('button', { name: '下一只', exact: true }).click()
  await expect(page).toHaveURL('/fund/005827')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(names['005827'])
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(names['003095'])
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('自选概览')
})

test('a fund without an estimate leads with real NAV history instead of an empty chart', async ({ page }) => {
  await mockAuction(page, { session: 'morning' })
  await page.route('**/fund/019204/dashboard*', route => route.fulfill({ json: { success: true, data: {
    fund: { id: '019204', name: '测试债券 C', type: 'bond' }, time_series: [],
  } } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/fund/019204')
  await expect(page.getByRole('heading', { name: '测试债券 C' })).toBeVisible()
  await expect(page.getByText('暂无盘中估值', { exact: true })).toBeVisible()
  await expect(page.getByText('近 30 日官方净值', { exact: true })).toBeInViewport()
  await expect(page.getByText('最新净值').locator('..')).toContainText('2.2000')
  await expect(page.getByRole('heading', { name: '分时走势' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: '估值依据' })).toBeVisible()
})
