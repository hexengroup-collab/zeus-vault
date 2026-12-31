import { useEffect } from 'react'
import { useLocation, useOutlet } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { TopBar } from './TopBar'
import { StatusBar } from './StatusBar'
import { Toasts } from './Toasts'
import { VaultOpening } from './VaultOpening'
import { call, zeus } from '@/lib/api'
import { applyAppearance } from '@/lib/appearance'

const SECTION_TITLES: Record<string, string> = {
  '/overview': 'Overview',
  '/profiles': 'All Profiles',
  '/b2b': 'B2B Contacts',
  '/profiles/new': 'Create Profile',
  '/search': 'Global Search',
  '/person-finder': 'Person Finder',
  '/id-scan': 'Scan ID',
  '/categories': 'Categories',
  '/countries': 'Countries',
  '/favorites': 'Favorites',
  '/archived': 'Archived Profiles',
  '/activity': 'Activity Logs',
  '/users': 'User Management',
  '/settings': 'Settings',
  '/account': 'My Account',
  '/import': 'Import Wizard',
  '/export': 'Export Center',
  '/backups': 'Backup & Restore',
  '/security': 'Security Center',
  '/about': 'About',
}

export function Shell() {
  const outlet = useOutlet()
  const location = useLocation()
  const base = '/' + (location.pathname.split('/')[1] ?? '')
  const section = SECTION_TITLES[base] ?? (base === '/profiles' ? 'Dossier' : 'Zeus Vault')

  useEffect(() => {
    call(zeus.settings.get()).then(applyAppearance).catch(() => void 0)
  }, [])

  useEffect(() => {
    const el = document.getElementById('vault-content')
    el?.scrollTo({ top: 0 })
  }, [location.pathname])

  // Only real input counts as activity; pages that refresh on their own must not keep the vault open.
  useEffect(() => {
    let last = 0
    const onInput = () => {
      const now = Date.now()
      if (now - last < 15_000) return
      last = now
      void zeus.session.touch()
    }
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const
    for (const name of events) window.addEventListener(name, onInput, { passive: true, capture: true })
    return () => {
      for (const name of events) window.removeEventListener(name, onInput, { capture: true })
    }
  }, [])

  // Panels light up softly under the pointer.
  useEffect(() => {
    let frame = 0
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (document.documentElement.classList.contains('reduced-motion')) return
        const panel = (e.target as Element | null)?.closest?.('.vault-panel') as HTMLElement | null
        if (!panel) return
        const box = panel.getBoundingClientRect()
        panel.style.setProperty('--mx', `${e.clientX - box.left}px`)
        panel.style.setProperty('--my', `${e.clientY - box.top}px`)
      })
    }
    const onLeave = (e: PointerEvent) => {
      const panel = (e.target as Element | null)?.closest?.('.vault-panel') as HTMLElement | null
      if (panel && !panel.contains(e.relatedTarget as Node | null)) {
        panel.style.removeProperty('--mx')
        panel.style.removeProperty('--my')
      }
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerout', onLeave, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerout', onLeave)
    }
  }, [])

  return (
    <div className="vault-stage relative flex h-full w-full overflow-hidden">
      <div className="vault-grain" />
      <div className="zv-ambient" aria-hidden="true" />
      <Sidebar />
      <div className="relative z-[1] flex min-w-0 flex-1 flex-col">
        <TopBar section={section.toUpperCase()} />
        <main id="vault-content" className="vault-scroll min-h-0 flex-1 overflow-y-auto">
          <div key={location.pathname} className="zv-page h-full">{outlet}</div>
        </main>
        <StatusBar />
      </div>
      <Toasts />
      <VaultOpening />
    </div>
  )
}
