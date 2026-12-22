import type { ReactNode } from 'react'
import { CloseIcon } from '../icons'
import { Button } from './Button'
import { DialogClose, DialogDescription, DialogTitle } from './Dialog'

type HeaderProps = {
  title: ReactNode
  /** A line of context under the title, e.g. "prod, us-east-1". */
  kicker?: ReactNode
  /** Rendered as the dialog's accessible description. */
  description?: ReactNode
  /** No longer drawn: the title and the confirm button carry the weight. */
  icon?: ReactNode
  /** Extra controls on the right, before the close button. */
  actions?: ReactNode
  /** Names the close button; omit it to render no close button. */
  closeLabel?: string
  className?: string
  /** Extra class on the heading, e.g. `mono truncate` for a resource name. */
  titleClassName?: string
  /** Full title on hover, for when the heading truncates. */
  titleTooltip?: string
}

/**
 * The top of every dialog: title (always wired to Radix, which requires one),
 * optional subtitle and description, and an optional close button.
 */
export function DialogHeader({
  title,
  kicker,
  description,
  actions,
  closeLabel,
  className = '',
  titleClassName,
  titleTooltip,
}: HeaderProps) {
  return (
    <header className={`dialog-header ${className}`.trim()}>
      <div className="dialog-title-group">
        <DialogTitle asChild>
          <h2 className={titleClassName} title={titleTooltip}>
            {title}
          </h2>
        </DialogTitle>
        {kicker && <p className="dialog-subtitle">{kicker}</p>}
        {description && (
          <DialogDescription asChild>
            <p className="dialog-description">{description}</p>
          </DialogDescription>
        )}
      </div>
      {(actions || closeLabel) && (
        <div className="dialog-header-actions">
          {actions}
          {closeLabel && (
            <DialogClose asChild>
              <Button variant="ghost" size="sm" iconOnly aria-label={closeLabel}>
                <CloseIcon />
              </Button>
            </DialogClose>
          )}
        </div>
      )}
    </header>
  )
}

export function DialogBody({
  className = '',
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return <div className={`dialog-body ${className}`.trim()}>{children}</div>
}

/** Buttons on the right; `note` sits on the left for context such as a count. */
export function DialogFooter({
  note,
  className = '',
  children,
}: {
  note?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <footer className={`dialog-footer ${className}`.trim()}>
      {note && <span className="dialog-footer-note">{note}</span>}
      {children}
    </footer>
  )
}
