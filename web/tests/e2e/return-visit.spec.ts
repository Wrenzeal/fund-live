import { devices, expect, test, type Page } from '@playwright/test'

const user = { id: 'return-user', email: 'return@example.com', display_name: '回访用户' }
const mobileFund = { id: '005827', name: '蓝筹精选混合' }
const desktopFund = { id: '003095', name: '医疗健康混合' }
const catalog = [mobileFund, desktopFund]
const groupsPath = '/api/v1/user/watchlist/groups'

// 两端共享账户分组，但每个浏览器独立完成登录和退出。
async function mockDevice(page: Page, account: typeof catalog) {
  let signedIn = false
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } })
    if (path.endsWith('/auth/config')) return ok({ google_login_enabled: false, email_code_login_enabled: true })
    if (path.endsWith('/auth/email/start')) return ok({ email: user.email, expires_in_seconds: 600, resend_after_seconds: 60 })
    if (path.endsWith('/auth/email/verify')) {
      expect(request.postDataJSON()).toMatchObject({ email: user.email, code: '123456' })
      signedIn = true
      return ok({ user })
    }
    if (path.endsWith('/auth/logout')) {
      signedIn = false
      return ok(null)
    }
    if (path.endsWith('/auth/me')) return signedIn ? ok({ user }) : route.fulfill({ status: 401 })
    if (path.startsWith(groupsPath)) {
      expect(signedIn).toBe(true)
      if (request.method() === 'GET' && path === groupsPath) {
        return ok([{ id: 'core', name: '核心观察', funds: account.map(fund => ({ fund_id: fund.id, fund })) }])
      }
      expect(request.method()).toBe('POST')
      expect(path).toBe(`${groupsPath}/core/funds`)
      const fund = catalog.find(item => item.id === request.postDataJSON().fund_id)
      if (!fund) return route.fulfill({ status: 400 })
      account.push(fund)
      return ok({ group_id: 'core', fund_id: fund.id })
    }
    if (path.endsWith('/fund/search')) return ok(catalog.filter(fund => fund.id === url.searchParams.get('q')))
    if (path.endsWith('/market/status')) return ok({ session: 'morning', is_trading: true, current_date: '2026-11-03' })
    const fund = catalog.find(item => path.endsWith(`/fund/${item.id}/dashboard`))
    if (fund) return ok({ fund, display_date: '2026-11-03', time_series: [] })
    return ok([])
  })
}

async function saveLocally(page: Page, fund: typeof mobileFund) {
  await page.getByRole('searchbox', { name: '搜索基金加入本机自选' }).fill(fund.id)
  await page.getByRole('button', { name: new RegExp(`${fund.name}.*加入`) }).click()
  await expect(page.getByRole('article')).toContainText(fund.name)
}

async function login(page: Page) {
  await page.getByRole('link', { name: '登录后合并' }).click()
  await page.getByLabel('邮箱').fill(user.email)
  await page.getByRole('button', { name: '发送验证码' }).click()
  await page.getByLabel('6 位验证码').fill('123456')
  await page.getByRole('button', { name: '验证并登录' }).click()
  await expect(page).toHaveURL(/\/watchlist$/)
  await expect(page.locator('#watchlist-group-core')).toBeVisible()
}

async function logout(page: Page) {
  await page.getByRole('button', { name: `打开${user.display_name}的账户菜单` }).click()
  await page.getByRole('button', { name: /退出登录/ }).click()
  await expect(page.getByRole('region', { name: '本机列表' })).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(mobileFund.name)
  await expect(page.locator('#watchlist-group-core')).toHaveCount(0)
}

test('跨设备回访：访客自选仅本机，确认后同账号可见，退出仅保留未合并的本机自选', async ({ browser, page: desktop, baseURL }) => {
  const phone = await browser.newContext({ ...devices['Pixel 5'], baseURL })
  try {
    const mobile = await phone.newPage()
    const account: typeof catalog = []
    await Promise.all([mockDevice(mobile, account), mockDevice(desktop, account)])
    await mobile.goto('/watchlist')
    await saveLocally(mobile, mobileFund)
    await mobile.reload()
    await expect(mobile.getByRole('article')).toContainText(mobileFund.name)

    await desktop.goto('/watchlist')
    await expect(desktop.getByText('还没有本机自选')).toBeVisible()
    await saveLocally(desktop, desktopFund)
    await login(mobile)
    await mobile.getByRole('button', { name: '预览合并' }).click()
    const dialog = mobile.getByRole('dialog', { name: '合并本机自选' })
    await expect(dialog).toContainText(mobileFund.name)
    await expect(dialog).toContainText('新增 1 只')
    expect(account).toEqual([])
    await dialog.getByRole('button', { name: '确认合并' }).click()
    const mobileGroup = mobile.locator('#watchlist-group-core')
    await expect(mobileGroup.getByText(mobileFund.name)).toBeVisible()
    await expect(mobile.getByRole('button', { name: '预览合并' })).toHaveCount(0)

    await desktop.reload()
    await expect(desktop.getByRole('article')).toContainText(desktopFund.name)
    await expect(desktop.getByRole('main')).not.toContainText(mobileFund.name)
    await login(desktop)
    const desktopGroup = desktop.locator('#watchlist-group-core')
    await expect(desktopGroup.getByText(mobileFund.name)).toBeVisible()
    await expect(desktopGroup).not.toContainText(desktopFund.name)
    await expect(desktop.getByRole('button', { name: '预览合并' })).toBeVisible()

    await logout(desktop)
    await desktop.reload()
    await expect(desktop.getByRole('region', { name: '本机列表' }).getByRole('article')).toContainText(desktopFund.name)
    await expect(desktop.getByRole('main')).not.toContainText(mobileFund.name)
    await mobile.reload()
    await expect(mobileGroup.getByText(mobileFund.name)).toBeVisible()
    await logout(mobile)
    await mobile.reload()
    await expect(mobile.getByText('还没有本机自选')).toBeVisible()
    expect(account).toEqual([mobileFund])
  } finally {
    await phone.close()
  }
})