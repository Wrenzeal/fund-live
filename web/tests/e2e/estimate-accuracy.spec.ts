import { expect, test, type Page } from '@playwright/test'

const path = '/fund/000001/accuracy'
const base = {
  fund_id: '000001', fund_name: '示例混合 A', method: 'cn-direct-weighted-v1',
  as_of: '2026-12-15T20:30:00+08:00', estimate_source: '腾讯行情 · 直接披露持仓归一化',
  official_source: '天天基金 · 单位净值日涨跌幅（equityReturn）',
  status: 'disabled', sample_count: 0, target: 30, insufficient: true,
  mean_absolute_error_pp: null, max_absolute_error_pp: null, direction_match_percent: null,
  missing: {}, rows: [],
}
const report = {
  ...base, status: 'active', sample_count: 1, mean_absolute_error_pp: '1.125', max_absolute_error_pp: '1.125',
  direction_match_percent: '0', missing: { no_sample: 1 },
  rows: [
    { date: '2026-12-15', reason: 'no_sample' },
    { date: '2026-12-14', sample: { estimate_percent: '-1.125', captured_at: '2026-12-14T06:56:08Z', reporting_period: '2026-09-30', coverage_percent: '39.12', stock_count: 10 }, official_percent: '0', error_pp: '-1.125', direction_match: false },
  ],
}

async function mock(page: Page, get: () => unknown) {
  await page.route('**/api/v1/**', async route => {
    if (new URL(route.request().url()).pathname === `/api/v1${path}`) {
      await route.fulfill({ json: { success: true, data: get() } })
    } else {
      await route.fulfill({ json: { success: true, data: null } })
    }
  })
}

test('不足 30 对仍展示实测结果，区别零、负值和缺配，窄屏不溢出', async ({ page }) => {
  await mock(page, () => report)
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: '估值误差报告' })).toBeVisible()
  await expect(main.getByRole('link', { name: '返回基金详情' })).toHaveAttribute('href', '/fund/000001')
  await expect(main.getByText(/样本不足/)).toBeVisible()
  await expect(main.getByText('0.00%', { exact: true })).toBeVisible()
  await expect(main.getByText('不同向', { exact: true })).toBeVisible()
  await expect(main.getByText('-1.1250', { exact: true })).toBeVisible()
  await expect(main.getByText(/14:56:08.*2026-09-30.*39.12%/)).toBeVisible()
  await expect(main.getByText(/腾讯行情/)).toBeVisible()
  await main.getByText(/查看缺配日期/).click()
  await expect(main.getByText(/2026-12-15 · 未取得事前留样/)).toBeVisible()
  if (process.env.LENS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.LENS_SCREENSHOT_DIR}/accuracy-1280.png`, fullPage: true, animations: 'disabled' })
  await page.setViewportSize({ width: 360, height: 780 })
  await expect(main.getByText('不同向', { exact: true })).toBeVisible()
  if (process.env.LENS_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.LENS_SCREENSHOT_DIR}/accuracy-360.png`, fullPage: true, animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('不开启时不展示虚假零误差，错误份额可重试', async ({ page }) => {
  let wrong = true
  await mock(page, () => wrong ? { ...report, fund_id: '000002' } : base)
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main.getByRole('alert')).toBeVisible()
  await expect(main.getByText('不同向')).toHaveCount(0)
  wrong = false
  await main.getByRole('button', { name: '重试' }).click()
  await expect(main.getByText(/未开启事前留样/)).toBeVisible()
  await expect(main.getByText(/0\.00%|平均绝对误差|最大绝对误差/)).toHaveCount(0)
})
