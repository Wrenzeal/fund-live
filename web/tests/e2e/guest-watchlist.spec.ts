import { expect, test, type Page } from '@playwright/test'

const key = 'fund-guest-watchlist-v1'
const blue = { id: '005827', name: '蓝筹精选混合' }
const health = { id: '003095', name: '医疗健康混合' }
const growth = { id: '320007', name: '成长混合' }
const catalog = [blue, health, growth]
const groupsPath = '/api/v1/user/watchlist/groups'

async function setup(page: Page, signedIn = false, empty = false) {
  const groups = empty ? [] : [
    { id: 'core', name: '核心观察', funds: [{ fund_id: blue.id, fund: blue }] },
    { id: 'theme', name: '行业', funds: [] },
  ]
  const state = { signedIn, groups, failOnce: '', writes: [] as string[], ledger: [] as string[] }
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (path.includes('/user/holdings')) state.ledger.push(path)
    if (request.method() !== 'GET') {
      const body = request.postDataJSON()
      state.writes.push(`${request.method()} ${path} ${body?.fund_id ?? body?.name}`)
      if (path === groupsPath) {
        const group = { id: 'new', name: body.name, funds: [] }
        groups.push(group)
        return ok(group)
      }
      const target = groups.find(group => path === `${groupsPath}/${group.id}/funds`)
      if (target) {
        if (body.fund_id === state.failOnce) {
          state.failOnce = ''
          return route.fulfill({ status: 503, json: { success: false, error: { message: '写入失败' } } })
        }
        const fund = catalog.find(item => item.id === body.fund_id)!
        target.funds.push({ fund_id: fund.id, fund })
        return ok({ group_id: target.id, fund_id: fund.id })
      }
    }
    if (path.endsWith('/auth/me')) return state.signedIn ? ok({ user: { id: 'u', email: 'u@example.com', display_name: '测试' } }) : route.fulfill({ status: 401 })
    if (path === groupsPath) return ok(groups)
    if (path.endsWith('/market/status')) return ok({ session: 'morning', is_trading: true, current_date: '2026-11-03' })
    if (path.includes('/announcements')) return ok([])
    if (path.endsWith('/fund/search')) {
      const query = url.searchParams.get('q')!
      return ok(catalog.filter(fund => fund.id.includes(query) || fund.name.includes(query)))
    }
    const fund = catalog.find(item => path.endsWith(`/fund/${item.id}/dashboard`))
    if (fund) return ok({ fund, display_date: '2026-11-03', time_series: [], estimate: { fund_id: fund.id, change_percent: '1.23', data_source: '测试行情' } })
    return ok({})
  })
  return state
}

async function stored(page: Page) {
  return page.evaluate(k => JSON.parse(localStorage.getItem(k) ?? '[]'), key)
}

async function seed(page: Page, funds: typeof catalog) {
  await page.addInitScript(({ k, funds }) => {
    if (!sessionStorage.getItem(k)) {
      localStorage.setItem(k, JSON.stringify(funds))
      sessionStorage.setItem(k, 'seeded')
    }
  }, { k: key, funds })
}

