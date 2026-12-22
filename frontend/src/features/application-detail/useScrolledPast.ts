import { useCallback, useState } from 'react'

/** Whether an element has scrolled off the top of the window. Attach `ref`. */
export function useScrolledPast() {
  const [past, setPast] = useState(false)
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) =>
      setPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, past }
}
