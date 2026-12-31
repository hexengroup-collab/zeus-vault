import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, BadgeCheck, IdCard, Plus, UserPlus } from 'lucide-react'
import { call, zeus } from '@/lib/api'
import { captureIdFace } from '@/lib/facefinder'
import { takeHandoff } from '@/lib/handoff'
import { readFileAsDataUrl } from '@/lib/images'
import { Avatar } from '@/components/Avatar'
import { ScanBeam, ScanLoader } from '@/components/ScanLoader'
import { useSession } from '@/stores/session'
import { toastError, toastOk } from '@/stores/toast'
import { ID_SAME_PERSON } from '@shared/types'
import type { IdFieldKey, IdMatch, IdScanResult, ProfileDetail } from '@shared/types'

const FIELDS: [IdFieldKey, string][] = [
  ['fullName', 'Full name'], ['dob', 'Date of birth'], ['gender', 'Sex'], ['nationality', 'Nationality'], ['documentNumber', 'Document number'],
  ['issueDate', 'Issue date'], ['expiryDate', 'Expiry date'], ['street', 'Address'], ['city', 'City'], ['state', 'State'], ['postalCode', 'Postal code'], ['country', 'Country'],
]
const TYPES: Record<IdScanResult['type'], string> = { passport: 'Passport', driver_license: 'Driver licence', id_card: 'ID card', unknown: 'ID document' }
const CONFIDENCE = {
  certain: { text: 'Verified', tone: 'text-vault-green' },
  inferred: { text: 'Read', tone: 'text-vault-text2' },
  uncertain: { text: 'Check', tone: 'text-vault-amber' },
}
/** Who the person is only changes when the user ticks it; a misread name must not rename a dossier. */
const IDENTITY: IdFieldKey[] = ['fullName', 'dob']

type IdImage = { name: string; dataUrl: string }
type Face = { image: number; desc: number[]; avatar: string }

function currentValue(p: ProfileDetail, key: IdFieldKey, type: IdScanResult['type']): string {
  const custom = (suffix: string) => p.custom.fields.find((f) => f.label === `${TYPES[type]} ${suffix}`)?.value ?? ''
  switch (key) {
    case 'fullName': case 'dob': case 'gender': case 'nationality': return p.basic[key]
    case 'street': case 'postalCode': return p.address[key]
    case 'city': case 'state': case 'country': return p.address[key] || p.basic[key]
    case 'documentNumber': return custom('number')
    case 'issueDate': return custom('issue date')
    case 'expiryDate': return custom('expiry date')
  }
}

