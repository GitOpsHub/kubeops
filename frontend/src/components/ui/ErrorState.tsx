import type { ReactNode } from 'react'
import { errorReason } from '../../lib/error-text'
import { Button } from './Button'
import { StatusMark } from './StatusMark'
import './EmptyState.css'

type Props = {
  title?: ReactNode
  /** What went wrong, usually the API's message. */
  message?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  compact?: boolean
  /** Makes the title a heading, for a failure that replaces the whole page. */
  titleAs?: 'h1' | 'h2' | 'h3'
}

/** Past this a message is provider detail rather than a sentence. */
const sentenceLength = 140

/**
 * The failure counterpart to `EmptyState`: said as an alert, with a way to
 * try again. Long provider errors show their reason and keep the rest behind
 * "Show details". For a failure that leaves stale content on screen, prefer a
 * `Banner` above that content instead.
 */
export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
  retryLabel = 'Try again',
  compact = false,
  titleAs,
}: Props) {
  const Title = titleAs ?? 'strong'
  const long = typeof message === 'string' && message.length > sentenceLength
  const reason = long ? errorReason(message) : message
  return (
    <div
      className={compact ? 'empty-state empty-state--compact' : 'empty-state'}
      data-tone="err"
      role="alert"
    >
      <Title className="empty-state-title">
        <StatusMark tone="err" size={14} />
        {title}
      </Title>
      {reason && (!long || reason !== message) && (
        <p className="empty-state-description">{reason}</p>
      )}
      {long && (
        <details className="empty-state-details">
          <summary>Show details</summary>
          <p>{message}</p>
        </details>
      )}
      {onRetry && (
        <div className="empty-state-action">
          <Button onClick={onRetry}>{retryLabel}</Button>
        </div>
      )}
    </div>
  )
}
