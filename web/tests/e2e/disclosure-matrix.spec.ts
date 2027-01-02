import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import example from '../../src/app/compare/example.json'

async function setup(page: Page, viewer = '') {
  const calls: string[] = []
  const state = { viewer, calls, fail: false }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (url.pathname.endsWith('/auth/me')) return state.viewer ? ok({ user: { id: state.viewer, display_name: '持有人' } }) : route.fulfill({ status: 401 })
    if (url.pathname.includes('/user/') || url.pathname.endsWith('/matrix')) calls.push(`${request.method()} ${url.pathname}${url.search}`)
    if (url.pathname.endsWith('/codes')) return ok(example.nodes.flatMap(row => row.shares))
    if (url.pathname.endsWith('/matrix')) {
      const { codes, period } = request.postDataJSON()
      expect(codes).toEqual(example.nodes.flatMap(row => row.shares))
      if (state.fail || period === '2026-06-30') return route.fulfill({ status: 503 })
      return ok({ ...example, periods: ['2026-09-30', '2026-06-30'] })
    }
    return ok([])
  })
  return state
}

for (const width of [390, 1440]) test(`matrix: opt-in replay, evidence, zero vs missing, ${width}`, async ({ page }, info) => {
  const state = await setup(page)
  await page.setViewportSize({ width, height: 920 })
  await page.goto('/compare')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: '查看季报示例' }).click()
  await expect(main).toContainText('36.56%')
  await expect(main).toContainText('+2.29 个百分点')
  await expect(main).toContainText('003095 / 003096')
  await expect(main.getByRole('link', { name: /005827.*原文/ })).toHaveAttribute('href', /^https:\/\/cdn\.efunds\.com\.cn/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const grid = main.getByRole('group', { name: '基金重合矩阵' })
  expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await page.screenshot({ path: path.join(process.env.LENS_SCREENSHOT_DIR || info.outputDir, `compare-${width}.png`), animations: 'disabled', fullPage: true })
  await main.getByRole('button', { name: '行业重合' }).press('Enter')
  await expect(main).toContainText('白酒')
  await expect(main).toContainText('16.63%')
  await main.getByRole('button', { name: '股票重合' }).click()
  await main.getByRole('button', { name: /005827 与 003095/ }).first().click()
  await expect(main).toContainText('样本中没有共同股票')
  await expect(main.getByRole('region', { name: '对比明细' })).toBeInViewport()
  await main.getByRole('button', { name: /005827 与 029367/ }).first().click()
  await expect(main).toContainText('本期无法比较')
  expect(state.calls).toEqual([])
})

test('matrix: account imports are explicit, ephemeral and never placed in URLs', async ({ page }) => {
  const state = await setup(page, 'first')
  await page.goto('/compare')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: '从持仓添加' }).click()
  await expect(main).toContainText('005827')
  expect(state.calls).toEqual(['GET /api/v1/user/holdings/codes'])
  await main.getByRole('button', { name: '开始对比' }).click()
  await expect(main).toContainText('36.56%')
  expect(state.calls.at(-1)).toBe('POST /api/v1/disclosures/matrix')
  expect(await page.evaluate(() => location.href + JSON.stringify(localStorage))).not.toContain('005827')
  await main.getByRole('combobox', { name: '报告期' }).selectOption('2026-06-30')
  await expect(main.getByRole('alert')).toBeVisible()
  await expect(main).not.toContainText('36.56%')
  state.viewer = ''
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(main).not.toContainText('005827')
  await expect(main.getByRole('button', { name: '从持仓添加' })).toHaveCount(0)
})
