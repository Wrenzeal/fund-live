import { expect, test, type Page } from '@playwright/test'

const path = '/holdings/calendar'
function fixture(month: string, empty: boolean) {
  const date = (day: number) => `${month}-${String(day).padStart(2, '0')}`
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = index + 1
    if (!empty && day === 3) return {
      date: date(day), status: 'ready', previous: date(2), opening: '100.00', closing: '210.00',
      purchases: '100.00', dividends: '0.00', profit: '10.00',
      events: [{ id: 'activity', type: 'buy', fund_id: '014662' }],
      positions: [
        { basis_id: 'origin', fund_id: '014662', before: '50', after: '50', previous_nav: '2', nav: '2.2' },
        { basis_id: 'activity', fund_id: '014662', before: '0', after: '45.454545', nav: '2.2' },
      ],
    }
    if (!empty && day === 4) return { date: date(day), status: 'unavailable', reason: 'redemption' }
    return { date: date(day), status: 'empty' }
  })
  const summary = { from: date(1), to: date(30), status: empty ? 'empty' : 'unavailable', count: empty ? 0 : 1, missing: empty ? 0 : 1 }
  return { month, today: date(30), days, weeks: [{ ...summary, from: date(2), to: date(8) }], summary }
}

function saleFixture(month: string) {
  const saleDay = (day: string, before: string, after: string, previousNav: string, nav: string, shares: string,
    opening: string, closing: string, redemption_net: string, redemption_fee: string, profit: string) => ({
    date: `${month}-${day}`, previous: `${month}-${day === '03' ? '02' : '03'}`, status: 'ready',
    opening, closing, purchases: '0.00', dividends: '0.00', redemption_net, redemption_fee, profit,
    events: [{ id: `sale-${day}`, type: 'sell', fund_id: '014662', nav, shares, redemption_net, redemption_fee }],
    positions: [{ basis_id: 'holding', fund_id: '014662', before, after, previous_nav: previousNav, nav }],
  })
  const days = fixture(month, true).days.map(day => {
    if (day.date.endsWith('-03')) return saleDay('03', '50', '40', '2', '3.0006', '10', '100.00', '120.02', '29.64', '0.37', '49.66')
    if (day.date.endsWith('-04')) return saleDay('04', '40', '0', '3.0006', '3.1', '40', '120.02', '0.00', '123.40', '0.60', '3.38')
    return day
  })
  const summary = { from: `${month}-01`, to: `${month}-30`, status: 'ready', profit: '53.04', count: 2, missing: 0 }
  return { month, today: `${month}-30`, days, weeks: [{ ...summary, from: `${month}-02`, to: `${month}-08` }], summary }
}

async function setup(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-30T16:00:00+08:00'))
  const state = { viewer: 'one', fail: false, sales: false, requests: [] as string[] }
  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const u = new URL(req.url())
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (u.pathname.endsWith('/auth/me')) return state.viewer ? ok({ user: { id: state.viewer, display_name: '测试', email: 'cal@example.test' } }) : route.fulfill({ status: 401 })
    if (u.pathname.includes('/user/')) state.requests.push(`${req.method()} ${u.pathname}${u.search}`)
    if (u.pathname.endsWith('/holdings/calendar')) {
      if (state.fail) return route.fulfill({ status: 503 })
      const month = u.searchParams.get('month')!
      return ok(state.sales ? saleFixture(month) : fixture(month, state.viewer !== 'one'))
    }
    return ok([])
  })
  return state
}

test('calendar is private and clears the first account on focus', async ({ page }) => {
  const state = await setup(page)
  state.viewer = ''
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: '去登录' })).toHaveAttribute('href', '/auth/login?returnTo=%2Fholdings%2Fcalendar')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex.*nofollow/)
  expect(state.requests).toEqual([])
  state.viewer = 'one'
  await page.reload()
  await expect(main).toContainText('014662')
  await main.getByRole('button', { name: '隐藏金额' }).click()
  await expect(main).not.toContainText('014662')
  await expect(main).not.toContainText('210.00')
  await main.getByRole('button', { name: '显示金额' }).click()
  state.viewer = 'two'
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(main).toContainText('本月暂无数据')
  await expect(main).not.toContainText('014662')
  expect(state.requests.every(r => /^GET \/api\/v1\/user\/holdings\/calendar\?month=\d{4}-\d{2}$/.test(r))).toBeTruthy()
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('014662')
})

for (const width of [360, 1280]) test(`daily proof, weekly gaps and month navigation at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 840 })
  const state = await setup(page)
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main).toContainText('210.00')
  await expect(main).toContainText('+10.00')
  await expect(main.getByRole('link', { name: /014662.*买入/ })).toHaveAttribute('href', '/holdings/transactions/activity')
  await main.getByRole('button', { name: /-04 尚不可计算/ }).press('Enter')
  await expect(main).toContainText('赎回到账')
  await main.getByRole('button', { name: '周收益' }).click()
  await expect(main).toContainText('周一至周日')
  await expect(main).not.toContainText('+10.00')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  state.fail = true
  await main.getByRole('button', { name: '上个月' }).click()
  await expect(main.getByRole('alert')).toBeVisible()
  await expect(main).not.toContainText('014662')
  state.fail = false
  await main.getByRole('button', { name: '重试' }).click()
  await expect(main).toContainText('210.00')
  expect(state.requests.at(-1)).not.toBe(state.requests[0])
})

for (const width of [360, 1280]) test(`redemptions show net once and mask all proof at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 840 })
  const state = await setup(page)
  state.sales = true
  await page.goto(path)
  const main = page.getByRole('main')
  const proof = main.getByRole('region', { name: '当日核对依据' })
  await expect(main).toContainText('+53.04')
  for (const text of ['+3.38', '赎回净额', '123.40', '0.60', '40 × 3.1', '期末　无持仓']) await expect(proof).toContainText(text)
  if (process.env.LENS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.LENS_SCREENSHOT_DIR}/calendar-${width}.png`, fullPage: true, animations: 'disabled' })
  await main.getByRole('button', { name: /-03 \+49\.66/ }).click()
  for (const text of ['+49.66', '29.64', '0.37', '10 × 3.0006', '已扣']) await expect(proof).toContainText(text)
  await expect(proof.getByRole('link', { name: /014662.*卖出/ })).toHaveAttribute('href', '/holdings/transactions/sale-03')
  await main.getByRole('button', { name: '隐藏金额' }).click()
  const privateValues = /014662|123\.40|0\.60|29\.64|0\.37|3\.0006|49\.66|53\.04|3\.38/
  await expect(main).not.toContainText(privateValues)
  await expect(main.getByRole('button', { name: privateValues })).toHaveCount(0)
  await main.getByRole('button', { name: '周收益' }).click()
  await expect(main).not.toContainText(privateValues)
  await main.getByRole('button', { name: '显示金额' }).click()
  await expect(main.getByText('+53.04', { exact: true })).toHaveCount(2)
})
