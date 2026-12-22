import type { Tone } from '../../lib/status'
import './StatusMark.css'

/**
 * The shape a status is drawn as, in a 12-unit box. Shape carries the meaning
 * as much as hue does, so the five states stay five different things in
 * greyscale, in forced colours, and to colour-blind readers.
 *
 * In-flight work is always the open ring, in whatever tone it has.
 */
export function MarkShape({ tone, inFlight = false }: { tone: Tone; inFlight?: boolean }) {
  if (inFlight || tone === 'info') {
    return (
      <circle
        className="mark-ring"
        cx="6"
        cy="6"
        r="4.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray="17 9.4"
      />
    )
  }
  if (tone === 'warn') return <path fill="currentColor" d="M6 1 11.5 11H.5Z" />
  if (tone === 'err') return <path fill="currentColor" d="M6 .2 11.8 6 6 11.8.2 6Z" />
  if (tone === 'ok') return <circle cx="6" cy="6" r="3.5" fill="currentColor" />
  return <circle cx="6" cy="6" r="4" fill="none" stroke="currentColor" strokeWidth="1.5" />
}

type Props = {
  tone: Tone
  size?: 10 | 12 | 14
  /** Real work under way: the ring turns. */
  inFlight?: boolean
  /** Only for a mark that stands alone; beside its word it is decoration. */
  label?: string
  className?: string
}

export function StatusMark({ tone, size = 12, inFlight = false, label, className = '' }: Props) {
  return (
    <svg
      className={`status-mark${inFlight ? ' is-in-flight' : ''} ${className}`.trim()}
      data-tone={tone}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <MarkShape tone={tone} inFlight={inFlight} />
    </svg>
  )
}
