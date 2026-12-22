import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

const param = 'cluster'
// Marks a history entry this page pushed, so closing can step back over it.
const openedHere = { clusterDrawer: true }

/**
 * Which cluster's drawer is open, kept in the URL as `?cluster=<id>` so it can
 * be linked to. Opening adds a history entry, so Back closes the drawer, and
 * closing goes back rather than leaving a second copy of the list behind. A
 * drawer that was linked to has no list to go back to; it drops the parameter.
 */
export function useClusterDrawer() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { state } = useLocation()
  const openId = searchParams.get(param) ?? ''
  const pushed = Boolean((state as typeof openedHere | null)?.clusterDrawer)

  // Going back is not immediate, and a second Escape must not go back twice.
  const closing = useRef(false)
  useEffect(() => {
    closing.current = false
  }, [openId])

  const linkTo = useCallback(
    (id: string) => {
      const next = new URLSearchParams(searchParams)
      next.set(param, id)
      return { search: `?${next}` }
    },
    [searchParams],
  )

  function open(id: string) {
    void navigate(linkTo(id), { state: openedHere })
  }

  function close() {
    if (closing.current) return
    closing.current = true
    if (pushed) {
      void navigate(-1)
      return
    }
    const next = new URLSearchParams(searchParams)
    next.delete(param)
    void navigate({ search: next.size ? `?${next}` : '' }, { replace: true })
  }

  return { openId, linkTo, linkState: openedHere, open, close }
}
