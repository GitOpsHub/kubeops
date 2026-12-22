import { useRef, type ReactNode } from 'react'
import './Tooltip.css'

type Props = {
  content: ReactNode
  /** `top-end` lines the tip's right edge up with the anchor's, for marks at a right edge. */
  side?: 'right' | 'top' | 'top-end' | 'bottom'
  /** Lets a caller switch the tooltip off, e.g. while the label is visible. */
  disabled?: boolean
  children: ReactNode
}

const edge = 8

/**
 * A hover-and-focus hint drawn in CSS. It is decorative: the wrapped control
 * must already carry its own accessible name, so the tooltip repeats rather
 * than replaces it and stays out of the accessibility tree.
 */
export function Tooltip({ content, side = 'top', disabled = false, children }: Props) {
  const tipRef = useRef<HTMLSpanElement>(null)
  if (disabled) return <>{children}</>

  // CSS shows the tip; this only slides one that would leave the window back
  // inside it, before the browser paints it.
  const keepInView = () => {
    const tip = tipRef.current
    if (!tip) return
    tip.style.setProperty('--tip-shift', '0px')
    const { left, right } = tip.getBoundingClientRect()
    const overflow = right - (document.documentElement.clientWidth - edge)
    const shift = overflow > 0 ? -overflow : left < edge ? edge - left : 0
    tip.style.setProperty('--tip-shift', `${Math.round(shift)}px`)
  }

  return (
    <span
      className={`tooltip-anchor tooltip-anchor--${side}`}
      onPointerEnter={keepInView}
      onFocus={keepInView}
    >
      {children}
      <span className="tooltip" aria-hidden="true" ref={tipRef}>
        {content}
      </span>
    </span>
  )
}
