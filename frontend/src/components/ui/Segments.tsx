import { useId, type ReactNode } from 'react'
import type { Tone } from '../../lib/status'
import { StatusMark } from './StatusMark'
import './Segments.css'

export type SegmentOption<T extends string> = {
  value: T
  label: ReactNode
  icon?: ReactNode
  /** Draws the status mark before the label. */
  tone?: Tone
  /** Printed after the label; leave it out until it is known. */
  count?: number
  /** Accessible name when the label alone is not enough, e.g. with a count. */
  ariaLabel?: string
  title?: string
  disabled?: boolean
}

type Props<T extends string> = {
  /** Names the group for assistive technology. */
  label: string
  options: SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  className?: string
}

/**
 * One choice from a few, drawn as a joined strip. Native radios underneath, so
 * the group is one tab stop and the arrow keys move within it.
 */
export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
  size = 'md',
  className = '',
}: Props<T>) {
  const name = useId()
  return (
    <div
      className={`segments segments--${size} ${className}`.trim()}
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={option.value === value ? 'segment is-active' : 'segment'}
          title={option.title}
          data-disabled={option.disabled || undefined}
        >
          {/* Laid over the segment rather than hidden, so it is what is
              clicked, focused, and measured. */}
          <input
            type="radio"
            className="segment-input"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={option.disabled}
            aria-label={option.ariaLabel}
            onChange={() => onChange(option.value)}
          />
          {option.tone && <StatusMark tone={option.tone} size={10} />}
          {option.icon}
          {option.label}
          {option.count !== undefined && (
            <>
              {' '}
              <span className="segment-count">{option.count}</span>
            </>
          )}
        </label>
      ))}
    </div>
  )
}
