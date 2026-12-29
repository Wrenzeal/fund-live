import { expect, test } from '@playwright/test'
import type { FundHoldingRecord } from '../../src/hooks/use-fund-data'
import { compareFundHoldings } from '../../src/lib/fund-overlap'

function holding(overrides: Partial<FundHoldingRecord> = {}): FundHoldingRecord {
  return {
    stock_code: '600519', stock_name: '测试股票', exchange: 'SH',
    holding_ratio: '8.56', reporting_period: '2026-09-30', ...overrides,
  }
}

function topTen(): FundHoldingRecord[] {
  return Array.from({ length: 10 }, (_, index) => holding({
    stock_code: String(600000 + index), holding_ratio: String(20 - index),
  }))
}

test('compares disclosed holdings with original percentage units and a plain result', () => {
  const left = [holding(), holding({ stock_code: '000858', exchange: 'SZ', holding_ratio: '5.2' })]
  const right = [holding({ holding_ratio: ' 6.20% ' }), holding({ stock_code: '00700', exchange: 'HK' })]
  const result = compareFundHoldings(left, right)
  expect(result).toEqual({
    status: 'ready', period: '2026-09-30', leftCount: 2, rightCount: 2,
    common: [{ code: '600519', name: '测试股票', leftWeight: 8.56, rightWeight: 6.2 }],
  })
  expect(JSON.parse(JSON.stringify(result))).toEqual(result)
})

test('normalizes quarter labels and calendar dates without using local time', () => {
  for (const [quarter, date] of [
    ['2026Q1', '2026-03-31'], ['2026-Q2', '2026-06-30'],
    [' 2026q3 ', '2026-09-30'], ['2026-Q4', '2026-12-31'],
  ]) {
    expect(compareFundHoldings([holding({ reporting_period: quarter })], [holding({ reporting_period: date })]))
      .toMatchObject({ status: 'ready', period: date })
  }
  for (const date of [' 2026-9-30 ', '2026/09/30']) {
    expect(compareFundHoldings([holding({ reporting_period: date })], [holding()]))
      .toMatchObject({ status: 'ready', period: '2026-09-30' })
  }
  expect(compareFundHoldings([holding({ reporting_period: '2024-02-29' })], [holding({ reporting_period: '2024/2/29' })]))
    .toMatchObject({ status: 'ready', period: '2024-02-29' })
})

test('requires an exact exchange and code identity, retaining leading zeros', () => {
  const left = [holding({ stock_code: ' 00001 ', exchange: ' hk ' }), holding({ stock_code: 'aapl', exchange: 'us' })]
  const right = [holding({ stock_code: '00001', exchange: 'HK' }), holding({ stock_code: 'AAPL', exchange: 'US' })]
  expect(compareFundHoldings(left, right).common.map(item => item.code)).toEqual(['00001', 'AAPL'])
  expect(compareFundHoldings([holding()], [holding({ exchange: 'SZ' })])).toMatchObject({ status: 'ready', common: [] })
  expect(compareFundHoldings([holding({ stock_code: '00001', exchange: 'HK' })], [holding({ stock_code: '1', exchange: 'HK' })]))
    .toMatchObject({ status: 'ready', common: [] })
})

test('never matches by company name, related share classes or inferred fund relationships', () => {
  expect(compareFundHoldings([holding()], [holding({ stock_code: '000001', exchange: 'SZ' })]))
    .toMatchObject({ status: 'ready', common: [] })
  expect(compareFundHoldings([holding({ stock_code: '600036' })], [holding({ stock_code: '03968', exchange: 'HK' })]))
    .toMatchObject({ status: 'ready', common: [] })
})

