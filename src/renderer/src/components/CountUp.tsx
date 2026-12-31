import { useEffect, useRef, useState } from 'react'

/** Counts to `value` once; shows it at once when motion is reduced. */
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value)
  const from = useRef(0)
  useEffect(() => {
    const start = from.current
    from.current = value
    if (start === value || document.documentElement.classList.contains('reduced-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value)
      return
    }
    let frame = 0
    const began = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, now - began) / 900)
      setShown(Math.round(start + (value - start) * (1 - (1 - p) ** 4)))
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <>{shown}</>
}
