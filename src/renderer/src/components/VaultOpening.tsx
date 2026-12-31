import { useEffect, useState } from 'react'

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduced-motion')

/** Plays once after signing in or unlocking: the seal turns, the doors part. It never blocks the page behind it. */
export function VaultOpening() {
  const [shown, setShown] = useState(() => !reduced())
  useEffect(() => {
    const t = setTimeout(() => setShown(false), 1150)
    return () => clearTimeout(t)
  }, [])
  if (!shown) return null
  return (
    <div className="zv-open" aria-hidden="true">
      <i /><i />
      <svg viewBox="0 0 100 100" fill="none">
        <g className="zv-open-ring"><circle cx="50" cy="50" r="44" stroke="#F2F2F0" strokeWidth="4" strokeDasharray="84 8.15" /></g>
        <g className="zv-open-ring zv-open-back"><circle cx="50" cy="50" r="31" stroke="#8D929B" strokeWidth="3" strokeDasharray="42 6.7" /></g>
        <path d="M58 17 38 54h12l-7 29 21-38H52z" fill="#E34B64" />
      </svg>
    </div>
  )
}
