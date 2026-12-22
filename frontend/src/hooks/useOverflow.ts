import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Whether an element's content is larger than the element. Used to decide what
 * to offer (a scroll region's focus stop, a "show more" button), never to size
 * the element itself: that would change the measurement.
 */
export function useOverflow(ref: RefObject<HTMLElement | null>, axis: 'x' | 'y') {
  const [overflowing, setOverflowing] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () =>
      setOverflowing(
        axis === 'x'
          ? element.scrollWidth > element.clientWidth + 1
          : element.scrollHeight > element.clientHeight + 1,
      )
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    // The frame can keep its size while what is inside it grows.
    for (const child of element.children) observer.observe(child)
    return () => observer.disconnect()
  }, [ref, axis])
  return overflowing
}
