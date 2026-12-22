import { useEffect, useRef } from 'react'

/**
 * Starts each page at its top with keyboard focus inside it. A client-side
 * navigation otherwise leaves both where the last page had them, so a screen
 * reader says nothing and Tab continues from a link that may be gone.
 *
 * `routeId` identifies the page, not the URL: a change of query string or of
 * application keeps the reader where they are.
 */
export function useRouteFocus(routeId: string) {
  const mainRef = useRef<HTMLElement>(null)
  const previous = useRef(routeId)
  useEffect(() => {
    if (previous.current === routeId) return
    previous.current = routeId
    const main = mainRef.current
    // A page that focused a field of its own has made a better choice.
    if (!main || main.contains(document.activeElement)) return
    main.focus({ preventScroll: true })
    document.documentElement.scrollTop = 0
  }, [routeId])
  return mainRef
}