test('filters unusable identifiers and weights while accepting positive fractional percentages', () => {
  const invalid = [
    ...['', ' ', '0', '0%', '-1', 'NaN', 'Infinity', '1e309', '8.5junk', '8%%', '0x10', '1,000', '8 5'].map(holding_ratio => holding({ holding_ratio })),
    holding({ stock_code: ' ' }), holding({ exchange: ' ' }), holding({ exchange: undefined }),
  ]
  const fractional = holding({ holding_ratio: '.25%' })
  expect(compareFundHoldings([...invalid, fractional], [holding()])).toMatchObject({
    status: 'ready', leftCount: 1, rightCount: 1,
    common: [{ leftWeight: 0.25, rightWeight: 8.56 }],
  })
  expect(compareFundHoldings(invalid, [holding()])).toEqual({
    status: 'missing', period: '', leftCount: 0, rightCount: 1, common: [],
  })
})

test('deduplicates before capping each side at its ten greatest weights', () => {
  const left = [...Array.from({ length: 12 }, () => holding({ stock_code: '600000', holding_ratio: '5' })), ...topTen()].reverse()
  const right = [holding({ stock_code: '600009', holding_ratio: '2' }), holding({ stock_code: '600099', holding_ratio: '1' })]
  expect(compareFundHoldings(left, right)).toEqual({
    status: 'ready', period: '2026-09-30', leftCount: 10, rightCount: 2,
    common: [{ code: '600009', name: '测试股票', leftWeight: 11, rightWeight: 2 }],
  })
  const eleven = [...topTen(), holding({ stock_code: '600099', holding_ratio: '1' })]
  expect(compareFundHoldings(eleven, [holding({ stock_code: '600099' })])).toMatchObject({ leftCount: 10, common: [] })
  expect(compareFundHoldings([holding({ stock_code: '600099' })], eleven)).toMatchObject({ rightCount: 10, common: [] })
})

test('retains the largest duplicate weight without summing disclosures', () => {
  const left = [holding({ holding_ratio: '2' }), holding({ holding_ratio: '9', exchange: ' sh ' }), holding({ holding_ratio: '4' })]
  const right = [holding({ holding_ratio: '3' }), holding({ holding_ratio: '1' })]
  expect(compareFundHoldings(left, right)).toMatchObject({
    status: 'ready', leftCount: 1, rightCount: 1, common: [{ leftWeight: 9, rightWeight: 3 }],
  })
})

test('orders common stocks by shared minimum weight with stable code ties', () => {
  const left = ['600003', '600002', '600001'].map((stock_code, index) => holding({ stock_code, holding_ratio: String([10, 6, 6][index]) }))
  const right = ['600003', '600002', '600001'].map((stock_code, index) => holding({ stock_code, holding_ratio: String([1, 5, 5][index]) }))
  expect(compareFundHoldings(left, right).common.map(item => item.code)).toEqual(['600001', '600002', '600003'])
  expect(compareFundHoldings([...left].reverse(), [...right].reverse())).toEqual(compareFundHoldings(left, right))
  expect(compareFundHoldings(right, left).common).toEqual(compareFundHoldings(left, right).common.map(item => ({
    ...item, leftWeight: item.rightWeight, rightWeight: item.leftWeight,
  })))
})

test('uses available disclosed names and falls back to the stock code', () => {
  expect(compareFundHoldings([holding({ stock_name: ' ' })], [holding({ stock_name: ' 右侧名称 ' })]).common[0].name).toBe('右侧名称')
  expect(compareFundHoldings([holding({ stock_name: '' })], [holding({ stock_name: '' })]).common[0].name).toBe('600519')
})

test('returns missing for either empty side, distinguishing it from verified zero overlap', () => {
  for (const [left, right] of [[[], []], [[], [holding()]], [[holding()], []]]) {
    expect(compareFundHoldings(left, right)).toEqual({
      status: 'missing', period: '', leftCount: left.length, rightCount: right.length, common: [],
    })
  }
  expect(compareFundHoldings([holding()], [holding({ stock_code: '600000' })])).toEqual({
    status: 'ready', period: '2026-09-30', leftCount: 1, rightCount: 1, common: [],
  })
})

