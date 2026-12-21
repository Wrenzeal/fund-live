'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { addCalendarDays, addCalendarMonths, beijingToday, calendarLabel, calendarMonth, clampCalendarDate, monthCalendarDays, parseCalendarDate } from '@/lib/calendar-date'

type DatePickerProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'size'> & {
  value: string
  onChange: (value: string) => void
  min?: string
  max?: string
  /** Label for the calendar; regular input labels and aria-label stay supported. */
  calendarName?: string
}

const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const subscribeKey = (value: string, min: string | undefined, max: string | undefined) => `${value}|${min || ''}|${max || ''}`

export function DatePicker({ value, onChange, min: rawMin, max: rawMax, id: providedID, name, required, disabled, readOnly, className, calendarName, onBlur, onKeyDown, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, ...props }: DatePickerProps) {
  const generatedID = useId()
  const id = providedID || generatedID + '-date'
  const popupID = generatedID + '-calendar'
  const errorID = generatedID + '-error'
  const monthID = generatedID + '-month'
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const monthSelect = useRef<HTMLSelectElement>(null)
  const focusDay = useRef<string | null>(null)
  const restoreFocus = useRef(false)
  const [open, setOpen] = useState(false)
  const [fieldName, setFieldName] = useState(calendarName || props['aria-label'] || '日期')
  const [activeDay, setActiveDay] = useState(value || '2000-01-01')
  const [month, setMonth] = useState(calendarMonth(value || '2000-01-01'))
  const [today, setToday] = useState('')
  const [position, setPosition] = useState({ top: 8, left: 8 })
  const min = rawMin && parseCalendarDate(rawMin) ? rawMin : undefined
  const max = rawMax && parseCalendarDate(rawMax) ? rawMax : undefined
  const incomingKey = subscribeKey(value, min, max)
  const [draftState, setDraftState] = useState(() => ({ key: incomingKey, value }))
  const draft = draftState.key === incomingKey ? draftState.value : value
  const [errorState, setErrorState] = useState(() => ({ key: incomingKey, value: '' }))
  const error = errorState.key === incomingKey ? errorState.value : ''
  useEffect(() => { input.current?.setCustomValidity(error) }, [incomingKey, error])
  useEffect(() => {
    if ((disabled || readOnly) && panel.current?.matches(':popover-open')) {
      restoreFocus.current = false
      panel.current.hidePopover()
    }
  }, [disabled, readOnly])

  function validation(text: string) {
    if (!text) return required ? '请选择日期。' : ''
    if (!parseCalendarDate(text)) return '请输入有效日期，例如 2026-11-04。'
    if (min && text < min) return `日期不能早于 ${min}。`
    if (max && text > max) return `日期不能晚于 ${max}。`
    return ''
  }
  function updateDraft(text: string) {
    setDraftState({ key: incomingKey, value: text })
    const problem = validation(text)
    setErrorState({ key: incomingKey, value: problem })
    input.current?.setCustomValidity(problem)
    if (!problem || !text) onChange(text)
  }
  function closeCalendar(restore = true) {
    restoreFocus.current = restore
    panel.current?.hidePopover()
    setOpen(false)
    if (restore) input.current?.focus({ preventScroll: true })
  }
  function openCalendar() {
    if (disabled || readOnly) return
    const currentToday = beijingToday()
    const initial = clampCalendarDate(parseCalendarDate(draft) ? draft : parseCalendarDate(value) ? value : currentToday, min, max)
    setFieldName(calendarName || props['aria-label'] || input.current?.labels?.[0]?.textContent?.trim() || '日期')
    setToday(currentToday)
    setActiveDay(initial)
    setMonth(calendarMonth(initial))
    focusDay.current = initial
    restoreFocus.current = false
    setOpen(true)
  }
  function choose(day: string) {
    setDraftState({ key: incomingKey, value: day }); setErrorState({ key: incomingKey, value: '' }); input.current?.setCustomValidity('')
    onChange(day)
    closeCalendar()
  }
  function moveFocus(day: string) {
    const next = clampCalendarDate(day, min, max)
    focusDay.current = next
    setActiveDay(next)
    setMonth(calendarMonth(next))
  }
  function dayKey(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    let next: string | undefined
    switch (event.key) {
      case 'ArrowLeft': next = addCalendarDays(day, -1); break
      case 'ArrowRight': next = addCalendarDays(day, 1); break
      case 'ArrowUp': next = addCalendarDays(day, -7); break
      case 'ArrowDown': next = addCalendarDays(day, 7); break
      case 'Home': next = addCalendarDays(day, -((parseCalendarDate(day)!.getUTCDay() + 6) % 7)); break
      case 'End': next = addCalendarDays(day, 6 - ((parseCalendarDate(day)!.getUTCDay() + 6) % 7)); break
      case 'PageUp': next = addCalendarMonths(day, event.shiftKey ? -12 : -1); break
      case 'PageDown': next = addCalendarMonths(day, event.shiftKey ? 12 : 1); break
    }
    if (next && next >= '0001-01-01' && next <= '9999-12-31') { event.preventDefault(); moveFocus(next) }
  }
  function browseMonth(next: string) {
    const candidate = next + activeDay.slice(7)
    const day = parseCalendarDate(candidate) ? candidate : next + '01'
    setMonth(next + '01')
    setActiveDay(clampCalendarDate(day, min, max))
  }

  useLayoutEffect(() => {
    if (!open || !panel.current) return
    const popup = panel.current
    if (!popup.matches(':popover-open')) popup.showPopover()
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (!rect) return
      const width = popup.offsetWidth, height = popup.offsetHeight
      const bottomSpace = innerHeight - rect.bottom - 16
      const top = bottomSpace >= height ? rect.bottom + 8 : rect.top - 8 >= height ? rect.top - height - 8 : Math.max(8, Math.min(rect.bottom + 8, innerHeight - height - 8))
      setPosition({ top, left: Math.max(8, Math.min(rect.left, innerWidth - width - 8)) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    const observer = new ResizeObserver(place)
    observer.observe(popup)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); observer.disconnect() }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !focusDay.current) return
    const day = panel.current?.querySelector<HTMLButtonElement>(`[data-calendar-day="${focusDay.current}"]`)
    if (day && !day.disabled) { day.focus({ preventScroll: true }); focusDay.current = null }
  }, [open, activeDay, month])

  // Native light-dismiss provides outside-click/Escape handling; close before focus leaves on Tab.
  function tabExit(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); closeCalendar(); return }
    if (event.key !== 'Tab') return
    const focusable = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled)')].filter(element => element.tabIndex >= 0)
    const target = event.target as HTMLElement
    if (event.shiftKey && target === focusable[0]) { event.preventDefault(); closeCalendar() }
    else if (!event.shiftKey && target === focusable.at(-1)) { closeCalendar(false); input.current?.focus({ preventScroll: true }) }
  }

  const currentMonth = parseCalendarDate(month)!
  const year = currentMonth.getUTCFullYear(), monthNumber = currentMonth.getUTCMonth() + 1
  const baseYear = Number((today || value || '2026').slice(0, 4))
  const startYear = Math.max(1, min ? Number(min.slice(0, 4)) : Math.min(1990, year))
  const endYear = Math.min(9999, max ? Number(max.slice(0, 4)) : Math.max(baseYear + 10, year))
  const years = Array.from({ length: Math.max(1, endYear - startYear + 1) }, (_, index) => startYear + index)
  const previousMonth = addCalendarMonths(month, -1), nextMonth = addCalendarMonths(month, 1)
  const canPrevious = year > 1 && (!min || previousMonth.slice(0, 7) >= min.slice(0, 7))
  const canNext = year < 9999 && (!max || nextMonth.slice(0, 7) <= max.slice(0, 7))
  const allowed = (day: string) => day >= '0001-01-01' && day <= '9999-12-31' && (!min || day >= min) && (!max || day <= max)
  const helpID = error ? [describedBy, errorID].filter(Boolean).join(' ') : describedBy

  return <span ref={trigger} className="date-picker block min-w-0">
    <span className="relative block">
      <input {...props} ref={input} id={id} name={name} type="text" inputMode="numeric" placeholder={props.placeholder || '年-月-日'} autoComplete="off" value={draft} required={required} disabled={disabled} readOnly={readOnly} aria-invalid={error ? true : ariaInvalid} aria-describedby={helpID} aria-haspopup="dialog" aria-controls={open ? popupID : undefined} className={cn('date-picker-input min-h-11 w-full rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] px-3 py-2 text-sm tabular-nums text-theme-primary placeholder:text-theme-muted disabled:cursor-not-allowed disabled:opacity-60', className, 'pr-12')} onChange={event => updateDraft(event.target.value)} onBlur={event => { const problem = validation(draft); setErrorState({ key: incomingKey, value: problem }); event.currentTarget.setCustomValidity(problem); onBlur?.(event) }} onKeyDown={event => {
        onKeyDown?.(event)
        if (!event.defaultPrevented && event.key === 'ArrowDown') { event.preventDefault(); openCalendar() }
      }} />
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupID : undefined} disabled={disabled || readOnly} onClick={() => open ? closeCalendar() : openCalendar()} className="absolute inset-y-0 right-0 inline-flex min-h-11 w-11 items-center justify-center rounded-r-lg text-theme-secondary hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40"><span className="sr-only">打开{calendarName || props['aria-label'] || fieldName}日历</span><CalendarDays aria-hidden="true" className="h-4 w-4" /></button>
    </span>
    {error && <span role="status" id={errorID} className="mt-2 block text-xs leading-5 text-danger">{error}</span>}
    {open && typeof document !== 'undefined' && createPortal(<div ref={panel} popover="auto" role="dialog" id={popupID} aria-label={fieldName + '日历'} data-date-popup className="date-picker-popup fixed m-0 max-h-[calc(100dvh-16px)] w-[336px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-3 text-theme-primary shadow-[var(--popover-shadow)]" style={{ top: position.top, left: position.left }} onKeyDown={tabExit} onToggle={event => {
      if (event.newState === 'closed') { setOpen(false); if (restoreFocus.current) input.current?.focus({ preventScroll: true }) }
    }}>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label="上个月" disabled={!canPrevious} onClick={() => browseMonth(previousMonth.slice(0, 8))} className="date-picker-icon"><ChevronLeft className="h-4 w-4" /></button>
        <div className="flex min-w-0 items-center gap-1">
          <label className="text-sm"><span className="sr-only">年份</span><select aria-label="年份" value={String(year)} onChange={event => browseMonth(event.target.value.padStart(4, '0') + month.slice(4, 8))} className="date-picker-select">{years.map(item => <option key={item} value={String(item)}>{item} 年</option>)}</select></label>
          <label className="text-sm"><span className="sr-only">月份</span><select ref={monthSelect} aria-label="月份" value={String(monthNumber)} onChange={event => browseMonth(month.slice(0, 5) + event.target.value.padStart(2, '0') + '-')} className="date-picker-select">{Array.from({ length: 12 }, (_, index) => index + 1).map(item => <option key={item} value={String(item)} disabled={!!min && `${year}-${String(item).padStart(2, '0')}` < min.slice(0, 7) || !!max && `${year}-${String(item).padStart(2, '0')}` > max.slice(0, 7)}>{item} 月</option>)}</select></label>
        </div>
        <button type="button" aria-label="下个月" disabled={!canNext} onClick={() => browseMonth(nextMonth.slice(0, 8))} className="date-picker-icon"><ChevronRight className="h-4 w-4" /></button>
      </div>
      <p id={monthID} aria-live="polite" className="sr-only">{year}年{monthNumber}月</p>
      <div role="grid" aria-labelledby={monthID} className="mt-2">
        <div role="row" className="grid grid-cols-7">{weekdays.map(day => <span key={day} role="columnheader" className="flex h-8 items-center justify-center text-xs text-theme-secondary">{day}</span>)}</div>
        {Array.from({ length: 6 }, (_, row) => <div key={row} role="row" className="grid grid-cols-7">{monthCalendarDays(month).slice(row * 7, row * 7 + 7).map(day => {
          const selected = day === value, inMonth = day.slice(0, 7) === month.slice(0, 7), isToday = day === today
          return <span key={day} role="gridcell" aria-selected={selected} className="flex justify-center"><button type="button" data-calendar-day={day} aria-label={calendarLabel(day)} aria-current={isToday ? 'date' : undefined} disabled={!allowed(day)} tabIndex={day === activeDay ? 0 : -1} onFocus={() => setActiveDay(day)} onKeyDown={event => dayKey(event, day)} onClick={() => choose(day)} className={cn('date-picker-day relative min-h-11 w-full rounded-lg text-sm tabular-nums', selected ? 'bg-[var(--accent-primary)] font-semibold text-[var(--on-accent)]' : inMonth ? 'text-theme-primary hover:bg-[var(--accent-soft)]' : 'text-theme-secondary hover:bg-[var(--surface-subtle)]', isToday && !selected && 'font-semibold ring-1 ring-inset ring-[var(--accent-primary)]/50')}>
            {Number(day.slice(-2))}{isToday && <span aria-hidden="true" className={cn('absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full', selected ? 'bg-[var(--on-accent)]' : 'bg-[var(--accent-primary)]')} />}
          </button></span>
        })}</div>)}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--card-border)] pt-2">
        {!required && <button type="button" onClick={() => choose('')} className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm text-theme-secondary hover:bg-[var(--surface-subtle)]"><X className="h-3.5 w-3.5" />清空日期</button>}
        <span className="text-xs text-theme-secondary">北京时间</span>
        <button type="button" disabled={!allowed(today)} onClick={() => choose(today)} className="min-h-11 rounded-lg px-3 text-sm font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-40">今天</button>
      </div>
    </div>, document.body)}
  </span>
}