export function IdScan() {
  const navigate = useNavigate()
  const { user } = useSession()
  const inputRef = useRef<HTMLInputElement>(null)
  const run = useRef(0)
  const [images, setImages] = useState<IdImage[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<IdScanResult | null>(null)
  const [matches, setMatches] = useState<IdMatch[]>([])
  const [values, setValues] = useState<Partial<Record<IdFieldKey, string>>>({})
  const [use, setUse] = useState<Partial<Record<IdFieldKey, boolean>>>({})
  const [face, setFace] = useState<Face | null>(null)
  const [useAvatar, setUseAvatar] = useState(true)
  const [target, setTarget] = useState<ProfileDetail | null>(null)
  const readOnly = user?.role === 'readonly'

  /** Blanks are filled and newer details replace old ones, unless the text was hard to read. */
  const choose = (profile: ProfileDetail | null, scan: IdScanResult, vals: typeof values) => {
    setTarget(profile)
    setUseAvatar(!profile?.avatar)
    setUse(Object.fromEntries(FIELDS.map(([k]) => [k, !!vals[k] && (!profile || !currentValue(profile, k, scan.type) || (!IDENTITY.includes(k) && scan.fields.find((f) => f.key === k)?.confidence !== 'uncertain'))])))
  }

  const scan = async (list: IdImage[]) => {
    const id = ++run.current
    setImages(list)
    setBusy(true)
    setResult(null)
    setFace(null)
    setTarget(null)
    try {
      const r = await call(zeus.photos.idScan({ images: list.map((i) => i.dataUrl) }))
      let found: Face | null = null
      for (const [i, img] of list.entries()) {
        if (found) break
        const f: Omit<Face, 'image'> | null = await captureIdFace(img.dataUrl, r.angles[i]).catch(() => null)
        if (f) found = { image: i, ...f }
      }
      const ranked = await call(zeus.photos.idMatch({ fields: r.fields, desc: found?.desc }))
      const vals = Object.fromEntries(r.fields.map((f) => [f.key, f.value]))
      const best = ranked[0]
      const profile = best && best.score >= ID_SAME_PERSON ? await call(zeus.profiles.get(best.profileId)) : null
      if (id !== run.current) return
      setFace(found)
      setValues(vals)
      setMatches(ranked)
      setResult(r)
      choose(profile, r, vals)
    } catch (e) {
      if (id === run.current) toastError('Scan failed', e instanceof Error ? e.message : undefined)
    } finally {
      if (id === run.current) setBusy(false)
    }
  }

  useEffect(() => {
    const image = takeHandoff()
    if (image) void scan([image])
    return () => {
      run.current++
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onFiles = async (files: FileList | null | undefined, add: boolean) => {
    const picked = [...(files ?? [])].filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type))
    if (!picked.length) {
      if (files?.length) toastError('Unsupported file', 'Use a JPG, PNG or WebP image.')
      return
    }
    try {
      const read = await Promise.all(picked.slice(0, 2).map(async (f) => ({ name: f.name, dataUrl: await readFileAsDataUrl(f) })))
      void scan([...(add ? images : []), ...read].slice(0, 2))
    } catch (e) {
      toastError('Could not read the file', e instanceof Error ? e.message : undefined)
    }
  }
  const browse = (add: boolean) => {
    if (!inputRef.current) return
    inputRef.current.dataset.add = add ? '1' : ''
    inputRef.current.click()
  }

  const pick = async (profileId: string | null) => {
    if (!result) return
    try {
      choose(profileId ? await call(zeus.profiles.get(profileId)) : null, result, values)
    } catch (e) {
      toastError('Could not open the dossier', e instanceof Error ? e.message : undefined)
    }
  }

  const save = async () => {
    if (!result) return
    setSaving(true)
    try {
      const r = await call(zeus.photos.idApply({
        profileId: target?.id ?? null,
        type: result.type,
        fields: FIELDS.filter(([k]) => use[k] && values[k]?.trim()).map(([key]) => ({ key, value: values[key]!.trim() })),
        images,
        face: face ? { image: face.image, desc: face.desc } : null,
        avatar: face && useAvatar ? face.avatar : null,
        separate: !target && matches.some((m) => m.score >= ID_SAME_PERSON),
      }))
      toastOk(r.created ? 'Dossier created' : `${r.name} updated`, `${r.matched ? `Already on file (${r.matched.join(', ').toLowerCase()}), so no second dossier was made. ` : ''}${r.created ? '' : `${r.changes} field(s) changed. `}The scan${face ? ' and face reference are' : ' is'} attached.`)
      navigate(`/profiles/${r.profileId}`)
    } catch (e) {
      toastError('Could not save', e instanceof Error ? e.message : undefined)
    } finally {
      setSaving(false)
    }
  }

  const count = FIELDS.filter(([k]) => use[k] && values[k]?.trim()).length
  const nameMissing = !target && !(use.fullName && (values.fullName?.trim().length ?? 0) >= 2)

  return (
    <div className="mx-auto max-w-6xl p-6 [color-scheme:dark]">
      <div className="micro-label flex items-center gap-2"><IdCard size={11} className="text-vault-red" /> Reads on this device only</div>
      <h1 className="mt-1 font-condensed text-4xl font-bold leading-none tracking-tight text-vault-text">SCAN ID</h1>
      <p className="mt-2 max-w-2xl text-[12px] leading-relaxed text-vault-text2">Reads the face, name, address and every other field from a passport, licence or ID card, then finds the dossier it belongs to.</p>
      <input ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { void onFiles(e.target.files, e.target.dataset.add === '1'); e.target.value = '' }} />

      <div className="mt-5 grid gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-4">
          <button
            type="button"
            className="vault-panel relative flex min-h-44 w-full flex-col overflow-hidden items-center justify-center gap-2 !border-dashed !border-white/15 p-4 text-center transition-colors hover:!border-vault-red/50"
            onClick={() => browse(false)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); void onFiles(e.dataTransfer.files, false) }}
          >
            {images.length ? images.map((i, n) => <img key={n} src={i.dataUrl} alt={n ? 'Back of the document' : 'Front of the document'} className="max-h-52 max-w-full object-contain" />) : (
              <>
                <IdCard size={26} strokeWidth={1.3} className="text-vault-muted" />
                <span className="text-[12px] text-vault-text">Drop an ID here, or click to choose</span>
                <span className="text-[11px] text-vault-muted">Front and back can be added together</span>
              </>
            )}
            {busy && images.length > 0 && <ScanBeam />}
          </button>
          {images.length === 1 && !busy && <button className="vault-btn w-full justify-center" onClick={() => browse(true)}><Plus size={12} /> Add the back</button>}
          {result && (
            <div className="vault-panel flex items-center gap-3 p-3">
              <Avatar src={face?.avatar} name={values.fullName || '?'} size={64} className="!rounded-[3px]" />
              <div className="min-w-0 text-[12px]">
                <div className="text-vault-text">{face ? 'Face found' : 'No face found'}</div>
                {face && !readOnly && (
                  <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-vault-text2">
                    <input type="checkbox" checked={useAvatar} onChange={(e) => setUseAvatar(e.target.checked)} className="accent-[#E34B64]" />
                    Use as profile photo
                  </label>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-8">
          {busy && <div className="vault-panel flex min-h-44 items-center justify-center py-8"><ScanLoader steps={['Finding the card', 'Reading the text', 'Finding the face', 'Looking for a match']} /></div>}
          {!busy && !result && <div className="vault-panel flex min-h-44 items-center justify-center px-6 text-center text-[12px] text-vault-muted">The fields and any matching dossiers appear here for review. Nothing is saved until you confirm.</div>}
          {result && (
            <div className="space-y-4">
              <section className="vault-panel p-4">
                <h2 className="micro-label">Who is this?</h2>
                <div className="mt-3 space-y-1.5" role="radiogroup" aria-label="Dossier for this document">
                  {matches.map((m) => (
                    <div key={m.profileId} className={`flex items-center gap-3 border px-3 py-2 transition-colors ${target?.id === m.profileId ? 'border-vault-red/60 bg-vault-red/[0.06]' : 'border-white/[0.07] hover:border-white/20'}`}>
                      <button role="radio" aria-checked={target?.id === m.profileId} className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => void pick(m.profileId)}>
                        <Avatar src={m.avatar} name={m.name} size={34} />
                        <span className="min-w-0">
                          <span className="block truncate text-[12.5px] text-vault-text">{m.name} <span className="font-mono text-[10px] text-vault-muted">{m.code}</span></span>
                          <span className="block text-[11px] text-vault-text2">{m.reasons.join(' · ')}</span>
                        </span>
                      </button>
                      <button className="vault-btn vault-btn-ghost !px-2" onClick={() => navigate(`/profiles/${m.profileId}`)} aria-label={`Open ${m.name}`}><ArrowRight size={13} /></button>
                    </div>
                  ))}
                  {matches[0]?.score !== 100 && (
                  <button role="radio" aria-checked={!target} className={`flex w-full items-center gap-3 border px-3 py-2.5 text-left text-[12.5px] transition-colors ${!target ? 'border-vault-red/60 bg-vault-red/[0.06] text-vault-text' : 'border-white/[0.07] text-vault-text2 hover:border-white/20'}`} onClick={() => void pick(null)}>
                    <UserPlus size={15} /> {matches.length ? 'Someone else: create a new dossier' : 'No match found: create a new dossier'}
                  </button>
                  )}
                </div>
              </section>

              <section className="vault-panel p-4">
                <div className="flex items-center justify-between">
                  <h2 className="micro-label">{TYPES[result.type]}</h2>
                  {result.mrzVerified && <span className="flex items-center gap-1.5 text-[11px] text-vault-green" title="The check digits in the machine-readable zone agree"><BadgeCheck size={13} /> Check digits agree</span>}
                </div>
                {!result.fields.length && <p className="mt-3 text-[12px] text-vault-amber">No fields could be read. Try a sharper, straight-on photo, or type them in below.</p>}
                <div className="mt-3 divide-y divide-white/[0.05]">
                  {FIELDS.map(([key, label]) => {
                    const field = result.fields.find((f) => f.key === key)
                    const old = target ? currentValue(target, key, result.type) : ''
                    const value = values[key] ?? ''
                    const differs = !!old && !!value && old.trim().toLowerCase() !== value.trim().toLowerCase()
                    return (
                      <div key={key} className="flex items-start gap-3 py-2">
                        <input type="checkbox" aria-label={`Save ${label}`} disabled={!value} checked={!!use[key] && !!value} onChange={(e) => setUse((u) => ({ ...u, [key]: e.target.checked }))} className="mt-2.5 accent-[#E34B64]" />
                        <label htmlFor={`id-${key}`} className="mt-2 w-32 shrink-0 text-[11.5px] text-vault-text2">{label}</label>
                        <div className="min-w-0 flex-1">
                          <input id={`id-${key}`} className="vault-input h-8 w-full px-2 text-[12px]" value={value} onChange={(e) => { const v = e.target.value; setValues((s) => ({ ...s, [key]: v })); setUse((u) => ({ ...u, [key]: !!v })) }} />
                          {differs && <div className="mt-1 text-[11px] text-vault-amber">On file: {old}{use[key] ? ' (will be replaced)' : ''}</div>}
                        </div>
                        <span className={`mt-2 w-14 shrink-0 text-right text-[10.5px] ${field ? CONFIDENCE[field.confidence].tone : 'text-vault-muted'}`}>{field ? CONFIDENCE[field.confidence].text : ''}</span>
                      </div>
                    )
                  })}
                </div>
              </section>

              {!readOnly && (
                <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-vault-border-soft bg-[#0C0E11] py-3">
                  <span className="text-[11.5px] text-vault-text2">{nameMissing ? 'A name is needed to create a dossier.' : `${count} field(s), ${images.length} image(s)${face ? ' and the face' : ''} will be saved.`}</span>
                  <button className="vault-btn vault-btn-primary" disabled={saving || nameMissing} onClick={() => void save()}>{saving ? 'Saving…' : target ? 'Update dossier' : 'Create dossier'}</button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
