import { useId, type ReactNode } from 'react'
import './Section.css'

type Props = {
  title: ReactNode
  /** A short fact beside the title, e.g. "14 clusters". */
  meta?: ReactNode
  actions?: ReactNode
  id?: string
  /** Lets rows run to the sheet's edges; they pad themselves by `--inset`. */
  flush?: boolean
  /** Heading level; h2 on a page, h3 for a section inside another. */
  level?: 2 | 3
  className?: string
  children: ReactNode
}

/** A region of the sheet: a rule from edge to edge, a heading, and its content. */
export function Section({
  title,
  meta,
  actions,
  id,
  flush = false,
  level = 2,
  className = '',
  children,
}: Props) {
  const Heading = level === 2 ? 'h2' : 'h3'
  const titleId = useId()
  return (
    <section
      className={`section${flush ? ' section--flush' : ''} ${className}`.trim()}
      id={id}
      aria-labelledby={titleId}
    >
      <header className="section-header">
        <div className="section-heading">
          <Heading id={titleId}>{title}</Heading>
          {meta && <span className="section-meta">{meta}</span>}
        </div>
        {actions && <div className="section-actions">{actions}</div>}
      </header>
      <div className="section-body">{children}</div>
    </section>
  )
}
