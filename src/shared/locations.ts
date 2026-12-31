export const US_STATES: { name: string; abbr: string }[] = [
  { name: 'Alabama', abbr: 'AL' }, { name: 'Alaska', abbr: 'AK' }, { name: 'Arizona', abbr: 'AZ' },
  { name: 'Arkansas', abbr: 'AR' }, { name: 'California', abbr: 'CA' }, { name: 'Colorado', abbr: 'CO' },
  { name: 'Connecticut', abbr: 'CT' }, { name: 'Delaware', abbr: 'DE' }, { name: 'Florida', abbr: 'FL' },
  { name: 'Georgia', abbr: 'GA' }, { name: 'Hawaii', abbr: 'HI' }, { name: 'Idaho', abbr: 'ID' },
  { name: 'Illinois', abbr: 'IL' }, { name: 'Indiana', abbr: 'IN' }, { name: 'Iowa', abbr: 'IA' },
  { name: 'Kansas', abbr: 'KS' }, { name: 'Kentucky', abbr: 'KY' }, { name: 'Louisiana', abbr: 'LA' },
  { name: 'Maine', abbr: 'ME' }, { name: 'Maryland', abbr: 'MD' }, { name: 'Massachusetts', abbr: 'MA' },
  { name: 'Michigan', abbr: 'MI' }, { name: 'Minnesota', abbr: 'MN' }, { name: 'Mississippi', abbr: 'MS' },
  { name: 'Missouri', abbr: 'MO' }, { name: 'Montana', abbr: 'MT' }, { name: 'Nebraska', abbr: 'NE' },
  { name: 'Nevada', abbr: 'NV' }, { name: 'New Hampshire', abbr: 'NH' }, { name: 'New Jersey', abbr: 'NJ' },
  { name: 'New Mexico', abbr: 'NM' }, { name: 'New York', abbr: 'NY' }, { name: 'North Carolina', abbr: 'NC' },
  { name: 'North Dakota', abbr: 'ND' }, { name: 'Ohio', abbr: 'OH' }, { name: 'Oklahoma', abbr: 'OK' },
  { name: 'Oregon', abbr: 'OR' }, { name: 'Pennsylvania', abbr: 'PA' }, { name: 'Rhode Island', abbr: 'RI' },
  { name: 'South Carolina', abbr: 'SC' }, { name: 'South Dakota', abbr: 'SD' }, { name: 'Tennessee', abbr: 'TN' },
  { name: 'Texas', abbr: 'TX' }, { name: 'Utah', abbr: 'UT' }, { name: 'Vermont', abbr: 'VT' },
  { name: 'Virginia', abbr: 'VA' }, { name: 'Washington', abbr: 'WA' }, { name: 'West Virginia', abbr: 'WV' },
  { name: 'Wisconsin', abbr: 'WI' }, { name: 'Wyoming', abbr: 'WY' }, { name: 'District of Columbia', abbr: 'DC' },
]

export const CA_PROVINCES: { name: string; abbr: string }[] = [
  { name: 'Alberta', abbr: 'AB' }, { name: 'British Columbia', abbr: 'BC' }, { name: 'Manitoba', abbr: 'MB' },
  { name: 'New Brunswick', abbr: 'NB' }, { name: 'Newfoundland and Labrador', abbr: 'NL' }, { name: 'Nova Scotia', abbr: 'NS' },
  { name: 'Ontario', abbr: 'ON' }, { name: 'Prince Edward Island', abbr: 'PE' }, { name: 'Quebec', abbr: 'QC' }, { name: 'Saskatchewan', abbr: 'SK' },
]

export const REGIONS = [...US_STATES, ...CA_PROVINCES]

const WORD_ABBREVIATIONS = new Set(['IN', 'OR', 'ME', 'HI', 'OK', 'ID', 'LA', 'PA', 'MA', 'AL', 'DE', 'CO', 'OH', 'ON'])

export function findRegion(text: string): { name: string; abbr: string; index: number; length: number } | null {
  const lower = text.toLowerCase()
  let best: { name: string; abbr: string; index: number; length: number } | null = null
  for (const r of REGIONS) {
    const idx = lower.indexOf(r.name.toLowerCase())
    if (idx >= 0) {
      // word boundary check
      const before = idx === 0 ? ' ' : lower[idx - 1]
      const after = idx + r.name.length >= lower.length ? ' ' : lower[idx + r.name.length]
      if (!/[a-z]/i.test(before) && !/[a-z]/i.test(after)) {
        if (!best || r.name.length > best.length) best = { ...r, index: idx, length: r.name.length }
      }
      continue
    }
    for (const m of text.matchAll(new RegExp(`(?<![A-Za-z])${r.abbr}(?![A-Za-z])`, 'gi'))) {
      // "in", "or" and "me" are words first: read them as a state only in capitals, after a comma or on their own.
      const isWord = WORD_ABBREVIATIONS.has(r.abbr) && m[0] !== r.abbr && !/,\s*$/.test(text.slice(0, m.index)) && text.trim().length > r.abbr.length
      if (!isWord && (!best || r.abbr.length > best.length)) best = { ...r, index: m.index, length: r.abbr.length }
    }
  }
  return best
}