for (const width of [390, 1440]) {
  test(`游客按名称和代码添加、回访、移除和确认清空 · ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 })
    const state = await setup(page)
    await page.goto('/watchlist')
    const search = page.getByRole('searchbox', { name: '搜索基金加入本机自选' })
    await expect(search).toBeInViewport()
    await search.fill('蓝筹')
    await page.getByRole('button', { name: /蓝筹精选混合.*加入/ }).press('Enter')
    await expect(page.getByRole('article').getByText('+1.23%')).toBeInViewport()
    await expect(page.getByRole('link', { name: '查看详情' })).toHaveAttribute('href', '/fund/005827')
    await page.screenshot({ path: testInfo.outputPath(`guest-${width}.png`), animations: 'disabled' })
    await search.fill(blue.id)
    await expect(page.getByRole('button', { name: /蓝筹精选混合.*已添加/ })).toBeDisabled()
    await search.fill(health.id)
    await page.getByRole('button', { name: /医疗健康混合.*加入/ }).click()
    await page.reload()
    await expect(page.getByRole('article')).toHaveCount(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: /移除 蓝筹/ }).click()
    await expect(page.getByRole('article')).toHaveCount(1)
    const clear = page.getByRole('button', { name: '清空本机自选' })
    await clear.click()
    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
    expect(await stored(page)).toEqual([health])
    await clear.click()
    await page.getByRole('button', { name: '确认清空' }).click()
    await expect(page.getByRole('article')).toHaveCount(0)
    expect(await stored(page)).toEqual([])
    expect(state.writes).toEqual([])
    expect(state.ledger).toEqual([])
  })
}

test('读取异常不伪装为空列表，不覆盖损坏的记录', async ({ page }) => {
  await setup(page)
  await page.addInitScript(k => localStorage.setItem(k, '{broken'), key)
  await page.goto('/watchlist')
  await expect(page.getByRole('alert').filter({ hasText: /本机自选/ })).toBeVisible()
  expect(await page.evaluate(k => localStorage.getItem(k), key)).toBe('{broken')
})

test('无法写入本地存储时，添加、移除和清空均报错且保留原列表', async ({ page }) => {
  await setup(page)
  await seed(page, [blue])
  await page.goto('/watchlist')
  await page.evaluate(k => {
    for (const method of ['setItem', 'removeItem'] as const) {
      const original = Storage.prototype[method]
      Storage.prototype[method] = function (name: string, value: string = '') {
        if (name === k) throw new DOMException('blocked')
        return original.call(this, name, value)
      }
    }
  }, key)
  await page.getByRole('searchbox', { name: '搜索基金加入本机自选' }).fill(health.id)
  await page.getByRole('button', { name: /医疗健康混合.*加入/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: /本机自选/ })).toBeVisible()
  await page.getByRole('button', { name: /移除 蓝筹/ }).click()
  await expect(page.getByRole('article').getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '清空本机自选' }).click()
  await page.getByRole('button', { name: '确认清空' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  expect(await stored(page)).toEqual([blue])
})

for (const width of [390, 1440]) {
  test(`登录不自动合并；取消不写入；跨组去重、重复提交和仅重试失败项 · ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const state = await setup(page)
    await seed(page, [...catalog, health])
    await page.goto('/watchlist')
    await expect(page.getByRole('article')).toHaveCount(3)
    state.signedIn = true
    state.failOnce = growth.id
    await page.reload()
    const preview = page.getByRole('button', { name: '预览合并' })
    await expect(preview).toBeInViewport()
    await preview.click()
    const dialog = page.getByRole('dialog', { name: '合并本机自选' })
    await expect(dialog).toContainText('新增 2 只')
    await expect(dialog).toContainText('已在账户 1 只')
    await dialog.getByRole('button', { name: '取消' }).click()
    expect(state.writes).toEqual([])
    expect(await stored(page)).toEqual([...catalog, health])
    await preview.click()
    await dialog.getByLabel('目标分组').selectOption('theme')
    await dialog.getByRole('button', { name: '确认合并' }).evaluate(button => {
      const submit = button as HTMLButtonElement
      submit.click()
      submit.click()
    })
    await expect(dialog.getByRole('alert')).toContainText('320007')
    expect(await stored(page)).toEqual([growth])
    const add = `POST ${groupsPath}/theme/funds `
    expect(state.writes).toEqual([add + health.id, add + growth.id])
    await dialog.getByRole('button', { name: '重试失败项' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('#watchlist-group-theme').getByText(growth.name)).toBeVisible()
    expect(state.writes).toEqual([add + health.id, add + growth.id, add + growth.id])
    expect(await stored(page)).toEqual([])
    state.signedIn = false
    await page.reload()
    await expect(page.getByRole('searchbox', { name: '搜索基金加入本机自选' })).toBeVisible()
    await expect(page.getByRole('article')).toHaveCount(0)
    expect(state.ledger).toEqual([])
  })
}

