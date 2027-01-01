import { expect, test, type Page } from '@playwright/test'

async function mockAnonymous(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/me')) {
      await route.fulfill({ status: 401, json: { success: false } })
      return
    }
    if (path.endsWith('/auth/config')) {
      await route.fulfill({ json: { success: true, data: { email_code_login_enabled: true, google_login_enabled: false } } })
      return
    }
    if (path.endsWith('/fund/search')) {
      const id = new URL(route.request().url()).searchParams.get('q')
      await route.fulfill({ json: { success: true, data: [{ id, name: `测试精选基金${id}` }] } })
      return
    }
    await route.fulfill({ json: { success: true, data: null } })
  })
}

test('guest homepage introduces the brand without requesting a default fund valuation', async ({ page }) => {
  const valuationRequests: string[] = []
  await mockAnonymous(page)
  page.on('request', request => {
    if (/\/api\/v1\/(fund\/\d{6}\/|user\/)/.test(request.url())) valuationRequests.push(request.url())
  })
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你的基金里，都装了什么？')
  await expect(page.getByText('不止涨了多少，更要知道为什么。')).toBeVisible()
  await expect(page.getByRole('button', { name: '在 FundLive 搜索基金' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '两只基金，买重了吗？' })).toBeVisible()
  await expect(page.getByRole('link', { name: '登录', exact: true })).toBeVisible()
  expect(valuationRequests).toEqual([])
})

test('guest can use the existing fund search to open the unchanged fund workspace', async ({ page }) => {
  await mockAnonymous(page)
  await page.goto('/')
  await page.getByRole('button', { name: '在 FundLive 搜索基金' }).click()
  const dialog = page.getByRole('dialog', { name: '搜索基金' })
  const input = dialog.getByRole('textbox')
  await input.fill('029367')
  await expect(dialog.getByRole('button', { name: /测试精选基金/ })).toBeVisible()
  await dialog.getByRole('button', { name: /测试精选基金/ }).click()
  await expect(page).toHaveURL('/fund/029367')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('029367')
  await page.goBack()
  await expect(page.getByRole('link', { name: /测试精选基金029367/ })).toBeVisible()
})

test('brand homepage stays within the viewport on mobile', async ({ page }) => {
  await mockAnonymous(page)
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), `width ${width}`).toBe(false)
  }
})

test('returning users can resume their first watchlist fund without fetching transaction history', async ({ page }) => {
  await mockAnonymous(page)
  const requests: string[] = []
  page.on('request', request => { if (request.url().includes('/user/holdings/transactions')) requests.push(request.url()) })
  await page.route('**/auth/me', route => route.fulfill({ json: { success: true, data: { user: { id: 'u1', display_name: '测试用户' } } } }))
  await page.route('**/user/watchlist/groups', route => route.fulfill({ json: { success: true, data: [
    { funds: [{ fund_id: '019204', fund: { id: '019204', name: '自选样本' } }] },
  ] } }))
  await page.goto('/')
  await expect(page.getByRole('link', { name: /自选样本/ })).toHaveAttribute('href', '/fund/019204')
  expect(requests).toEqual([])
  await page.getByRole('link', { name: /自选样本/ }).click()
  await expect(page).toHaveURL('/fund/019204')
  await expect(page.getByRole('button', { name: '手动刷新' })).toBeVisible()
})

async function selectFund(page: Page, side: '第一' | '第二', id: string) {
  await page.getByRole('button', { name: `选择${side}只基金` }).click()
  const dialog = page.getByRole('dialog', { name: '搜索基金' })
  await dialog.getByRole('textbox').fill(id)
  await dialog.getByRole('button', { name: new RegExp(`测试精选基金${id}`) }).click()
  await expect(dialog).toHaveCount(0)
}

test('compares only matching directly disclosed stocks and never treats gaps as zero', async ({ page }) => {
  test.slow()
  await page.setViewportSize({ width: 390, height: 844 })
  await mockAnonymous(page)
  await page.route('**/fund/*/holdings', async route => {
    const id = route.request().url().split('/').at(-2)
    const item = { stock_code: id === '000007' ? '600002' : '600001', stock_name: '测试共同股', exchange: 'SH',
      holding_ratio: id === '000001' ? '5.2' : '8.56', reporting_period: id === '000003' ? '2026Q2' : '2026Q3' }
    const data = { fund: { id, name: `样本${id}` }, holdings: id === '000004' ? [] : [item] }
    const meta = { data_source: id === '000005' ? 'target_etf:510300' : '', cache_status: id === '000006' ? 'warming' : '' }
    await route.fulfill({ json: { success: true, data, meta } })
  })
  await page.goto('/')
  await selectFund(page, '第一', '000001')
  await selectFund(page, '第二', '000002')
  const result = page.getByRole('region', { name: '重仓对比结果' })
  await expect(result).toContainText('2026-09-30')
  await expect(result).toContainText('测试共同股')
  await expect(result).toContainText('5.20%')
  await expect(result).toContainText('8.56%')
  for (const [id, message] of [['000003', '报告期不同'], ['000004', '缺少'], ['000005', '目标 ETF'], ['000006', '正在补充'], ['000001', '请选择两只不同的基金'], ['000007', '未发现共同股票']]) {
    await selectFund(page, '第二', id)
    await expect(result).toContainText(message)
    await expect(result).not.toContainText('测试共同股')
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
  }
})

test('mobile comparison keeps the chosen funds and result below the sticky header when artwork collapses', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockAnonymous(page)
  await page.route('**/fund/*/holdings', route => {
    const id = route.request().url().split('/').at(-2)
    const row = { stock_code: '600001', stock_name: '测试共同股', exchange: 'SH', holding_ratio: '5', reporting_period: '2026Q3' }
    return route.fulfill({ json: { success: true, data: { fund: { id }, holdings: [row] } } })
  })
  await page.goto('/?view=compare#compare-title')
  await selectFund(page, '第一', '000001')
  const selector = page.getByRole('button', { name: /选择第二只基金/ })
  await selector.evaluate(node => window.scrollBy({ top: node.getBoundingClientRect().top - 150, behavior: 'instant' }))
  await selectFund(page, '第二', '000002')
  const result = page.getByRole('region', { name: '重仓对比结果' })
  await expect(result).toContainText('发现 1 只共同股票')
  const headerBottom = await page.locator('.app-topbar').evaluate(node => node.getBoundingClientRect().bottom)
  for (const element of [selector, result]) {
    await expect.poll(() => element.evaluate(node => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(headerBottom)
    await expect(element).toBeInViewport()
  }
})