test('rejects different reporting periods even when codes match or have no overlap', () => {
  for (const stock_code of ['600519', '600000']) {
    expect(compareFundHoldings([holding()], [holding({ stock_code, reporting_period: '2026Q2' })])).toEqual({
      status: 'mixed-period', period: '', leftCount: 1, rightCount: 1, common: [],
    })
  }
})

test('does not hide mixed periods within duplicates or below the top ten', () => {
  const old = holding({ stock_code: '600000', holding_ratio: '0.1', reporting_period: '2026-06-30' })
  for (const records of [[...topTen(), old], [...topTen(), { ...old, stock_code: '600099' }]]) {
    expect(compareFundHoldings(records, [holding()])).toMatchObject({ status: 'mixed-period', period: '', common: [] })
    expect(compareFundHoldings([holding()], records)).toMatchObject({ status: 'mixed-period', period: '', common: [] })
  }
})

test('prefers known mixed periods over unknown periods and retains invalid-period duplicates', () => {
  const unknownDuplicate = holding({ reporting_period: 'not-a-period' })
  const mixedAndUnknown = [holding({ reporting_period: '2026-09-30' }), holding({
    stock_code: '600000', holding_ratio: '0.1', reporting_period: '2026-06-30',
  }), unknownDuplicate]
  expect(compareFundHoldings(mixedAndUnknown, [holding()])).toMatchObject({ status: 'mixed-period', period: '', common: [] })
  expect(compareFundHoldings([holding()], mixedAndUnknown)).toMatchObject({ status: 'mixed-period', period: '', common: [] })
  expect(compareFundHoldings([unknownDuplicate, { ...unknownDuplicate, reporting_period: '2026-09-30' }], [holding()]))
    .toMatchObject({ status: 'unknown-period', period: '', common: [] })
})

test('preserves unknown or invalid periods instead of reporting zero common stocks', () => {
  for (const reporting_period of [undefined, '', ' ', '--', '2026Q0', '2026Q5', '2026', '2026-09', '2026-02-29', '2026-09-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-09-30junk']) {
    const unknown = [holding({ reporting_period })]
    for (const [left, right] of [[unknown, [holding()]], [[holding()], unknown], [unknown, unknown]]) {
      expect(compareFundHoldings(left, right)).toEqual({
        status: 'unknown-period', period: '', leftCount: 1, rightCount: 1, common: [],
      })
    }
  }
})

test('preserves unknown periods below the top ten unless two known dates already conflict', () => {
  for (const stock_code of ['600000', '600099']) {
    const records = [...topTen(), holding({ stock_code, holding_ratio: '0.1', reporting_period: undefined })]
    expect(compareFundHoldings(records, [holding()])).toMatchObject({ status: 'unknown-period', period: '', common: [] })
    expect(compareFundHoldings([holding()], records)).toMatchObject({ status: 'unknown-period', period: '', common: [] })
    expect(compareFundHoldings([...records, holding({ reporting_period: '2026Q2' })], [holding()]))
      .toMatchObject({ status: 'mixed-period', period: '', common: [] })
  }
})

test('ignores unusable rows when checking periods and prioritizes a missing side', () => {
  const invalid = [holding({ reporting_period: undefined, holding_ratio: '0' }), holding({ reporting_period: '2026Q2', stock_code: '' })]
  expect(compareFundHoldings([...invalid, holding()], [holding()])).toMatchObject({ status: 'ready', leftCount: 1 })
  expect(compareFundHoldings([], [holding({ reporting_period: undefined })])).toMatchObject({ status: 'missing' })
})

test('does not mutate input arrays or records and returns independent result objects', () => {
  const left = topTen().reverse()
  const right = topTen()
  const original = JSON.stringify({ left, right })
  left.forEach(Object.freeze)
  right.forEach(Object.freeze)
  Object.freeze(left)
  Object.freeze(right)
  const result = compareFundHoldings(left, right)
  expect(JSON.stringify({ left, right })).toBe(original)
  result.common[0].name = 'changed'
  expect(compareFundHoldings(left, right).common[0].name).toBe('测试股票')
})
