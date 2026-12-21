'use client'

import { useId, useMemo, memo } from 'react'
import { cn, formatPercent } from '@/lib/utils'
import { useMarketTradingState } from '@/hooks/use-market-status'
import type { TimeSeriesPoint, FundEstimate, OfficialCloseInfo } from '@/hooks/use-fund-data'
import {
    ResponsiveContainer,
    ComposedChart,
    Area,
    XAxis,
    YAxis,
    Tooltip,
    ReferenceLine,
    ReferenceDot,
    CartesianGrid,
} from 'recharts'

// ====================
// Constants & Types
// ====================

// A-Share Trading Hours (in minutes from midnight)
const TRADING_TIMES = {
    MORNING_START: 9 * 60 + 30,   // 09:30
    MORNING_END: 11 * 60 + 30,    // 11:30
    AFTERNOON_START: 13 * 60,      // 13:00
    AFTERNOON_END: 15 * 60,        // 15:00
} as const

// Fixed X-Axis ticks for A-Share trading day
const beijingClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const X_AXIS_TICKS = ['09:30', '10:00', '10:30', '11:00', '11:30', '13:00', '13:30', '14:00', '14:30', '15:00']

interface ChartDataPoint {
    time: string        // Format: HH:mm
    timeMinutes: number // Minutes from midnight (for sorting)
    change: number | null
    nav: number | null
    isMorning?: boolean
    isAfternoon?: boolean
    officialCloseChange?: number | null
}

interface IntradayChartProps {
    timeSeries: TimeSeriesPoint[]
    estimate?: FundEstimate
    isLoading?: boolean
    error?: boolean
    isCallAuction?: boolean
    displayDate?: string
    isHistorical?: boolean
    session?: string
    officialClose?: OfficialCloseInfo
    siblingEstimateSource?: string
    estimateDisclosurePeriod?: string
    className?: string
}

// ====================
// Utility Functions
// ====================

/**
 * Format minutes to HH:mm string
 */
