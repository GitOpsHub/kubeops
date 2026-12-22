import { useRef, useState, type CSSProperties } from 'react'
import { useOverflow } from '../../hooks/useOverflow'
import { errorReason } from '../../lib/error-text'
import { CopyButton } from './CopyButton'
import './ErrorText.css'

type Props = {
  message: string
  /** Lines shown before the message is cut. */
  lines?: number
}

/**
 * A provider's error in a list: the reason first, cut to a couple of lines,
 * with the whole message one press away and copyable.
 *
 * Its buttons sit above a `.stretch-link`, so it can be used in a linked row.
 */
export function ErrorText({ message, lines = 2 }: Props) {
  const [open, setOpen] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  const overflowing = useOverflow(textRef, 'y')
  const reason = errorReason(message)
  const expandable = open || overflowing || reason !== message.trim()

  return (
    <div className="error-text">
      <p
        ref={textRef}
        className={open ? 'error-text-message' : 'error-text-message is-clamped'}
        style={{ '--lines': lines } as CSSProperties}
      >
        {open ? message : reason}
      </p>
      {expandable && (
        <span className="error-text-actions">
          <button
            type="button"
            className="link-button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Show less' : 'Show full message'}
          </button>
          {open && <CopyButton value={message} label="message" />}
        </span>
      )}
    </div>
  )
}
