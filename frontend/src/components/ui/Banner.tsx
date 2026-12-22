import type { ReactNode } from 'react'
import type { Tone as StatusTone } from '../../lib/status'
import { StatusMark } from './StatusMark'
import './Banner.css'

type Tone = 'error' | 'warn' | 'info' | 'success'

// Plain information has no status, so it gets no mark and no hue: blue is kept
// for work in flight.
const statusTones: Record<Tone, StatusTone | undefined> = {
  error: 'err',
  warn: 'warn',
  info: undefined,
  success: 'ok',
}

type Props = {
  tone?: Tone
  title: ReactNode
  children?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  onDismiss?: () => void
  className?: string
}

/**
 * Inline feedback. Errors announce as alerts; everything else is a polite
 * status, so a success message never interrupts a screen reader mid-sentence.
 */
export function Banner({
  tone = 'info',
  title,
  children,
  onRetry,
  retryLabel = 'Try again',
  onDismiss,
  className = '',
}: Props) {
  const status = statusTones[tone]
  return (
    <div
      className={`banner banner--${tone} ${className}`.trim()}
      role={tone === 'error' ? 'alert' : 'status'}
      data-tone={status}
    >
      {status && (
        <span className="banner-icon" aria-hidden="true">
          <StatusMark tone={status} size={14} />
        </span>
      )}
      <div className="banner-copy">
        <strong>{title}</strong>
        {children && <span>{children}</span>}
      </div>
      {(onRetry || onDismiss) && (
        <div className="banner-actions">
          {onRetry && (
            <button type="button" className="link-button" onClick={onRetry}>
              {retryLabel}
            </button>
          )}
          {onDismiss && (
            <button type="button" className="link-button" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  )
}