function formatMinutesToTime(minutes: number): string {
    const h = Math.floor(minutes / 60)
    const m = minutes % 60
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`
}

/**
 * Generate base chart data with all trading time slots (empty initially)
 * This ensures the X-axis always shows 09:30-15:00 regardless of data availability
 */
function generateEmptyTradingDayData(): ChartDataPoint[] {
    const slots: ChartDataPoint[] = []

    // Morning session: 09:30 - 11:30 (every 5 minutes)
    for (let min = TRADING_TIMES.MORNING_START; min <= TRADING_TIMES.MORNING_END; min += 5) {
        slots.push({
            time: formatMinutesToTime(min),
            timeMinutes: min,
            change: null,
            nav: null,
            isMorning: true,
        })
    }

    // Afternoon session: 13:00 - 15:00 (every 5 minutes)
    for (let min = TRADING_TIMES.AFTERNOON_START; min <= TRADING_TIMES.AFTERNOON_END; min += 5) {
        slots.push({
            time: formatMinutesToTime(min),
            timeMinutes: min,
            change: null,
            nav: null,
            isAfternoon: true,
        })
    }

    return slots
}

/**
 * Round minutes to nearest 5-minute slot
 * e.g., 09:51 -> 09:50, 09:53 -> 09:55
 */
function roundToNearestFiveMinutes(hours: number, minutes: number): string {
    const roundedMinutes = Math.round(minutes / 5) * 5
    const adjustedHours = roundedMinutes === 60 ? hours + 1 : hours
    const adjustedMinutes = roundedMinutes === 60 ? 0 : roundedMinutes
    return `${adjustedHours.toString().padStart(2, '0')}:${adjustedMinutes.toString().padStart(2, '0')}`
}

/**
 * Merge real data into the empty trading day template
 */
function mergeDataIntoTemplate(
    template: ChartDataPoint[],
    realData: TimeSeriesPoint[],
    officialClose?: OfficialCloseInfo
): ChartDataPoint[] {
    // Create a lookup map for real data by time slot (HH:mm format, rounded to 5 min)
    const dataMap = new Map<string, { change: number; nav: number }>()

    for (const point of realData) {
        const date = new Date(point.timestamp)
        if (!Number.isFinite(date.getTime()) || !Number.isFinite(parseFloat(point.change_percent))) continue
        const [hours, minutes] = beijingClock.format(date).split(':').map(Number)

        // Round to nearest 5-minute slot
        const timeSlot = roundToNearestFiveMinutes(hours, minutes)

        // Update with latest value for each slot (later data overwrites earlier)
        dataMap.set(timeSlot, {
            change: parseFloat(point.change_percent),
            nav: parseFloat(point.estimate_nav),
        })
    }

    // Fill in the template with real data where available
    return template.map(slot => {
        const realPoint = dataMap.get(slot.time)
        const officialCloseChange = slot.time === '15:00' && officialClose?.display_status === 'ready' && officialClose.daily_return
            ? parseFloat(officialClose.daily_return)
            : null
        if (realPoint) {
            return {
                ...slot,
                change: realPoint.change,
                nav: realPoint.nav,
                officialCloseChange,
            }
        }
        return {
            ...slot,
            officialCloseChange,
        }
    })
}

/**
 * Prepare chart data with separate fields for morning/afternoon sessions
 * This allows proper rendering in ComposedChart with gap during lunch break
 */
function prepareChartDataWithSessions(data: ChartDataPoint[]): ChartDataPoint[] {
    return data.map(d => ({
        ...d,
        // Split change into morning and afternoon fields
        morningChange: d.isMorning ? d.change : null,
        afternoonChange: d.isAfternoon ? d.change : null,
    }))
}

// ====================
// Chart Components
// ====================

interface PreparedChartDataPoint extends ChartDataPoint {
    morningChange: number | null
    afternoonChange: number | null
}

function OfficialCloseTooltip({
    active,
    payload,
    label,
}: {
    active?: boolean
    payload?: Array<{ value?: number; payload?: PreparedChartDataPoint }>
    label?: string
}) {
    if (!active || !payload || payload.length === 0) {
        return null
    }

    const point = payload[0]?.payload
    const estimateValue = point?.change
    const officialValue = point?.officialCloseChange

    return (
        <div
            style={{
                backgroundColor: 'var(--card-bg)',
                border: '1px solid var(--card-border)',
                borderRadius: '8px',
                color: 'var(--text-primary)',
            }}
            className="min-w-[180px] px-3 py-2 text-sm shadow-none"
        >
            <div className="mb-2 text-xs text-theme-muted">时间: {label}</div>
            {estimateValue !== null && estimateValue !== undefined && (
                <div className="flex items-center justify-between gap-4">
                    <span className="text-theme-secondary">预估涨跌幅</span>
                    <span className={estimateValue >= 0 ? 'text-up' : 'text-down'}>
                        {estimateValue >= 0 ? '+' : ''}{estimateValue.toFixed(2)}%
                    </span>
                </div>
            )}
            {label === '15:00' && officialValue !== null && officialValue !== undefined && (
                <div className="mt-2 flex items-center justify-between gap-4 rounded-lg border border-accent/20 bg-accent/10 px-2 py-1.5">
                    <span className="text-theme-secondary">官方真实涨跌</span>
                    <span className={officialValue >= 0 ? 'text-up' : 'text-down'}>
                        {officialValue >= 0 ? '+' : ''}{officialValue.toFixed(2)}%
                    </span>
                </div>
            )}
        </div>
    )
}

const ChartContent = memo(function ChartContent({
    chartData,
    isPositive,
    yDomain,
    officialClose,
}: {
    chartData: ChartDataPoint[]
    isPositive: boolean
    yDomain: [number, number]
    officialClose?: OfficialCloseInfo
}) {
    // Prepare data with separate morning/afternoon fields
    const preparedData = useMemo(
        () => prepareChartDataWithSessions(chartData) as PreparedChartDataPoint[],
        [chartData]
    )
    const gradientId = useId()
    const strokeColor = isPositive ? 'var(--accent-up, #f43f5e)' : 'var(--accent-down, #10b981)'

    return (
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 224 }}>
            <ComposedChart
                data={preparedData}
                margin={{ top: 10, right: 18, left: 0, bottom: 0 }}
            >
                <defs>
                    <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={strokeColor} stopOpacity={0.22} />
                        <stop offset="100%" stopColor={strokeColor} stopOpacity={0.02} />
                    </linearGradient>
                </defs>

                <CartesianGrid vertical={false} strokeDasharray="3 5" stroke="var(--card-border)" />

                {/* Fixed X-Axis: Always 09:30 - 15:00 */}
                <XAxis
                    dataKey="time"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                    ticks={X_AXIS_TICKS}
                    domain={['09:30', '15:00']}
                    type="category"
                    allowDuplicatedCategory={false}
                    interval={0}
                    tickFormatter={(value) => {
                        // Show only key ticks to avoid overlap
                        if (['09:30', '11:30', '15:00'].includes(value)) {
                            return value === '11:30' ? '11:30 / 13:00' : value
                        }
                        return ''
                    }}
                />

                <YAxis
                    domain={yDomain}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                    tickFormatter={(value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}%`}
                    width={50}
                />

                <ReferenceLine
                    y={0}
                    stroke="var(--text-muted)"
                    strokeDasharray="5 5"
                />

                <Tooltip
                    content={<OfficialCloseTooltip />}
                />

                {(['morningChange', 'afternoonChange'] as const).map(key => (
                    <Area
                        key={key}
                        type="linear"
                        dataKey={key}
                        stroke={strokeColor}
                        strokeWidth={2.2}
                        fill={'url(#' + gradientId + ')'}
                        dot={preparedData.filter(point => point[key] !== null).length === 1 ? { r: 3, fill: strokeColor } : false}
                        isAnimationActive={false}
                        connectNulls={false}
                        activeDot={{ r: 4, strokeWidth: 2, fill: 'var(--background)' }}
                    />
                ))}

                {officialClose?.display_status === 'ready' && officialClose.daily_return && (
                    <ReferenceDot
                        x="15:00"
                        y={parseFloat(officialClose.daily_return)}
                        r={6}
                        fill="var(--background)"
                        stroke="var(--accent-primary)"
                        strokeWidth={3}
                        ifOverflow="visible"
                    />
                )}
            </ComposedChart>
        </ResponsiveContainer>
    )
})

