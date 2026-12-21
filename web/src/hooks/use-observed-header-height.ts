import { useEffect, useState, type RefObject } from 'react'

export function useObservedHeaderHeight(headerRef: RefObject<HTMLElement | null>) {
  const [height, setHeight] = useState(0)

  useEffect(() => {
    const header = headerRef.current
    if (!header) return

    const measure = () => {
      const nextHeight = Math.ceil(header.getBoundingClientRect().height)
      setHeight((currentHeight) => currentHeight === nextHeight ? currentHeight : nextHeight)
    }

    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }

    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [headerRef])

  return height
}