import { useEffect, useRef, useState } from 'react'
import { rovingKeyDown } from '../lib/a11y'
import { ThemeSwitch } from './Appearance'
import './sidebar.css'

/**
 * Open/close behavior shared by the sidebar's menus: a click outside or Escape closes it (Escape returns focus to the
 * button), and opening it moves focus to the first control inside. `pick` closes the menu with focus back on the button
 * *before* running the action, so a dialog the action opens remembers the button, not a menu item that is about to vanish.
 */
function usePopover(): {
  open: boolean
  setOpen: (open: boolean) => void
  root: React.RefObject<HTMLDivElement | null>
  toggle: React.RefObject<HTMLButtonElement | null>
  pick: (action: () => void) => () => void
} {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[role=menuitem], [role=radio][aria-checked=true]')?.focus()
    const away = (e: MouseEvent): void => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false)
        toggle.current?.focus()
      }
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const pick = (action: () => void) => (): void => {
    toggle.current?.focus()
    setOpen(false)
    action()
  }
  return { open, setOpen, root, toggle, pick }
}

const Chevron = (): React.JSX.Element => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

const Gear = (): React.JSX.Element => (
  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
  </svg>
)

interface AddDataProps {
  busy: boolean
  onOpenFiles: () => void
  onOpenUrl: () => void
  onOpenDatabase: () => void
}

/** "Open data…" is the one-click path; the chevron beside it lists the other places data can come from. */
export function AddDataButton({ busy, onOpenFiles, onOpenUrl, onOpenDatabase }: AddDataProps): React.JSX.Element {
  const { open, setOpen, root, toggle, pick } = usePopover()
  return (
    <div className="split-btn" ref={root}>
      <button id="open-data" className="btn primary" onClick={onOpenFiles} disabled={busy}>
        {busy ? 'Loading…' : 'Open data…'}
      </button>
      <button ref={toggle} className="btn primary split-toggle" aria-haspopup="menu" aria-expanded={open} aria-label="Other ways to open data" title="Open from a web address or a database" disabled={busy} onClick={() => setOpen(!open)}>
        <Chevron />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Open data from" onKeyDown={(e) => (e.key === 'Tab' ? setOpen(false) : rovingKeyDown(e, '[role=menuitem]'))}>
          <button role="menuitem" className="menu-item" onClick={pick(onOpenUrl)}>
            Open from URL…
            <span className="muted small-text">A CSV, TSV, Parquet or JSON file on the web</span>
          </button>
          <button role="menuitem" className="menu-item" onClick={pick(onOpenDatabase)}>
            Open database…
            <span className="muted small-text">Tables from PostgreSQL or a SQLite file</span>
          </button>
        </div>
      )}
    </div>
  )
}

/** Theme and chart colors, out of the way at the bottom of the sidebar. */
export function SettingsMenu({ onChartColors }: { onChartColors: () => void }): React.JSX.Element {
  const { open, setOpen, root, toggle, pick } = usePopover()
  return (
    <div className="settings" ref={root}>
      <button ref={toggle} className="btn ghost small settings-toggle" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Gear /> Appearance
      </button>
      {open && (
        <div className="menu menu-up settings-panel" role="group" aria-label="Appearance">
          <span className="side-title">Theme</span>
          <ThemeSwitch />
          <button className="btn block" onClick={pick(onChartColors)}>
            Chart colors…
          </button>
        </div>
      )}
    </div>
  )
}
