import { SkeletonRows } from './Skeleton'
import './LoadingState.css'

type Props = {
  /** Announced once; on screen only when no placeholder is drawn. */
  label?: string
  /** Placeholder shaped like what is coming: table rows, or nothing. */
  shape?: 'rows' | 'none'
  rows?: number
  columns?: number
}

/**
 * One loading treatment: a polite status, over skeletons shaped like the
 * content, so the layout does not jump when it arrives.
 */
export function LoadingState({ label = 'Loading…', shape = 'rows', rows = 6, columns = 5 }: Props) {
  return (
    <div className="loading-state" role="status">
      <span className={shape === 'none' ? 'loading-state-label' : 'sr-only'}>{label}</span>
      {shape === 'rows' && <SkeletonRows rows={rows} columns={columns} />}
    </div>
  )
}
