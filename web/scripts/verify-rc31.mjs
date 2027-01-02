// Opt-in, real Next proxy + isolated RC API; no production fallback or stored login.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3191'
const expected = process.env.RC_COMMIT || ''
assert.match(expected, /^[0-9a-f]{40}$/, 'Set RC_COMMIT to the staged API revision')
const browser = await chromium.launch()
const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } })
const page = await context.newPage()
const main = page.getByRole('main')
const client = context.request
const ledger = '/user/holdings'
const options = { maxRedirects: 0, timeout: 25000 }
const check = expect.configure({ timeout: 20000 })
async function stageOnly() {
  const response = await client.get('/health', options)
  assert.equal(response.status(), 200)
  const health = await response.json()
  assert.equal(health.commit, expected)
  assert.equal(health.release_id, `staging-${expected.slice(0, 7)}`)
  assert.equal(health.storage_mode, 'postgres')
  assert.equal(health.status, 'ok')
  assert.equal(health.email_code_login, 'disabled')
}
async function api(route, data) {
  if (data) await stageOnly()
  const response = await client.fetch('/api/v1' + route, { ...options, method: data ? 'POST' : 'GET', data })
  assert.ok(response.ok(), `${route.split('/').slice(0,3).join('/')}: HTTP ${response.status()}`)
  const body = await response.json()
  assert.equal(body.success, true)
  return body.data
}
async function capture(name) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 980 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} overflow`)
    if (process.env.RC_SCREENSHOTS) await page.screenshot({
      path: path.join(process.env.RC_SCREENSHOTS, `${name}-${width}.png`),
      animations: 'disabled', fullPage: width > 700,
    })
  }
}
let signedIn = false
try {
  await stageOnly()
  for (const route of ['codes', 'lens', 'calendar?month=2026-12']) {
    assert.equal((await client.get(`/api/v1${ledger}/${route}`, options)).status(), 401)
  }
  for (const id of ['019204', '029367', '003095', '110022']) {
    const { points } = await api(`/fund/${id}/history?days=30`)
    assert.equal(points.length, 30)
    assert.ok(points.every((p, i) => p.fund_id === id && Number(p.net_asset_val) > 0 && (!i || points[i-1].date < p.date)))
  }
  const m = await api('/disclosures/matrix', { codes: ['005827','009342','110022','003095','003096','007639','029367'], period: '2026-09-30' })
  assert.equal(m.nodes.length, 6)
  assert.equal(m.ready_pairs, 10)
  assert.equal(m.pairs.filter(p => p.previous).length, 10)
  assert.equal(m.nodes[4].coverage_percent, '78.81')
  assert.equal(m.nodes[5].status, 'unverified')
  assert.equal(m.pairs[0].current.overlap_percent, '36.56')
  assert.equal(m.pairs[0].change_pp, '2.29')
  assert.equal(m.pairs[0].sector_overlap_percent, '37.46')
  console.log('Guest privacy, official history and approved Q3 matrix OK')
  const history = await api('/fund/003095/history?days=90')
  const month = '2026-12'
  const prices = history.points.filter(p => p.date.startsWith(month)).slice(-3)
  assert.deepEqual(prices.map(p => p.date), ['2026-12-29','2026-12-30','2026-12-31'])
  // Use 10,000 units to keep four-decimal NAV arithmetic exact down to cents.
  const [start, halfway, end] = prices.map(p => Math.round(Number(p.net_asset_val) * 10000))
  const trade = day => `${prices[day].date}T14:00:00+08:00`
  await api('/auth/register', { email: `stage-${randomUUID()}@example.test`, display_name: '隔离验收', password: `Rc9${randomUUID()}` })
  signedIn = true
  assert.deepEqual(await api(ledger + '/codes'), [])
  const bought = await api(ledger, { fund_id: '003095', amount: String(start), trade_at: trade(0) })
  assert.equal(Number(bought.shares), 10000)
  const sell = `${ledger}/${bought.id}/sell/settled`
  await api(sell, { shares: '5000', redemption_net: String(halfway / 2 - 1), redemption_fee: '1', trade_at: trade(1) })
  const lens = await api(ledger + '/lens?period=2026-09-30')
  assert.equal(lens.status, 'ready')
  assert.equal(lens.covered_percent, '74.79')
  await page.goto('/holdings/lens')
  await check(main).toContainText('74.79%')
  await capture('lens')
  console.log('PostgreSQL partial redemption and priced lens OK')
  await api(sell, { sell_all: true, redemption_net: String(end / 2), redemption_fee: '0', trade_at: trade(2) })
  const calendar = await api(`${ledger}/calendar?month=${month}`)
  const profit = ((halfway + end) / 2 - start - 1).toFixed(2)
  assert.equal(calendar.summary.profit, profit)
  assert.equal(calendar.days[28].profit, '0.00')
  assert.equal(calendar.days[29].redemption_fee, '1.00')
  assert.equal(calendar.days[30].redemption_fee, '0.00')
  assert.equal(calendar.days[30].closing, '0.00')
  assert.deepEqual(await api(ledger + '/codes'), [])
  await page.goto('/holdings/calendar')
  await check(main.getByRole('heading', { name: '收益日历' })).toBeVisible()
  const diff = (Number(calendar.today.slice(0,4))-2026)*12 + Number(calendar.today.slice(5,7))-12
  assert.ok(diff >= 0 && diff <= 12)
  for (let i = 0; i < diff; i++) await main.getByRole('button', { name: '上个月' }).click()
  await check(main).toContainText(profit)
  await check(main).toContainText('赎回净额')
  await capture('calendar')
  console.log('Full redemption and calendar OK, synthetic profit', profit)
  for (const id of ['005827','009342']) await api(ledger, { fund_id: id, amount: '1000', trade_at: trade(1) })
  await page.goto('/compare')
  await main.getByRole('button', { name: '从持仓添加' }).click()
  await main.getByRole('button', { name: '开始对比' }).click()
  await check(main).toContainText('36.56%')
  await capture('compare')
  await main.getByRole('combobox', { name: '报告期' }).selectOption('2026-06-30')
  await check(main).toContainText('34.27%')
  console.log('Account selection, two quarters OK')
  for (const [id, coverage] of [['003095', '74.79%'], ['110022','72.45%']]) {
    await page.goto('/fund/'+id)
    const panel = page.getByRole('region', { name: '涨跌贡献' })
    await check(panel).toContainText('已覆盖 ' + coverage)
    if (process.env.RC_SCREENSHOTS) await panel.screenshot({ path: path.join(process.env.RC_SCREENSHOTS, `contribution-${id}.png`) })
    console.log(id, 'direct quote coverage OK', coverage)
  }
  const report = await api('/fund/003095/accuracy')
  assert.ok(['no_sample','active'].includes(report.status))
  if (!report.sample_count) assert.equal(report.mean_absolute_error_pp, null)
  await page.goto('/fund/003095/accuracy')
  await check(main).toContainText('有效配对')
  await capture('accuracy')
  console.log('Pre-close sample status:', report.status, 'pairs:', report.sample_count)
} finally {
  try { if (signedIn) await api('/auth/logout', {}) } finally { await browser.close() }
}
