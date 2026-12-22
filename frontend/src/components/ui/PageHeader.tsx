import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronLeftIcon } from '../icons'
import './PageHeader.css'

type Props = {
  title: ReactNode
  /**
   * What the page has to say, larger than its title, e.g. "2 sources need
   * attention". The title then steps back to a small label above it.
   */
  lead?: ReactNode
  /** Only for an instruction; a line that restates the title is noise. */
  description?: ReactNode
  actions?: ReactNode
  /** A small line of context under the copy, e.g. a refresh indicator. */
  meta?: ReactNode
  back?: { to: string; label: string }
  /** Lets a page point `aria-labelledby` at its heading. */
  id?: string
  leading?: ReactNode
}

export function PageHeader({ title, lead, description, actions, meta, back, id, leading }: Props) {
  return (
    <header className="page-header">
      {back && (
        <Link className="page-back" to={back.to}>
          <ChevronLeftIcon aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="page-header-row">
        <div className="page-header-identity">
          {leading}
          <div className="page-header-copy">
            <h1 id={id} className={lead ? 'page-title--quiet' : undefined}>
              {title}
            </h1>
            {lead && <p className="page-lead">{lead}</p>}
            {description && <p className="page-description">{description}</p>}
            {meta && <div className="page-meta">{meta}</div>}
          </div>
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </header>
  )
}
