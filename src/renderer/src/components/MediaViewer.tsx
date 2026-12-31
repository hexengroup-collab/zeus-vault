import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Download, FileText, IdCard, Images, ScanFace } from 'lucide-react'
import { Modal } from './Modal'
import { CopyButton } from './CopyButton'
import { call, zeus } from '@/lib/api'
import { handOff } from '@/lib/handoff'
import { useAsync } from '@/lib/useAsync'

export interface MediaItem {
  id: string
  kind: 'image' | 'attachment'
  name: string
  mime: string
  dataUrl: string
}

/** Full view of a dossier's images and documents, with a way onward from each one. */
export function MediaViewer({ items, activeId, onSelect, onClose }: { items: MediaItem[]; activeId: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  const navigate = useNavigate()
  const bodyRef = useRef<HTMLDivElement>(null)
  const index = items.findIndex((i) => i.id === activeId)
  const item = items[index]
  const isImage = !!item?.mime.startsWith('image/')
  const { data: ocr } = useAsync(async () => (item?.kind === 'attachment' && isImage ? call(zeus.photos.docText(item.id)) : null), [item?.id])

  useEffect(() => {
    if (item) bodyRef.current?.focus()
  }, [item])

  if (!item) return null
  const step = (by: number) => onSelect(items[(index + by + items.length) % items.length].id)
  const send = (path: string) => {
    handOff({ name: item.name, dataUrl: item.dataUrl })
    navigate(path)
  }

  return (
    <Modal open onClose={onClose} title={item.name} subtitle={`${item.kind === 'image' ? 'Image' : 'Document'} ${index + 1} of ${items.length}`} width="max-w-4xl">
      <div
        ref={bodyRef}
        tabIndex={-1}
        className="!outline-none"
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') step(-1)
          if (e.key === 'ArrowRight') step(1)
        }}
      >
        <div className="flex items-center gap-2">
          <button className="vault-btn vault-btn-ghost !px-2 !py-6" disabled={items.length < 2} onClick={() => step(-1)} aria-label="Previous"><ChevronLeft size={18} /></button>
          <div className="flex min-h-48 min-w-0 flex-1 items-center justify-center bg-black/30">
            {isImage ? (
              <img src={item.dataUrl} alt={item.name} className="max-h-[56vh] max-w-full object-contain" />
            ) : (
              <div className="flex flex-col items-center gap-2 py-12 text-vault-muted">
                <FileText size={32} strokeWidth={1.2} />
                <span className="font-mono text-[10px] uppercase tracking-[0.16em]">No preview for this file type</span>
              </div>
            )}
          </div>
          <button className="vault-btn vault-btn-ghost !px-2 !py-6" disabled={items.length < 2} onClick={() => step(1)} aria-label="Next"><ChevronRight size={18} /></button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {isImage && (
            <>
              <button className="vault-btn" onClick={() => send('/search?mode=photos')}><Images size={12} /> Find similar</button>
              <button className="vault-btn" onClick={() => send('/person-finder')}><ScanFace size={12} /> Find these faces</button>
              <button className="vault-btn" onClick={() => send('/id-scan')}><IdCard size={12} /> Read as ID</button>
            </>
          )}
          <a className="vault-btn" href={item.dataUrl} download={item.name}><Download size={12} /> Download</a>
        </div>

        {ocr && ocr.status !== 'none' && (
          <div className="mt-4 border-t border-vault-border-soft pt-3">
            <div className="flex items-center justify-between">
              <span className="micro-label">Text in this document</span>
              {ocr.text.trim() && <CopyButton value={ocr.text.trim()} />}
            </div>
            <pre className="vault-scroll mt-2 max-h-40 select-text overflow-y-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-vault-text2">
              {ocr.status === 'done' ? ocr.text.trim() || 'No readable text found.' : ocr.status === 'failed' ? 'This document could not be read.' : 'Reading… reopen in a moment.'}
            </pre>
          </div>
        )}
      </div>
    </Modal>
  )
}
