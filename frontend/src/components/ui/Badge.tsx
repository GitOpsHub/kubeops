import type { ReactNode } from 'react'
import './Badge.css'

/** An identifier in running text: an environment, a region, a source ID. */
export function Tag({
  children,
  mono = false,
  count = false,
  title,
}: {
  children: ReactNode
  mono?: boolean
  /** A number that belongs to the label beside it; the only boxed form. */
  count?: boolean
  title?: string
}) {
  return (
    <span className={`tag${mono ? ' tag--mono' : ''}${count ? ' tag--count' : ''}`} title={title}>
      {children}
    </span>
  )
}