test('空账户仅确认后建组，失败重试沿用已创建分组', async ({ page }) => {
  const state = await setup(page, true, true)
  state.failOnce = health.id
  await seed(page, [health])
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '预览合并' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('新分组名称').fill('本地关注')
  expect(state.writes).toEqual([])
  await dialog.getByRole('button', { name: '确认合并' }).click()
  await dialog.getByRole('button', { name: '重试失败项' }).click()
  await expect(dialog).toBeHidden()
  const add = `POST ${groupsPath}/new/funds ${health.id}`
  expect(state.writes).toEqual([`POST ${groupsPath} 本地关注`, add, add])
  expect(await stored(page)).toEqual([])
  expect(state.ledger).toEqual([])
})

test('确认前账户在另一组新增相同代码，不重复写入；不清理预览外的本机记录', async ({ page }) => {
  const state = await setup(page, true)
  await seed(page, [health])
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '预览合并' }).click()
  state.groups[0].funds.push({ fund_id: health.id, fund: health })
  await page.evaluate(({ key, funds }) => localStorage.setItem(key, JSON.stringify(funds)), { key, funds: [health, growth] })
  await page.getByRole('dialog').getByLabel('目标分组').selectOption('theme')
  await page.getByRole('button', { name: '确认合并' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(state.writes).toEqual([])
  expect(await stored(page)).toEqual([growth])
})

test('仅重复项时先确认；本机清理失败可以重试且不写账户', async ({ page }) => {
  const state = await setup(page, true)
  await seed(page, [blue])
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '预览合并' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('新增 0 只')
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  expect(await stored(page)).toEqual([blue])
  await page.evaluate(k => {
    const remove = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (name) {
      if (name === k) {
        Storage.prototype.removeItem = remove
        throw new DOMException('blocked')
      }
      remove.call(this, name)
    }
  }, key)
  await dialog.getByRole('button', { name: '确认合并' }).click()
  await expect(dialog.getByRole('alert')).toContainText('本机清理失败')
  await dialog.getByRole('button', { name: '重试本机清理' }).click()
  await expect(dialog).toBeHidden()
  expect(await stored(page)).toEqual([])
  expect(state.writes).toEqual([])
})

test('预览后登录身份变化时不能向另一个空账户建组', async ({ page }) => {
  const state = await setup(page, true, true)
  await seed(page, [health])
  await page.goto('/watchlist')
  await page.getByRole('button', { name: '预览合并' }).click()
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: { user: { id: 'other' } } } }))
  await page.getByRole('button', { name: '确认合并' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('登录')
  expect(state.writes).toEqual([])
  expect(await stored(page)).toEqual([health])
})

test('detail addition requires explicit confirmation in the chosen group and leaves the ledger untouched', async ({ page }) => {
  const state = await setup(page, true)
  await page.goto('/fund/003095')
  await page.getByRole('button', { name: '加入自选', exact: true }).click()
  await page.getByRole('combobox', { name: '自选分组' }).selectOption('theme')
  await page.getByRole('button', { name: '取消' }).click()
  expect(state.writes).toEqual([])
  await page.getByRole('button', { name: '加入自选', exact: true }).click()
  await page.getByRole('combobox', { name: '自选分组' }).selectOption('theme')
  await page.getByRole('button', { name: '确认添加' }).click()
  await expect(page.getByRole('link', { name: '已在自选' })).toBeVisible()
  expect(state.writes).toEqual([`POST ${groupsPath}/theme/funds 003095`])
  expect(state.ledger).toEqual([])
  expect(await stored(page)).toEqual([])
})

test('blocked local storage does not prevent searching and opening a fund', async ({ page }) => {
  const state = await setup(page)
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new DOMException('blocked') } })
  await page.goto('/')
  await page.getByRole('button', { name: '在 FundLive 搜索基金' }).click()
  const dialog = page.getByRole('dialog', { name: '搜索基金' })
  await dialog.getByRole('textbox').fill(health.id)
  await dialog.getByRole('button', { name: /医疗健康混合/ }).click()
  await expect(page).toHaveURL('/fund/003095')
  await page.getByRole('button', { name: '加入本机自选' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '无法保存本机自选' })).toBeVisible()
  expect(state.writes).toEqual([])
})
