/** Date-only calendar arithmetic stays in UTC, independent of the host/browser timezone. */
export function parseCalendarDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(value + 'T12:00:00Z')
  return Number.isFinite(date.getTime()) && calendarISO(date) === value ? date : null
}

export function calendarISO(date: Date) { return date.toISOString().slice(0, 10) }
export function beijingToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}
export function calendarMonth(value: string) { return value.slice(0, 7) + '-01' }
export function calendarLabel(value: string) {
  const date = parseCalendarDate(value)
  return date ? `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日` : ''
}
export function addCalendarDays(value: string, days: number) {
  const date = parseCalendarDate(value)!
  date.setUTCDate(date.getUTCDate() + days)
  return calendarISO(date)
}
export function addCalendarMonths(value: string, months: number) {
  const date = parseCalendarDate(value)!
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months)
  const last = new Date(date.getTime())
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  date.setUTCDate(Math.min(day, last.getUTCDate()))
  return calendarISO(date)
}
export function clampCalendarDate(value: string, min?: string, max?: string) {
  return min && value < min ? min : max && value > max ? max : value
}
export function monthCalendarDays(month: string) {
  const first = parseCalendarDate(calendarMonth(month))!
  const mondayOffset = (first.getUTCDay() + 6) % 7
  const start = addCalendarDays(calendarISO(first), -mondayOffset)
  return Array.from({ length: 42 }, (_, index) => addCalendarDays(start, index))
}
