import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { StatusMark } from '../ui/StatusMark'
import { ChartTable } from './ChartTable'
import {
  colorVar,
  formatCount,
  formatPercent,
  percentOf,
  runningTotals,
  statusToneOf,
  type ChartColor,
} from './chart-utils'
import './charts.css'

export type StackedBarSegment = {
  id: string
  label: string
  value: number
  /** A status tone, when the colour means good or bad. */
  tone?: ChartColor
  /** A categorical slot, when it only tells segments apart. */
  color?: ChartColor
  /** Makes the legend entry a link to the filtered view. */
  href?: string
  icon?: ReactNode
}

type Props = {
  segments: StackedBarSegment[]
  label: string
  /** The legend doubles as the accessible data; without it a hidden table stands in. */
  legend?: boolean
  formatValue?: (value: number) => string
  size?: 'sm' | 'md'
  /** Draws healthy segments pale, so only trouble is filled in. The legend keeps the full mark. */
  quietOk?: boolean
  /**
   * Just the bar, hidden from assistive tech: for a stat tile whose text
   * already states the numbers, where a table inside a link would be noise.
   */
  decorative?: boolean
}

/**
 * One whole split into parts, e.g. targets by health. The legend names only
 * what is there: a list of zeros is something to read past.
 */
export function StackedBar({
  segments,
  label,
  legend = true,
  formatValue = formatCount,
  size = 'md',
  quietOk = false,
  decorative = false,
}: Props) {
  const [active, setActive] = useState<string | null>(null)
  const clean = segments.map((segment) => ({
    ...segment,
    value: Number.isFinite(segment.value) && segment.value > 0 ? segment.value : 0,
  }))
  const fill = (segment: StackedBarSegment) => {
    const color = segment.color ?? segment.tone
    return quietOk && color === 'ok' ? 'var(--ok-border)' : colorVar(color)
  }
  const total = clean.reduce((sum, segment) => sum + segment.value, 0)

  const nonEmpty = clean.filter((segment) => segment.value > 0)
  const shares = nonEmpty.map((segment) => percentOf(segment.value, total))
  const starts = runningTotals(shares)
  const drawn = nonEmpty.map((segment, index) => ({
    ...segment,
    share: shares[index],
    middle: starts[index] + shares[index] / 2,
  }))
  const hovered = drawn.find((segment) => segment.id === active)

  if (decorative) {
    return (
      <span className={`stacked-bar stacked-bar--${size}`} aria-hidden="true">
        <span className="stacked-bar-track">
          {drawn.map((segment) => (
            <span
              key={segment.id}
              className="stacked-bar-segment"
              style={{
                flexGrow: segment.value,
                background: fill(segment),
              }}
            />
          ))}
        </span>
      </span>
    )
  }

  return (
    <figure className={`stacked-bar stacked-bar--${size}`} aria-label={label}>
      <div className="stacked-bar-plot">
        <div className="stacked-bar-track" aria-hidden="true">
          {drawn.map((segment) => (
            <span
              key={segment.id}
              className={
                segment.id === active ? 'stacked-bar-segment is-active' : 'stacked-bar-segment'
              }
              style={{
                flexGrow: segment.value,
                background: fill(segment),
              }}
              onPointerEnter={() => setActive(segment.id)}
              onPointerLeave={() => setActive(null)}
            />
          ))}
        </div>
        {hovered && (
          <div
            className="chart-tooltip chart-tooltip--above"
            style={{ left: `${hovered.middle}%` }}
            aria-hidden="true"
          >
            <strong>{formatValue(hovered.value)}</strong>
            <span>
              {hovered.label} · {formatPercent(hovered.share)}
            </span>
          </div>
        )}
      </div>
      {legend ? (
        <ul className="chart-legend">
          {drawn.length === 0 && <li className="chart-legend-none">None</li>}
          {drawn.map((segment) => {
            const tone = statusToneOf(segment.color ?? segment.tone)
            const body = (
              <>
                {tone ? (
                  <StatusMark tone={tone} size={10} />
                ) : (
                  <span
                    className="chart-swatch"
                    style={{ background: colorVar(segment.color) }}
                    aria-hidden="true"
                  />
                )}
                {segment.icon && (
                  <span className="chart-legend-icon" aria-hidden="true">
                    {segment.icon}
                  </span>
                )}
                <span className="chart-legend-label">{segment.label}</span>
                <span className="chart-legend-value">{formatValue(segment.value)}</span>
              </>
            )
            const highlight = {
              onPointerEnter: () => setActive(segment.id),
              onPointerLeave: () => setActive(null),
              onFocus: () => setActive(segment.id),
              onBlur: () => setActive(null),
            }
            return (
              <li key={segment.id}>
                {segment.href ? (
                  <Link className="chart-legend-item" to={segment.href} {...highlight}>
                    {body}
                  </Link>
                ) : (
                  <span className="chart-legend-item" {...highlight}>
                    {body}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <ChartTable
          caption={label}
          headers={['Segment', 'Value', 'Share']}
          rows={clean.map((segment) => [
            segment.label,
            formatValue(segment.value),
            formatPercent(percentOf(segment.value, total)),
          ])}
        />
      )}
    </figure>
  )
}