// ====================
// Main Component
// ====================

export function IntradayChart({
    timeSeries,
    estimate,
    isLoading,
    error,
    isCallAuction = false,
    displayDate,
    isHistorical = false,
    officialClose,
    siblingEstimateSource,
    estimateDisclosurePeriod,
    className
}: IntradayChartProps) {
    const { isTrading } = useMarketTradingState()

    // Generate chart data with fixed X-axis domain
    const { chartData, hasData } = useMemo(() => {
        // Start with empty trading day template
        const template = generateEmptyTradingDayData()

        // If we have real data, merge it in
        if (timeSeries.length > 0) {
            const merged = mergeDataIntoTemplate(template, timeSeries, officialClose)
            return { chartData: merged, hasData: merged.some(point => point.change !== null) }
        }

        return { chartData: mergeDataIntoTemplate(template, [], officialClose), hasData: false }
    }, [officialClose, timeSeries])

    // A historical series must use its own last point, not today’s estimate.
    const isPositive = useMemo(() => {
        if (!isHistorical && estimate && Number.isFinite(parseFloat(estimate.change_percent))) {
            return parseFloat(estimate.change_percent) >= 0
        }
        // Find the last non-null data point
        for (let i = chartData.length - 1; i >= 0; i--) {
            const changeVal = chartData[i].change
            if (changeVal !== null) {
                return changeVal >= 0
            }
        }
        return true
    }, [estimate, chartData, isHistorical])

    const changes = useMemo(() => chartData.flatMap(point => point.change === null ? [] : [point.change]), [chartData])
    const yDomain = useMemo((): [number, number] => {
        const official = chartData.at(-1)?.officialCloseChange
        const values = official != null && Number.isFinite(official) ? [...changes, official] : changes
        if (!values.length || values.every(change => change === 0)) {
            // No data: show symmetric default range
            return [-1, 1]
        }

        const minChange = Math.min(...values, 0)
        const maxChange = Math.max(...values, 0)

        // Add 20% padding and round to tenths
        return [
            Math.floor(minChange * 1.2 * 10) / 10,
            Math.ceil(maxChange * 1.2 * 10) / 10
        ]
    }, [changes, chartData])

    // Format display date for UI
    const formattedDate = useMemo(() => {
        if (!displayDate) return ''
        try {
            const date = new Date(`${displayDate}T12:00:00+08:00`)
            return date.toLocaleDateString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                weekday: 'short',
                timeZone: 'Asia/Shanghai',
            })
        } catch {
            return displayDate
        }
    }, [displayDate])

    return (
        <div className={cn('glass rounded-xl p-4 sm:p-6', className)}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-semibold text-theme-primary">分时走势</h3>
                    {isHistorical && (
                        <span className="px-2 py-0.5 text-xs rounded-full bg-warning/20 text-warning border border-warning/30">
                            上一交易日
                        </span>
                    )}
                    {displayDate && (
                        <span className="text-xs text-theme-muted">
                            {formattedDate}
                        </span>
                    )}
                    {officialClose?.display_status === 'ready' && officialClose.date && (
                        <span className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-xs text-accent">
                            官方收盘：{formatPercent(officialClose.daily_return).text}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2 text-xs text-theme-muted sm:justify-end">
                    {isCallAuction ? (
                        <span>集合竞价中</span>
                    ) : error ? (
                        <span className="text-warning">{hasData ? '更新失败，保留上次结果' : '暂不可用'}</span>
                    ) : hasData && isTrading && !isHistorical ? (
                        <>
                            <span className="inline-block w-2 h-2 rounded-full bg-[var(--accent-primary)]" />
                            <span>实时更新</span>
                        </>
                    ) : (
                        <span>{isHistorical ? '历史估值' : isTrading ? '等待数据' : '休市中'}</span>
                    )}
                </div>
            </div>

            {!isHistorical && !isCallAuction && siblingEstimateSource && (
                <p className="mb-3 text-xs leading-5 text-theme-secondary">
                    当前估值参考：{siblingEstimateSource}
                    {estimateDisclosurePeriod && ` · 披露报告期：${estimateDisclosurePeriod}`}
                </p>
            )}

            <div className="h-56 sm:h-64">
                {isCallAuction ? (
                    <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-[var(--card-border)] bg-[var(--input-bg)]/40 text-center">
                        <div>
                            <div className="text-lg font-semibold text-theme-primary">集合竞价中</div>
                            <div className="mt-2 text-sm text-theme-secondary">等待 09:30 开盘后更新分时走势图</div>
                        </div>
                    </div>
                ) : isLoading && !hasData ? (
                    <div className="h-full flex items-center justify-center">
                        <div className="skeleton w-full h-full rounded-lg" />
                    </div>
                ) : !hasData ? (
                    <div role="status" className="chart-empty grid h-full place-content-center rounded-lg px-4 text-center text-sm leading-6 text-theme-secondary">
                        {error ? '分时数据读取失败，请手动刷新。' : '暂无可绘制的分时估值'}
                    </div>
                ) : (
                    <ChartContent
                        chartData={chartData}
                        isPositive={isPositive}
                        yDomain={yDomain}
                        officialClose={officialClose}
                    />
                )}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs leading-5 text-theme-muted">
                {hasData && <div className="flex flex-wrap gap-x-4 tabular-nums text-theme-secondary">
                    <span>分时最高 {formatPercent(String(Math.max(...changes))).text}</span>
                    <span>分时最低 {formatPercent(String(Math.min(...changes))).text}</span>
                </div>}
                <span>北京时间 · 盘中估算仅供参考，以公布净值为准。</span>
            </div>
        </div>
    )
}
