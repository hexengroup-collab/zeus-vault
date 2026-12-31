const BEAT = 'h70l8-10 8 10h34l7 6 9-46 11 58 8-18h45l10-12 11 12h79'

/** The dashboard's living background: the seal keeps turning and the signal line keeps running. */
export function VaultCore() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      <div className="zv-trace-box">
        <svg className="zv-trace" viewBox="0 0 1200 74" preserveAspectRatio="none" fill="none">
          <path d={`M0 52${BEAT}${BEAT}${BEAT}${BEAT}`} stroke="#E34B64" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
      <svg className="zv-core" viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="48" stroke="#fff" strokeOpacity=".1" strokeWidth=".4" strokeDasharray=".6 2" />
        <g className="zv-spin">
          <circle cx="50" cy="50" r="42" stroke="#fff" strokeOpacity=".28" strokeWidth="1" strokeDasharray="80 7.96" />
          <circle cx="92" cy="50" r="1.3" fill="#E34B64" />
        </g>
        <g className="zv-spin-back">
          <circle cx="50" cy="50" r="32" stroke="#fff" strokeOpacity=".2" strokeWidth="2.2" strokeDasharray="44 6.27" />
          <circle cx="50" cy="18" r="1.1" fill="#F2F2F0" />
        </g>
        <g className="zv-spin"><circle cx="50" cy="50" r="22" stroke="#E34B64" strokeOpacity=".5" strokeWidth=".7" strokeDasharray="18 5.04" /></g>
        <path className="zv-charge" style={{ animationDuration: '4s' }} d="M54 33 43 52h6.4L46 67l11-20h-6z" fill="#E34B64" />
      </svg>
    </div>
  )
}
