import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'

const routePath = '/admin/data-quality'
const funds = [
  { fund_id: '005827', name: '蓝筹精选混合', latest_nav_date: '2026-12-11', status: 'current', suspect_count: 2, last_suspect_date: '2026-12-06' },
  { fund_id: '000002', name: '全球科技创新精选股票型发起式证券投资基金（QDII）人民币份额', latest_nav_date: '2026-12-09', status: 'late', suspect_count: 0, last_suspect_date: '' },
  { fund_id: '000003', name: '新发混合', latest_nav_date: '', status: 'unrecorded', suspect_count: 0, last_suspect_date: '' },
  { fund_id: '000004', name: '跨页指数', latest_nav_date: '2026-12-11', status: 'current', suspect_count: 0, last_suspect_date: '' },
]

function snapshot({ filter, q, page }: Record<string, string>) {
  const items = funds.filter(item => (filter === 'all' || item.status === filter || (filter === 'suspect' && item.suspect_count)) &&
    (item.name.includes(q) || item.fund_id.includes(q)))
  const paged = filter === 'all' && !q
  return {
    checked_at: '2026-12-14T00:30:00Z', expected_nav_date: '2026-12-11', history_from: '2026-06-18',
    catalog_synced_at: '2026-12-11T15:10:00Z' as string | null, catalog_status: 'late', catalog_count: 20345,
    active_count: 23456, current_count: 21000, late_count: 456, unrecorded_count: 2000, suspect_count: 1,
    activity: [{ since: '2026-12-14T00:15:00Z', searches: 20, empty: 3, failed: 2, watchlist: 4, holdings: 1 }],
    stale: false, items: paged ? (page === '1' ? funds.slice(0, 3) : funds.slice(3)) : items,
    page: Number(page), page_size: 20, total: paged ? 23456 : items.length,
  }
}

async function mockApi(page: Page) {
  const state = {
    user: 'admin', authStatus: 200, status: 200, requests: [] as Record<string, string>[],
    overrides: {} as Partial<ReturnType<typeof snapshot>>,
  }
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/api/v1/auth/me') {
      const user = { id: state.user, display_name: state.user, email: `${state.user}@example.test`, is_admin: state.user !== 'member' }
      return route.fulfill({ status: state.authStatus, json: { success: state.authStatus === 200, data: { user } } })
    }
    if (url.pathname === `/api/v1${routePath}`) {
      const query = Object.fromEntries(url.searchParams)
      state.requests.push({ method: route.request().method(), ...query })
      if (state.status !== 200) return route.fulfill({ status: state.status, json: { success: false } })
      return route.fulfill({ json: { success: true, data: { ...snapshot(query), ...state.overrides } } })
    }
    return route.fulfill({ json: { success: true, data: null } })
  })
  return state
}

test('private page waits for administrator confirmation and offers no member entry', async ({ page }) => {
  const state = await mockApi(page)
  state.authStatus = 401
  await page.goto(routePath)
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex.*nofollow/)
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('link', { name: /登录/ })).toHaveAttribute('href', '/auth/login?returnTo=%2Fadmin%2Fdata-quality')
  state.user = 'member'
  state.authStatus = 200
  await page.reload()
  await expect(page.getByText('仅管理员可查看数据质量')).toBeVisible()
  await page.getByRole('button', { name: /账户菜单/ }).click()
  await expect(page.getByRole('link', { name: /数据质量/ })).toHaveCount(0)
  expect(state.requests).toEqual([])
})

test('auth failure never loads a snapshot; logout removes all administrator data', async ({ page }) => {
  const state = await mockApi(page)
  state.authStatus = 503
  await page.goto(routePath)
  await expect(page.getByText(/无法确认账户权限/)).toBeVisible()
  expect(state.requests).toEqual([])
  state.authStatus = 200
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText(funds[0].name)).toBeVisible()
  await page.getByRole('button', { name: /账户菜单/ }).click()
  await expect(page.getByRole('link', { name: /数据质量/ })).toHaveAttribute('href', routePath)
  state.authStatus = 401
  await page.getByRole('button', { name: /退出登录/ }).click()
  await expect(page.getByRole('main').getByRole('link', { name: /登录/ })).toBeVisible()
  await expect(page.getByText(funds[0].name)).toHaveCount(0)
  await expect(page.getByText('23,456', { exact: true })).toHaveCount(0)
})

test('switching administrators discards the previous snapshot and search when the tab regains focus', async ({ page }) => {
  const state = await mockApi(page)
  await page.goto(routePath)
  await expect(page.getByText(funds[0].name)).toBeVisible()
  const search = page.getByRole('main').getByRole('searchbox')
  await search.fill('蓝筹')
  state.user = 'other-admin'
  state.overrides = { items: [funds[3]], active_count: 1, total: 1 }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.getByText(funds[3].name)).toBeVisible()
  await expect(search).toHaveValue('')
  await expect(page.getByText(funds[0].name)).toHaveCount(0)
  await expect(page.getByText('23,456', { exact: true })).toHaveCount(0)
})

