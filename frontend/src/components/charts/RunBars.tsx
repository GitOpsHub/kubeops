import { useState } from 'react'
import type { SyncRunDay } from '../../api/overview'
import { ChartTable } from './ChartTable'
import { formatCount } from './chart-utils'
import './charts.css'

type Props = {
  /** Oldest first. */
  days: SyncRunDay[]
  /** Height of the bars' area in pixels. */
  height?: number
}

const label = 'Sync runs per day'
// Room above the tallest bar for the count of failures.
const countHeight = 18

const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})

function dayLabel(date: string) {
  const at = new Date(`${date}T00:00:00Z`)
  return Number.isNaN(at.getTime()) ? date : dayFormat.format(at)
}

/**
 * Discovery runs per day. Successes are ink, because a run that worked is not
 * news; failures sit on top in the error colour with their number printed. A
 * day without runs is a gap.
 */
export function RunBars({ days, height = 120 }: Props) {
  const [active, setActive] = useState<number | null>(null)
  const highest = Math.max(0, ...days.map((day) => day.succeeded + day.failed))

  if (highest === 0) {
    return (
      <figure className="run-bars" aria-label={label}>
        <div className="time-series-empty" style={{ height }}>
          No sync runs in this period
        </div>
      </figure>
    )
  }

  // One failure among hundreds of runs still has to be visible.
  const scaled = (value: number) =>
    value > 0 ? Math.max(3, Math.round((value / highest) * (height - countHeight))) : 0

  return (
    <figure className="run-bars" aria-label={label}>
      <div className="run-bars-plot" style={{ height }} aria-hidden="true">
        {days.map((day, index) => (
          <div
            key={day.date}
            className={index === active ? 'run-bars-day is-active' : 'run-bars-day'}
            onPointerEnter={() => setActive(index)}
            onPointerLeave={() => setActive(null)}
          >
            {day.failed > 0 && <span className="run-bars-count">{formatCount(day.failed)}</span>}
            {day.succeeded + day.failed > 0 && (
              <span className="run-bars-bar">
                {day.failed > 0 && (
                  <span className="run-bars-failed" style={{ height: scaled(day.failed) }} />
                )}
                {day.succeeded > 0 && (
                  <span className="run-bars-succeeded" style={{ height: scaled(day.succeeded) }} />
                )}
              </span>
            )}
          </div>
        ))}
        {active !== null && (
          <div
            className="chart-tooltip"
            // Held off the ends, where a centred tooltip would leave the chart.
            style={{
              left: `${Math.min(88, Math.max(12, ((active + 0.5) / days.length) * 100))}%`,
            }}
          >
            <span className="chart-tooltip-title">{dayLabel(days[active].date)}</span>
            <span className="chart-tooltip-row">
              <strong>{formatCount(days[active].succeeded)}</strong> succeeded
            </span>
            <span className="chart-tooltip-row">
              <strong>{formatCount(days[active].failed)}</strong> failed
            </span>
          </div>
        )}
      </div>
      <div className="run-bars-axis" aria-hidden="true">
        <span>{dayLabel(days[0].date)}</span>
        {days.length > 1 && <span>{dayLabel(days[days.length - 1].date)}</span>}
      </div>
      <ChartTable
        caption={label}
        headers={['Date', 'Succeeded', 'Failed']}
        rows={days.map((day) => [
          dayLabel(day.date),
          formatCount(day.succeeded),
          formatCount(day.failed),
        ])}
      />
    </figure>
  )
}
