import { expect, test } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`footer opens the 3.1 guide and preserves keyboard navigation at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/methodology')
    const footer = page.getByRole('navigation', { name: '页脚导航' })
    await expect(footer.getByRole('link', { name: '关于与更正', exact: true })).toHaveAttribute('href', '/about')
    await footer.getByRole('link', { name: '3.1 上手指南' }).press('Enter')
    await expect(page).toHaveURL('/about#quick-start')
    await expect(page.getByRole('heading', { name: '涨了多少 · FundLive', exact: true })).toBeVisible()
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://fund.wrenzeal.top/about')

    const guide = page.getByRole('navigation', { name: 'FundLive 3.1 上手指南' })
    await expect(guide.getByRole('heading')).toBeFocused()
    for (const name of ['查基金', '对比重仓', '多基金撞衫图', '游客自选', '收益日历', '核对口径', '资料更正']) {
      await page.keyboard.press('Tab')
      const link = guide.getByRole('link', { name, exact: true })
      await expect(link).toBeFocused()
      await expect(link).toHaveCSS('outline-style', 'solid')
    }
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '资料如何追溯与更正？' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('link', { name: '站内反馈' })).toBeFocused()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('anonymous guide links reach search, comparison and local watchlist without opening dialogs', async ({ page }) => {
  await page.route('**/api/v1/**', route => route.fulfill(
    route.request().url().endsWith('/auth/me') ? { status: 401 } : { json: { success: true, data: null } },
  ))
  const guide = page.getByRole('navigation', { name: 'FundLive 3.1 上手指南' })
  for (const [name, url, target] of [
    ['查基金', '/', page.getByRole('button', { name: '在 FundLive 搜索基金' })],
    ['对比重仓', '/?view=compare#compare-title', page.locator('h2#compare-title')],
    ['多基金撞衫图', '/compare', page.getByRole('heading', { name: '多基金撞衫图' })],
    ['游客自选', '/watchlist', page.getByRole('searchbox', { name: '搜索基金加入本机自选' })],
  ] as const) {
    await page.goto('/about')
    await guide.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(url)
    await expect(target).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})

test('comparison shortcut respects an explicit fund and never changes a saved minimal home', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('fund-ui-preferences-v1')) {
      localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: 'dark', viewMode: 'minimal' }))
    }
  })
  const requested: string[] = []
  await page.route('**/api/v1/**', route => {
    requested.push(new URL(route.request().url()).pathname)
    const user = { id: 'minimal', email: 'sample@example.test', display_name: '简洁用户' }
    return route.fulfill({ json: { success: true, data: route.request().url().endsWith('/auth/me') ? { user } : [] } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/about')
  await page.getByRole('link', { name: '对比重仓', exact: true }).click()
  await expect(page.getByRole('button', { name: /账户菜单/ })).toBeVisible()
  await expect(page.locator('#compare-title')).toBeInViewport()
  await expect(page.getByRole('button', { name: '选择第一只基金' })).toBeVisible()
  expect(requested).not.toContain('/api/v1/user/holdings')
  await page.goto('/?view=compare&fund=005827')
  await expect(page.getByRole('heading', { name: '基金估值', exact: true })).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '自选概览' })).toBeVisible()
})
