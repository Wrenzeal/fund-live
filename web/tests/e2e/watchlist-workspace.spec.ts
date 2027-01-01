import { expect, test, type Page } from '@playwright/test'
import { readabilityIssues } from '../helpers/readability'

async function mockWatchlist(page: Page, auction = false) {
  const fund = (id: string) => ({ id, name: id === '005827' ? '蓝筹精选混合' : '医疗健康混合' })
  const entry = (id: string) => ({ fund_id: id, fund: fund(id) })
  let groups = [
    { id: 'core', name: '核心观察', description: '长期跟踪', accent: 'cyan', funds: [entry('005827')] },
    { id: 'theme', name: '主题轮动', description: '行业机会', accent: 'amber', funds: [] },
    { id: 'other', name: '其他', description: '', accent: 'emerald', funds: [] },
  ]
  const writes: string[] = []
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (request.method() !== 'GET') writes.push(`${request.method()} ${path}`)
    if (path.endsWith('/auth/me')) return ok({ user: { id: 'user', email: 'user@example.com', display_name: '测试用户' }, expires_at: '2099-01-01T00:00:00Z' })
    if (path.endsWith('/market/status')) return ok({ session: auction ? 'call_auction' : 'morning', is_trading: !auction, current_date: '2026-11-03' })
    if (path.includes('/announcements') || path.includes('/holdings/transactions')) return ok([])
    if (path.endsWith('/user/holdings')) return ok({ items: [] })
    if (path.endsWith('/user/watchlist/groups/reorder')) {
      const ids: string[] = request.postDataJSON().group_ids
      groups = ids.map(id => groups.find(group => group.id === id)!)
      return ok({ group_ids: ids })
    }
    if (path.endsWith('/user/watchlist/groups/theme/funds')) {
      const item = entry(request.postDataJSON().fund_id)
      groups.find(group => group.id === 'theme')!.funds.push(item)
      return ok(item)
    }
    if (path.endsWith('/user/watchlist/groups')) return ok(groups)
    if (path.endsWith('/fund/search')) return ok([fund('003095')])
    const match = path.match(/\/fund\/(\d{6})(\/dashboard)?$/)
    if (match) {
      const id = match[1]
      if (!match[2]) return ok(fund(id))
      return ok({
        fund: fund(id), display_date: '2026-11-03', time_series: [],
        estimate: { fund_id: id, change_percent: id === '005827' ? '0' : '', data_source: '测试行情', calculated_at: '2026-11-03T02:30:00Z' },
      })
    }
    return ok({})
  })
  return writes
}

