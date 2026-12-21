import { expect, test, type Page } from '@playwright/test'
import { readabilityIssues } from '../helpers/readability'

async function mockDates(page: Page) {
  const writes: Record<string, unknown>[] = []
  const fund = { id: '014662', name: '测试黄金ETF联接C' }
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (route.request().method() === 'POST') { writes.push(route.request().postDataJSON()); return ok({ id: 'new', entry_type: 'opening' }) }
    if (path.endsWith('/auth/me')) return ok({ user: { id: 'date-user', display_name: '测试用户', email: 'test@example.com' }, expires_at: '2099-01-01T00:00:00Z' })
    if (path.endsWith('/auth/config')) return ok({ email_code_login_enabled: true })
    if (path.includes('/announcements') || path.endsWith('/user/watchlist/groups') || path.includes('/holdings/transactions')) return ok([])
    if (path.endsWith('/market/status')) return ok({ is_trading: false, is_trading_day: true, session: 'after_hours', current_date: '2026-11-04', current_time: '2026-11-04T16:00:00+08:00', previous_trading_day: '2026-11-03', next_trading_day: '2026-11-05', timezone: 'Asia/Shanghai' })
    if (path.endsWith('/user/holdings')) return ok({ items: [], aggregates: [], summary: { total_principal: '0', total_holdings: 0 } })
    if (path.endsWith('/fund/search')) return ok([fund])
    if (path.endsWith('/history')) return ok({ fund_id: fund.id, days: 1, points: [{ date: '2026-11-03', net_asset_val: '2' }] })
    if (path.endsWith('/market/pricing-date')) return ok({ pricing_date: '2026-11-04', timezone: 'Asia/Shanghai' })
    return ok({})
  })
  return writes
}

async function opening(page: Page) {
  const writes = await mockDates(page)
  await page.goto('/holdings')
  await page.getByRole('button', { name: '录入已有持仓', exact: true }).click()
  return writes
}
const calendar = (page: Page) => page.getByRole('dialog', { name: '持仓登记日期日历', exact: true })

test('one themed calendar preserves ISO date and rejects future days', async ({ page }) => {
  await opening(page)
  await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
  const popup = calendar(page)
  await expect(popup).toBeVisible()
  await expect(popup.getByRole('button', { name: '2026年11月5日', exact: true })).toBeDisabled()
  await popup.getByRole('button', { name: '2026年11月2日', exact: true }).click()
  await expect(page.getByLabel('持仓登记日期', { exact: true })).toHaveValue('2026-11-02')
  await expect(popup).not.toBeVisible()
})

test('month and year selection supports leap-day historical entry', async ({ page }) => {
  await opening(page)
  await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
  const popup = calendar(page)
  await popup.getByLabel('年份', { exact: true }).selectOption('2024')
  await popup.getByLabel('月份', { exact: true }).selectOption('2')
  await popup.getByRole('button', { name: '2024年2月29日', exact: true }).click()
  await expect(page.getByLabel('持仓登记日期', { exact: true })).toHaveValue('2024-02-29')
})

test('calendar keyboard arrows and Escape restore field focus without submitting', async ({ page }) => {
  const writes = await opening(page)
  await page.getByLabel('持仓登记日期', { exact: true }).fill('2026-11-03')
  await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
  await expect(calendar(page).getByRole('button', { name: '2026年11月3日', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('持仓登记日期', { exact: true })).toHaveValue('2026-11-02')
  await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
  await page.keyboard.press('PageUp')
  await expect(calendar(page).getByLabel('月份', { exact: true })).toHaveValue('10')
  await page.keyboard.press('Escape')
  await expect(calendar(page)).not.toBeVisible()
  await expect(page.getByLabel('持仓登记日期', { exact: true })).toBeFocused()
  expect(writes).toEqual([])
})

test('invalid manual input is visible and cannot mutate the saved date', async ({ page }) => {
  await opening(page)
  const input = page.getByLabel('持仓登记日期', { exact: true })
  await input.fill('2026-02-30')
  await input.blur()
  await expect(page.getByText('请输入有效日期，例如 2026-11-04。', { exact: true })).toBeVisible()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await input.fill('2026-02-28')
  await input.blur()
  await expect(input).not.toHaveAttribute('aria-invalid', 'true')
})

test('selected date is sent once in the opening contract', async ({ page }) => {
  const writes = await opening(page)
  await page.getByPlaceholder('输入基金代码或名称', { exact: true }).fill('014662')
  await page.getByRole('list', { name: '已有持仓基金搜索结果' }).getByRole('button').click()
  await page.getByLabel('持有份额', { exact: true }).fill('500')
  await page.getByLabel('剩余成本（元）', { exact: true }).fill('900')
  await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
  await calendar(page).getByRole('button', { name: '2026年11月2日', exact: true }).click()
  await page.getByRole('button', { name: '保存已有持仓', exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ entry_type: 'opening', snapshot_date: '2026-11-02', amount: '900', shares: '500' })
})

test('ledger date filters can be cleared and dismiss outside without stealing focus', async ({ page }) => {
  await mockDates(page)
  await page.goto('/holdings?tab=ledger')
  const from = page.getByLabel('开始日期', { exact: true })
  await from.fill('2026-11-02')
  await page.getByRole('button', { name: '打开开始日期日历' }).click()
  const popup = page.getByRole('dialog', { name: '开始日期日历', exact: true })
  await popup.getByRole('button', { name: '清空日期', exact: true }).click()
  await expect(from).toHaveValue('')
  await page.getByRole('button', { name: '打开开始日期日历' }).click()
  await page.getByLabel('结束日期', { exact: true }).click()
  await expect(popup).not.toBeVisible()
  await expect(page.getByLabel('结束日期', { exact: true })).toBeFocused()
})

test('date popup fits desktop and narrow phone in every theme', async ({ page }, testInfo) => {
  await mockDates(page)
  for (const theme of ['classic', 'dark', 'cyber']) {
    for (const width of [1440, 360]) {
      await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/holdings')
      await page.getByRole('button', { name: '录入已有持仓', exact: true }).click()
      await page.getByRole('button', { name: '打开持仓登记日期日历' }).click()
      const popup = calendar(page)
      await expect(popup).toBeVisible()
      const box = (await popup.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(7)
      expect(box.x + box.width).toBeLessThanOrEqual(width - 7)
      expect(box.y).toBeGreaterThanOrEqual(7)
      expect(box.y + box.height).toBeLessThanOrEqual(893)
      await expect.poll(() => readabilityIssues(page, '[data-date-popup] button:not(:disabled), [data-date-popup] label, [data-date-popup] p')).toEqual([])
      await page.screenshot({ path: testInfo.outputPath(`calendar-${theme}-${width}.png`) })
    }
  }
})