test('server pagination, search and filters keep whole-catalog metrics and independent suspect flags', async ({ page }) => {
  const state = await mockApi(page)
  await page.goto(routePath)
  const main = page.getByRole('main')
  const list = main.getByRole('list', { name: '基金明细' })
  await expect(list.getByRole('link').first()).toHaveAttribute('href', '/fund/005827')
  await expect(list.getByRole('listitem').first()).toContainText('已达参考日')
  await expect(list.getByRole('listitem').first()).toContainText('2 条')
  await expect(list.getByText('2026-12-06')).toBeVisible()
  await expect(main.getByText('2026-12-14 08:30')).toBeVisible()
  await expect(main.getByText('2026-12-11 23:10')).toBeVisible()
  await expect(main.getByText(/20,345 条/)).toBeVisible()
  await expect(main.getByText('目录同步延迟')).toBeVisible()
  await main.getByText('巡检口径与数据范围').click()
  await expect(main.getByText(/2026-06-18.*非 A 股交易日、未来日期或无效净值/)).toBeVisible()
  await expect(main.getByText(/早于参考日.*QDII.*不代表上游失败/)).toBeVisible()
  await expect(main.getByText(/至少 2 万条.*36 小时/)).toBeVisible()
  await expect(main.getByRole('button', { name: '上一页' })).toBeDisabled()
  await main.getByRole('button', { name: '下一页' }).click()
  await expect(list.getByText('跨页指数')).toBeVisible()
  expect(state.requests.at(-1)).toEqual({ method: 'GET', page: '2', filter: 'all', q: '' })
  const search = main.getByRole('searchbox', { name: '基金名称或代码' })
  await search.fill(' 蓝筹 ')
  await search.press('Enter')
  await expect(list.getByText(funds[0].name)).toBeVisible()
  expect(state.requests.at(-1)).toEqual({ method: 'GET', page: '1', filter: 'all', q: '蓝筹' })
  await expect(main.getByRole('button', { name: '下一页' })).toBeDisabled()
  await main.getByRole('button', { name: /净值延迟/ }).click()
  await expect(main.getByText('没有匹配的基金')).toBeVisible()
  expect(state.requests.at(-1)).toMatchObject({ page: '1', filter: 'late', q: '蓝筹' })
  await expect(main.getByText('23,456', { exact: true })).toBeVisible()
  await main.getByRole('button', { name: '清除筛选' }).click()
  await expect(list.getByText(funds[1].name)).toBeVisible()
  for (const [label, filter, first] of [['未收录', 'unrecorded', 2], ['已达参考日', 'current', 0], ['疑点', 'suspect', 0]] as const) {
    await main.getByRole('button', { name: new RegExp(label) }).click()
    await expect.poll(() => state.requests.at(-1)).toMatchObject({ filter, page: '1', q: '' })
    await expect(list.getByText(funds[first].name)).toBeVisible()
  }
  await search.fill('005827')
  await main.getByRole('button', { name: '搜索', exact: true }).click()
  await expect.poll(() => state.requests.at(-1)).toMatchObject({ filter: 'suspect', q: '005827' })
})

test('retry failed reads, distinguish stale data and unknown catalog from a successful sync', async ({ page }) => {
  const state = await mockApi(page)
  state.status = 503
  await page.goto(routePath)
  await expect(page.getByText(/巡检快照暂不可用/)).toBeVisible()
  state.status = 200
  state.overrides = { stale: true, catalog_synced_at: null, catalog_status: 'unknown', catalog_count: 0 }
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText(/旧快照/)).toBeVisible()
  await expect(page.getByText('目录同步未知')).toBeVisible()
  await expect(page.getByText(/目录同步正常|0 条记录/)).toHaveCount(0)
  await expect(page.getByText(funds[0].name)).toBeVisible()
  state.status = 403
  await page.getByRole('button', { name: '重新读取快照' }).click()
  await expect(page.getByText(/无权读取巡检快照/)).toBeVisible()
  await expect(page.getByText(funds[0].name)).toHaveCount(0)
  state.status = 200
  state.overrides = { catalog_status: 'ok', catalog_synced_at: '2026-12-13T20:30:00Z' }
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByText('目录同步正常')).toBeVisible()
  await expect(page.getByText(/旧快照/)).toHaveCount(0)
  expect(state.requests.every(request => request.method === 'GET')).toBe(true)
})

for (const theme of ['dark', 'classic', 'cyber']) {
  test(`data quality fits phone and desktop in ${theme}`, async ({ page }, testInfo) => {
    await mockApi(page)
    await page.addInitScript(themeType => localStorage.setItem('fund-ui-preferences-v1', JSON.stringify({ themeType, viewMode: 'professional' })), theme)
    await page.goto(routePath)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expect(page.getByText(funds[1].name)).toBeVisible()
    await page.getByText('接口使用统计', { exact: false }).first().click()
    await expect(page.getByText('3 / 20 · 15.0%')).toBeVisible()
    for (const width of [1440, 360]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.getByRole('button', { name: '重新读取快照' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      const directory = process.env.DATA_QUALITY_SCREENSHOT_DIR || testInfo.outputDir
      await page.screenshot({ path: path.join(directory, `data-quality-${theme}-${width}.png`), fullPage: width >= 768, animations: 'disabled' })
    }
  })
}

test('request statistics distinguish missing samples and old API responses', async ({ page }) => {
  const state = await mockApi(page)
  state.overrides.activity = [{ ...snapshot({}).activity[0], searches: 0, empty: 0 }]
  await page.goto(routePath)
  await page.getByText(/接口使用统计/).first().click()
  await expect(page.getByText('暂无成功搜索')).toBeVisible()
  state.overrides.activity = undefined
  await page.getByRole('button', { name: '重新读取快照' }).click()
  await expect(page.getByText(/接口使用统计/)).toHaveCount(0)
})
