import type { CSSProperties, ReactNode } from 'react'
import './SplitLayout.css'

type Props = {
  main: ReactNode
  side: ReactNode
  /** Width of the side column in pixels. */
  sideWidth?: number
}

/** Two columns of the sheet with one rule between them; `main` first when stacked. */
export function SplitLayout({ main, side, sideWidth = 400 }: Props) {
  return (
    <div className="split-layout" style={{ '--side-width': `${sideWidth}px` } as CSSProperties}>
      <div className="split-layout-main">{main}</div>
      <div className="split-layout-side">{side}</div>
    </div>
  )
}
