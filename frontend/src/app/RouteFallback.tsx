import { Skeleton, SkeletonRows } from '../components/ui/Skeleton'

/**
 * Shown while a lazily loaded page's code arrives, shaped like a page header
 * over rows so the layout barely moves when the page lands. No live-region
 * role (hence not `LoadingState`): the page announces its own loading state
 * once it mounts, and two competing status regions would talk over each other.
 */
export function RouteFallback() {
  return (
    <div className="page page--sheet" aria-busy="true">
      <span className="sr-only">Loading page…</span>
      <div className="page-header" aria-hidden="true">
        <Skeleton width={180} height={26} />
      </div>
      <div className="route-fallback-rows" aria-hidden="true">
        <SkeletonRows rows={6} />
      </div>
    </div>
  )
}
