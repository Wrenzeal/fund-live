import { expect, test, type Page } from '@playwright/test'
import { readabilityIssues } from '../helpers/readability'

const lot = { id: 'lot1', fund_id: '000001', fund: { id: '000001', name: '稳健混合 A' }, amount: '1000',
  actual_date: '2026-11-02', real_metrics_ready: true, current_market_value: '1200', today_profit: '100' }
const second = { ...lot, id: 'lot2', fund_id: '000002', fund: { id: '000002', name: '成长精选混合 C' },
  amount: '1100', current_market_value: '800', today_profit: '-40' }

async function setup(page: Page, items: Partial<typeof lot & { real_metrics_stale: boolean }>[]) {
  const requests: string[] = []
  let fail = false
  let signedIn = true
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    requests.push(`${request.method()} ${path}`)
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (path.endsWith('/auth/logout')) { signedIn = false; return ok({}) }
    if (path.endsWith('/auth/me')) return signedIn ? ok({ user: { id: 'u1', display_name: '样本用户', email: 'sample@example.com' } }) : route.fulfill({ status: 401, json: {} })
    if (path.endsWith('/market/status')) return ok({ current_date: '2026-11-02', is_trading_day: true, session: 'after_hours' })
    if (path.endsWith('/user/holdings')) return fail ? route.fulfill({ status: 503, json: { success: false } }) : ok({ items, aggregates: [], summary: { total_holdings: items.length } })
    return ok([])
  })
  return { requests, setFailure(value: boolean) { fail = value } }
}

test('official home groups lots, matches holdings, and loads no transactions, estimates or writes', async ({ page }) => {
  const { requests } = await setup(page, [lot, second, { ...lot, id: 'lot3', amount: '100', current_market_value: '110', today_profit: '-10' }])
  await page.goto('/')
  const summary = page.getByRole('region', { name: '我的资产概览' })
  for (const value of ['¥2,110.00', '-¥90.00', '+¥50.00', '今日变动', '2 只基金', '已计价 3/3 笔']) await expect(summary).toContainText(value)
  const moves = page.getByRole('region', { name: '盈亏来源' })
  await expect(moves.getByRole('link', { name: /稳健混合/ })).toContainText('+¥90.00')
  await expect(moves.getByRole('link', { name: /成长精选/ })).toHaveAttribute('href', '/?fund=000002')
  await moves.getByRole('button', { name: '持有盈亏' }).click()
  await expect(moves.getByRole('link', { name: /成长精选/ })).toContainText('-¥300.00')
  await expect(moves.getByRole('link', { name: /稳健混合/ })).toContainText('+¥210.00')
  expect(requests.filter(r => !r.startsWith('GET ') || /transactions|estimate|dashboard/.test(r))).toEqual([])
  await summary.getByRole('link', { name: '查看持仓' }).click()
  await expect(page.getByTestId('holdings-summary')).toContainText('¥2,110.00')
  await expect(page.getByTestId('holdings-summary')).toContainText('-¥90.00')
})

test('mixed dates, stale NAV and missing profit are not represented as today or zero', async ({ page }) => {
  await setup(page, [lot, { ...second, actual_date: '2026-10-30', today_profit: undefined, real_metrics_stale: true },
    { ...lot, id: 'lot3', real_metrics_ready: false }])
  await page.goto('/')
  const summary = page.getByRole('region', { name: '我的资产概览' })
  for (const value of ['¥2,000.00', '-¥100.00', '已计价 2/3 笔', '日期不一致', '部分净值待更新', '1/2 笔', '各净值日变动']) await expect(summary).toContainText(value)
  await expect(summary).not.toContainText('今日变动')
  const moves = page.getByRole('region', { name: '盈亏来源' })
  await expect(moves).not.toContainText('¥0.00')
  await expect(moves).toContainText('部分')
})

test('distinguishes loading failure, empty account and retry without fictional assets', async ({ page }) => {
  const mock = await setup(page, [])
  mock.setFailure(true)
  await page.goto('/')
  await expect(page.getByText('持仓暂时无法读取')).toBeVisible()
  await expect(page.getByRole('link', { name: '录入已有持仓' })).toHaveCount(0)
  mock.setFailure(false)
  await page.getByRole('button', { name: '重新读取持仓' }).click()
  await expect(page.getByRole('link', { name: '录入已有持仓' })).toHaveAttribute('href', '/holdings?tab=record&recordKind=opening')
  await expect(page.getByRole('main')).not.toContainText('¥0.00')
  await expect(page.getByRole('button', { name: '在 FundLive 搜索基金' })).toBeVisible()
})

test('pending positions stay unpriced and a confirmed zero is displayed after refresh', async ({ page }) => {
  const pending = { ...lot, real_metrics_ready: false, current_market_value: '1000', today_profit: '0' }
  await setup(page, [pending])
  await page.goto('/')
  const summary = page.getByRole('region', { name: '我的资产概览' })
  await expect(summary).toContainText('等待净值更新')
  await expect(summary).not.toContainText('¥')
  pending.real_metrics_ready = true
  await page.getByRole('button', { name: '刷新持仓' }).click()
  await expect(summary).toContainText('¥1,000.00')
  await expect(summary).toContainText('¥0.00')
})

test('hidden amounts persist, stay out of the DOM and disappear after logout', async ({ page }) => {
  await setup(page, [lot, second])
  await page.goto('/')
  await page.getByRole('button', { name: '隐藏首页金额' }).click()
  await expect(page.getByRole('main')).not.toContainText('¥')
  await page.reload()
  await expect(page.getByRole('button', { name: '显示首页金额' })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText('¥')
  await page.getByRole('button', { name: '显示首页金额' }).click()
  await expect(page.getByRole('main')).toContainText('¥2,000.00')
  await page.getByRole('button', { name: '打开样本用户的账户菜单' }).click()
  await page.getByRole('button', { name: /退出登录/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你的基金里，都装了什么？')
  await expect(page.getByRole('main')).not.toContainText('稳健混合')
  await expect(page.getByRole('main')).not.toContainText('¥')
})

test('portfolio layout remains readable in three saved themes on mobile and desktop', async ({ page }, testInfo) => {
  await setup(page, [lot, second, { ...lot, fund_id: '000003', id: 'lot3', fund: { id: '000003', name: '先进制造与科技创新产业升级混合型证券投资基金发起式 A' }, amount: '4000', current_market_value: '4321.25', today_profit: '62.20' }])
  for (const [width, theme] of [[390, 'dark'], [1440, 'classic'], [320, 'cyber']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(page.getByRole('region', { name: '我的资产概览' })).toContainText('¥6,321.25')
    await expect(page.getByRole('region', { name: '盈亏来源' })).toContainText('先进制造')
    await expect.poll(() => readabilityIssues(page, '[aria-label="我的资产概览"] p, [aria-label="我的资产概览"] a, [aria-label="盈亏来源"] button, [aria-label="盈亏来源"] span')).toEqual([])
    const amount = page.getByText('+¥62.20', { exact: true })
    expect(await amount.evaluate(el => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.screenshot({ path: testInfo.outputPath(`portfolio-${width}.png`), animations: 'disabled' })
  }
})
