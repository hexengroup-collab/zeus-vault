import { useEffect, useState } from 'react'

/** The emblem at work: two rings turn, a sweep passes, the bolt charges. Appears only when a wait is long enough to notice. */
export function ScanLoader({ steps, size = 92, className = '' }: { steps: string[]; size?: number; className?: string }) {
  const [step, setStep] = useState(0)
  const count = steps.length
  useEffect(() => {
    if (count < 2) return
    const t = setInterval(() => setStep((s) => Math.min(s + 1, count - 1)), 1100)
    return () => clearInterval(t)
  }, [count])
  return (
    <div role="status" className={`zv-loader flex flex-col items-center justify-center gap-4 ${className}`}>
      <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <circle cx="50" cy="50" r="47" stroke="#fff" strokeOpacity=".07" />
        <g className="zv-spin"><path d="M50 3a47 47 0 0 1 47 47" stroke="#E34B64" strokeWidth="1.6" strokeLinecap="round" /></g>
        <g className="zv-spin-back"><circle cx="50" cy="50" r="37" stroke="#fff" strokeOpacity=".4" strokeWidth="3" strokeDasharray="72 44.24" /></g>
        <g className="zv-spin"><circle cx="50" cy="50" r="25" stroke="#fff" strokeOpacity=".22" strokeWidth="2" strokeDasharray="30 9.27" /></g>
        <path className="zv-charge" d="M56 24 40 53h9.5L44 76l17-30h-9.5z" fill="#E34B64" />
      </svg>
      <div key={step} className="tick-in font-mono text-[10px] uppercase tracking-[0.32em] text-vault-text2">{steps[Math.min(step, count - 1)]}</div>
    </div>
  )
}

/** A beam that passes over a picture while it is being read. The parent must be positioned. */
export function ScanBeam() {
  return (
    <span className="zv-beam" aria-hidden="true">
      <i /><i /><i /><i />
    </span>
  )
}