for (const [theme, width, height] of [['dark', 360, 800], ['classic', 1440, 900], ['cyber', 768, 1024]] as const) {
  test(`自选首屏显示已选基金、估算和来源 · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.addInitScript(value => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType: value, viewMode: 'professional' })), theme)
    const writes = await mockWatchlist(page)
    await page.goto('/watchlist')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const group = page.locator('#watchlist-group-core')
    await expect(group.getByText('+0.00%')).toBeInViewport()
    await expect(group.getByText('蓝筹精选混合')).toBeInViewport()
    await expect(group.getByText(/来源：测试行情/)).toBeVisible()
    await expect(group.getByText(/2026-11-03 10:30/)).toBeVisible()
    await expect(group.getByRole('link', { name: '公告与资料' })).toHaveAttribute('href', '/observations/005827')
    await expect(group.getByRole('link', { name: '查看详情' })).toHaveAttribute('href', '/?fund=005827')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect.poll(() => readabilityIssues(page, 'main aside button, main article h3, main article p, main article time, main article a')).toEqual([])
    const targets = page.locator('main aside button, main section button, main article a')
    expect(await targets.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44))).toBe(true)
    expect(writes).toEqual([])
  })
}

test('定位会展开分组；筛选和单组浏览不提供拖动', async ({ page }) => {
  await mockWatchlist(page)
  await page.goto('/watchlist')
  const nav = page.getByRole('navigation', { name: '分组导航' })
  const core = page.locator('#watchlist-group-core')
  await core.getByRole('button', { name: /收起分组/ }).click()
  await expect(core.getByText('蓝筹精选混合')).toBeHidden()
  await nav.getByRole('button', { name: /核心观察/ }).click()
  await expect(core.getByText('蓝筹精选混合')).toBeVisible()
  await page.getByRole('button', { name: '当前分组' }).click()
  await expect(page.locator('#watchlist-group-theme')).toHaveCount(0)
  await expect(page.locator('main [draggable=true]')).toHaveCount(0)
  await page.getByRole('searchbox', { name: '筛选分组' }).fill('行业')
  await expect(page.locator('#watchlist-group-theme')).toBeVisible()
  await page.getByRole('button', { name: '全部分组' }).click()
  await expect(page.locator('main [draggable=true]')).toHaveCount(0)
  await page.getByRole('searchbox', { name: '筛选分组' }).clear()
  await expect(page.locator('main [draggable=true]')).toHaveCount(3)
})

test('手机从空分组添加基金，缺失估算不显示为零', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const writes = await mockWatchlist(page)
  await page.goto('/watchlist')
  const theme = page.locator('#watchlist-group-theme')
  await theme.getByRole('button', { name: /添加基金/ }).click()
  const dialog = page.getByRole('dialog', { name: '添加基金' })
  await expect(dialog.getByLabel('目标分组')).toHaveValue('theme')
  await dialog.getByRole('searchbox').fill('003095')
  await dialog.getByRole('button', { name: /医疗健康混合/ }).click()
  await expect(theme.getByText('医疗健康混合')).toBeVisible()
  await expect(theme.getByText(/来源：测试行情/)).toBeVisible()
  await expect(theme.getByText('+0.00%')).toHaveCount(0)
  expect(writes).toEqual(['POST /api/v1/user/watchlist/groups/theme/funds'])
})

test('集合竞价保留基金身份但不展示估算数值', async ({ page }) => {
  await mockWatchlist(page, true)
  await page.goto('/watchlist')
  const core = page.locator('#watchlist-group-core')
  await expect(core.getByText('集合竞价中')).toBeVisible()
  await expect(core.getByText('蓝筹精选混合')).toBeVisible()
  await expect(core.getByText('+0.00%')).toHaveCount(0)
})

test('排序仅由手柄触发，点击与拖动都保存完整顺序', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const writes = await mockWatchlist(page)
  await page.goto('/watchlist')
  const nav = page.getByRole('navigation', { name: '分组导航' })
  const grip = page.getByRole('button', { name: '拖拽调整 核心观察 的排序' })
  await grip.click()
  const dialog = page.getByRole('dialog', { name: '调整分组顺序' })
  await dialog.getByRole('combobox').selectOption('theme')
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toBeHidden()
  await expect(nav.getByRole('button').first()).toContainText('主题轮动')
  await grip.dragTo(page.locator('#watchlist-group-theme h2'))
  await expect(nav.getByRole('button').first()).toContainText('核心观察')
  await expect.poll(() => writes).toEqual(Array(2).fill('PUT /api/v1/user/watchlist/groups/reorder'))
})

test('取消删除保留编辑草稿，不写入账户', async ({ page }) => {
  const writes = await mockWatchlist(page)
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '编辑分组 核心观察' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('分组名称').fill('新组名')
  await dialog.getByRole('button', { name: '暖金橙' }).click()
  await dialog.getByRole('button', { name: '删除分组' }).click()
  await expect(dialog.getByText(/确认删除「核心观察」/)).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog.getByLabel('分组名称')).toHaveValue('新组名')
  await expect(dialog.getByRole('button', { name: '暖金橙' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(writes).toEqual([])
})

test('示例只创建自选分组，不读取或写入个人持仓与交易流水', async ({ page }) => {
  const writes = await mockWatchlist(page)
  const holdings: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/user/holdings')) holdings.push(request.method())
  })
  const created: string[] = []
  await page.route('**/user/watchlist/groups**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() === 'GET') return route.fulfill({ json: { success: true, data: [] } })
    created.push(url.pathname)
    return route.fulfill({ json: { success: true, data: { id: String(created.length) } } })
  })
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '快速开始（示例）' }).click()
  await expect(page.getByRole('dialog')).toContainText('不会写入持仓')
  expect(created).toEqual([])
  await page.getByRole('button', { name: '写入示例数据' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(created.filter(path => path.endsWith('/groups'))).toHaveLength(2)
  expect(created.filter(path => path.endsWith('/funds'))).toHaveLength(3)
  expect(holdings).toEqual([])
  expect(writes).toEqual([])
})

test('自选按名称和代码跨组查找，清空后恢复原列表且不会写入账户', async ({ page }) => {
  const writes = await mockWatchlist(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/watchlist')
  const search = page.getByRole('searchbox', { name: /筛选分组/ })
  await search.fill('蓝筹')
  await expect(page.getByRole('heading', { name: '蓝筹精选混合' })).toBeVisible()
  await expect(page.locator('#watchlist-group-theme')).toHaveCount(0)
  await search.fill('005827')
  await expect(page.getByRole('heading', { name: '蓝筹精选混合' })).toBeVisible()
  await search.fill('777777')
  await expect(page.getByText('没有匹配的分组或基金')).toBeVisible()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(page.locator('#watchlist-group-theme')).toBeVisible()
  expect(writes).toEqual([])
})
