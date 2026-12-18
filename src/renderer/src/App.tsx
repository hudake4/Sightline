import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CalcField, CalcResult, ChartSpec, DatasetInfo, Insight, JoinDef, OpenResult, SheetChoice, WorkbookInfo } from '../../shared/types'
import type { CleaningStep, StepStatus } from '../../shared/cleaning'
import { canRefresh, cleaningIssues, filtersWithout, fitSpecToColumns, staleJoins, summarizeRefresh, type ChartUse } from '../../shared/refresh'
import { isUrlRef } from '../../shared/importUrl'
import { dbOriginOf } from '../../shared/database'
import { isFileSource, isUrlSource, sheetChoiceOf, type OpenedWorkspace, type Workspace } from '../../shared/workspace'
import { ChartColorsDialog } from './components/Appearance'
import { CommandPalette, type PaletteCommand } from './components/CommandPalette'
import { Icon } from './components/Icon'
import { AddDataButton, SettingsMenu } from './components/SidebarMenus'
import { DashboardView } from './components/DashboardView'
import { DataView } from './components/DataView'
import { ErrorBoundary } from './components/ErrorBoundary'
import { HistoryButtons } from './components/HistoryButtons'
import { ExploreView } from './components/ExploreView'
import { ImportProgress, useImportProgress } from './components/ImportProgress'
import { OpenUrlDialog } from './components/OpenUrlDialog'
import { OpenDatabaseDialog, type DbPrefill } from './components/OpenDatabaseDialog'
import { InsightsView } from './components/InsightsView'
import { JoinDialog } from './components/JoinDialog'
import { ProfileView } from './components/ProfileView'
import { SheetPicker } from './components/SheetPicker'
import { INITIAL_SQL, SqlView, type SqlState } from './components/SqlView'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { Toasts } from './components/Toasts'
import { UpdatePrompt } from './components/UpdatePrompt'
import { MissingFiles, WorkspaceBar } from './components/WorkspacePanel'
import { pruneSpec } from './lib/calcFields'
import { isTextBlock } from './lib/dashLayout'
import { withBusyNotice } from './lib/importGuard'
import { saveSharedFilters } from './lib/sharedFilterStorage'
import { focusField, focusShelf, requestFieldList, shelfTargets, whenReady, type ShelfTarget } from './lib/jump'
import { railedByDefault, readFlag, saveFlag, PREF, TINY_WINDOW } from './lib/layoutPrefs'
import { sharedKey } from './lib/sharedFilters'
import { shortcutOf, type ShortcutAction } from './lib/shortcuts'
import { withNote } from './lib/toasts'
import { defaultSpec, pinMatches, type Tab } from './lib/state'
import { useThemeSync } from './lib/theme'
import { decideUndoKey, hasOpenDialog, undoKeyOf } from './lib/undoKeys'
import { useUndoDoc } from './lib/useUndoDoc'
import { rovingKeyDown } from './lib/a11y'
import './components/history.css'
import './components/refresh.css'
import { adopt, clearLegacyPins, findWaiting, fromOpened, loadLegacyPins, mergeLegacyPins, pendingNote, refOf, samePath, snapshot, toWorkspace, type Unresolved } from './lib/workspaceState'

/** The Dashboard is last and set apart: it works without a dataset and collects what the other tabs make. */
const TABS: { id: Tab; label: string }[] = [
  { id: 'data', label: 'Data' },
  { id: 'profile', label: 'Profile' },
  { id: 'explore', label: 'Explore' },
  { id: 'insights', label: 'Insights' },
  { id: 'sql', label: 'SQL' },
  { id: 'dashboard', label: 'Dashboard' }
]
const NEEDS_DATA = 'Open data first'

// StrictMode runs effects twice in dev; launch files must only open once.
let launched = false

const NO_STEPS: CleaningStep[] = []
const NO_STATUS: StepStatus[] = []

/** A notice for the steps of `name` that could not be applied when they were restored, or null when all went well. */
function failedStepsNote(name: string, status: StepStatus[]): string | null {
  const failed = status.filter((s) => s.state === 'failed').length
  return failed > 0 ? `${name}: ${failed} cleaning step${failed === 1 ? '' : 's'} could not be applied. They stay in the Cleaning steps list on the Insights tab.` : null
}

export function App(): React.JSX.Element {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('explore')
  // The chart per dataset, the dashboard and its filters are one undoable document with a session-only history (#63).
  const doc = useUndoDoc()
  const { specs, pins, sharedFilters, setSpecsExternal, setPinsExternal, editSpec, editPins, editFilters, forgetDataset, reset: resetDoc } = doc
  /** Calculated field definitions per dataset id, in dependency order. */
  const [calcs, setCalcs] = useState<Record<string, CalcField[]>>({})
  /** Cleaning steps per dataset id (#65), in the order they apply, including those switched off or failed. Saved in the workspace. */
  const [cleaning, setCleaning] = useState<Record<string, CleaningStep[]>>({})
  /** What happened to each step the last time they were applied. Never saved: it is rebuilt whenever the steps are applied. */
  const [cleaningStatus, setCleaningStatus] = useState<Record<string, StepStatus[]>>({})
  const [errors, setErrors] = useState<string[]>([])
  const [notes, setNotes] = useState<string[]>([])
  /** Multi-sheet workbooks waiting for the user to choose sheets; the first one is shown. */
  const [workbooks, setWorkbooks] = useState<WorkbookInfo[]>([])
  const [busy, setBusyState] = useState(false)
  // One import at a time (importGuard.ts). The ref is read synchronously, so two entries in one tick cannot both pass.
  const busyRef = useRef(false)
  const urlRunning = useRef(false) // the Open from URL dialog is downloading (it has its own progress, not the sidebar panel)
  const setBusy = useCallback((b: boolean): void => {
    busyRef.current = b
    setBusyState(b)
  }, [])
  /** True, with a notice, when an import (or a refresh) is already running: the caller must not start another. */
  const importBlocked = useCallback((): boolean => {
    if (!busyRef.current && !urlRunning.current) return false
    setNotes((n) => withBusyNotice(n))
    return true
  }, [])
  const imports = useImportProgress(busy)
  const [dragging, setDragging] = useState(false)
  // Workspace: what the file on disk would contain, plus where it came from.
  const [unresolved, setUnresolved] = useState<Unresolved[]>([])
  const [base, setBase] = useState<Workspace | null>(null)
  const [wsFile, setWsFile] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const legacyIds = useRef<string[]>([])
  const [joining, setJoining] = useState(false)
  // The SQL tab (#60): the editor text and the latest result, kept here so they survive a change of tab. Session only.
  const [sql, setSql] = useState<SqlState>(INITIAL_SQL)
  const [openingUrl, setOpeningUrl] = useState(false)
  // The Open database dialog (#64): `{}` for a new connection, or the details a workspace remembered (never a password).
  const [openingDb, setOpeningDb] = useState<{ prefill?: DbPrefill } | null>(null)
  const [coloring, setColoring] = useState(false)
  const [showingShortcuts, setShowingShortcuts] = useState(false)
  // The command palette (Ctrl+K) or the jump to a field or shelf (Ctrl+J). `shelves` are read from the Explore page when the jump opens.
  const [palette, setPalette] = useState<{ mode: 'commands' } | { mode: 'jump'; shelves: ShelfTarget[] } | null>(null)
  // The sidebar can fold to an icon rail; the choice is remembered between runs. Until it is made, a very narrow window starts folded.
  const [railed, setRailed] = useState(() => railedByDefault(window.innerWidth, readFlag(PREF.sidebarRail)))
  const toggleRail = (): void => {
    setRailed(!railed)
    saveFlag(PREF.sidebarRail, !railed)
  }
  useEffect(() => {
    const wide = window.matchMedia(`(min-width: ${TINY_WINDOW}px)`)
    const follow = (): void => {
      if (readFlag(PREF.sidebarRail) === undefined) setRailed(!wide.matches)
    }
    wide.addEventListener('change', follow)
    return () => wide.removeEventListener('change', follow)
  }, [])
  /** Adds a short-lived note (a toast) without replacing the ones already showing. */
  const notify = useCallback((text: string): void => setNotes((n) => withNote(n, text)), [])
  // Refresh from disk (#50): which dataset is reloading, which one just finished, how often each was refreshed (the Data /
  // Profile / Insights views remount on a new count), and the columns the Explore chart lost, shown until it is edited.
  const [refreshing, setRefreshing] = useState<string | null>(null)
  const [refreshed, setRefreshed] = useState<string | null>(null)
  const [revisions, setRevisions] = useState<Record<string, number>>({})
  const [removed, setRemoved] = useState<Record<string, string[]>>({})
  useThemeSync()

  const active = datasets.find((d) => d.id === activeId) ?? null
  /** Datasets the workspace remembers but could not load, and the user has not dismissed. */
  const missingCount = unresolved.filter((u) => !u.skipped).length
  // The tab bar is one Tab stop: the current tab, or the first usable one while the current tab is unavailable (no data yet).
  const tabStop = TABS.find((t) => t.id === tab && (active || t.id === 'dashboard'))?.id ?? (active ? TABS[0] : TABS[TABS.length - 1]).id
  // The tab that is really showing. With no data the app sits on Explore (where it starts), but that tab is locked: nothing is
  // selected then, and the page is the welcome screen.
  const shownTab: Tab | null = active || tab === 'dashboard' ? tab : null

  useEffect(() => saveSharedFilters(sharedFilters), [sharedFilters])

  const workspace = useMemo(
    () => toWorkspace({ datasets, specs, calcs, cleaning, pins, unresolved, tab, activeId, base }),
    [datasets, specs, calcs, cleaning, pins, unresolved, tab, activeId, base]
  )
  const dirty = saved === null ? datasets.length + pins.length + unresolved.length > 0 : snapshot(workspace) !== saved
  // Handlers that run after an await read the latest values from here instead of a stale closure.
  const live = useRef({ unresolved, pins, base, workspace, wsFile, datasets, specs, sharedFilters, cleaning })
  live.current = { unresolved, pins, base, workspace, wsFile, datasets, specs, sharedFilters, cleaning }

  const receive = useCallback(async (res: OpenResult, target?: Unresolved): Promise<void> => {
    setErrors(res.errors)
    const warnings = res.datasets.flatMap((d) => (d.warnings ?? []).map((w) => `${d.name}: ${w}`))
    if (res.canceled) warnings.push(res.datasets.length > 0 ? 'Import canceled. The files loaded before it stay open; the rest were not loaded.' : 'Import canceled. Nothing was added.')
    setNotes(warnings)
    if (res.workbooks?.length) setWorkbooks((prev) => [...prev, ...res.workbooks!])
    if (res.datasets.length === 0) return
    // A file the workspace was waiting for takes over its saved chart and pins; anything else starts fresh.
    let { unresolved: waiting, pins: pinned, base: baseDoc } = live.current
    const before = waiting
    const fresh: Record<string, ChartSpec> = {}
    const restored: Record<string, CalcField[]> = {}
    const restoredSteps: Record<string, CleaningStep[]> = {}
    const restoredStatus: Record<string, StepStatus[]> = {}
    const loaded: DatasetInfo[] = []
    const adoptNotes: string[] = []
    for (let i = 0; i < res.datasets.length; i++) {
      let d = res.datasets[i]
      const entry = findWaiting(d, waiting, i === 0 ? target : undefined)?.entry
      // Cleaning steps come back before the calculated fields, which may read the cleaned columns. A step that no longer
      // applies is kept (and reported) so that saving the workspace does not lose it.
      const steps = entry?.cleaning
      if (steps?.length) {
        restoredSteps[d.id] = steps
        const r = await window.sightline.setCleaningSteps(d.id, steps, 'restore')
        if (r.ok) {
          d = r.dataset
          restoredStatus[d.id] = r.status
          const note = failedStepsNote(d.name, r.status)
          if (note) adoptNotes.push(note)
        } else adoptNotes.push(`${d.name}: cleaning steps could not be restored: ${r.error}`)
      }
      // The saved calculated fields come back first, so a chart that uses one is not cut down to the file's own columns.
      const fields = entry?.calculatedFields
      if (fields?.length) {
        const r = await window.sightline.setCalculatedFields(d.id, fields)
        if (r.ok) {
          d = r.dataset
          restored[d.id] = fields
        } else adoptNotes.push(`${d.name}: calculated field "${r.field}" could not be restored: ${r.error}`)
      }
      const a = adopt(d, waiting, pinned, baseDoc, defaultSpec, i === 0 ? target : undefined)
      fresh[d.id] = a.spec
      adoptNotes.push(...a.notes)
      ;({ unresolved: waiting, pins: pinned, base: baseDoc } = a)
      loaded.push(d)
    }
    setUnresolved(waiting)
    setPinsExternal(pinned)
    setBase(baseDoc)
    setNotes([...warnings, ...adoptNotes])
    setDatasets((prev) => [...prev, ...loaded])
    setCalcs((prev) => ({ ...prev, ...restored }))
    setCleaning((prev) => ({ ...prev, ...restoredSteps }))
    setCleaningStatus((prev) => ({ ...prev, ...restoredStatus }))
    setSpecsExternal((prev) => ({ ...prev, ...fresh }))
    setActiveId(loaded[loaded.length - 1].id)
    if (waiting === before) setTab('profile')
  }, [setPinsExternal, setSpecsExternal])

  /**
   * `receive` for a result that was already loaded elsewhere (a created join, a file fetched by the Open from URL dialog).
   * It can still await the main process (restoring calculated fields) and writes back pins it read before that, so undo
   * must stay off meanwhile like in every other import. When another import already holds the busy flag, that import
   * keeps it and clears it itself.
   */
  const receiveBusy = useCallback(
    async (res: OpenResult): Promise<void> => {
      const own = !busyRef.current
      if (own) setBusy(true)
      try {
        await receive(res)
      } finally {
        if (own) setBusy(false)
      }
    },
    [receive, setBusy]
  )

  const openDialog = useCallback(async () => {
    if (importBlocked()) return
    setBusy(true)
    try {
      await receive(await window.sightline.openDialog())
    } finally {
      setBusy(false)
    }
  }, [receive, importBlocked, setBusy])

  const openPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      setBusy(true)
      try {
        await receive(await window.sightline.openPaths(paths))
      } finally {
        setBusy(false)
      }
    },
    [receive, setBusy]
  )

  /** A file dropped on the window: ignored, with a notice, while an import is running. */
  const openDropped = (paths: string[]): void => {
    if (paths.length === 0 || importBlocked()) return
    void openPaths(paths)
  }

  const importSheets = async (book: WorkbookInfo, choices: SheetChoice[]): Promise<void> => {
    if (importBlocked()) return // the picker stays open
    setWorkbooks((w) => w.slice(1))
    setBusy(true)
    try {
      await receive(await window.sightline.openSheets(book.path, choices))
    } finally {
      setBusy(false)
    }
  }

  /** Replaces the whole session with an opened workspace (the main process already loaded its datasets). */
  const applyOpened = useCallback((opened: OpenedWorkspace) => {
    const { state, notes: opening } = fromOpened(opened, defaultSpec)
    const pending = state.unresolved.length
    live.current = { ...live.current, unresolved: state.unresolved, pins: state.pins, base: state.base } // for a file opened right after
    setDatasets(state.datasets)
    resetDoc({ specs: state.specs, pins: state.pins }) // a new document: nothing from before can be undone
    setCalcs(state.calcs)
    setCleaning(state.cleaning)
    // How each step fared while the workspace loaded (the steps themselves came back in `state.cleaning`).
    const status: Record<string, StepStatus[]> = {}
    for (const e of opened.entries) if (e.status === 'loaded' && e.dataset && e.cleaningStatus) status[e.dataset.id] = e.cleaningStatus
    setCleaningStatus(status)
    setUnresolved(state.unresolved)
    setBase(state.base)
    setActiveId(state.activeId)
    setTab(state.tab)
    setWsFile(opened.file)
    // A restored session was never saved to a file on purpose, so it counts as unsaved until the user saves it.
    setSaved(opened.restored ? null : snapshot(toWorkspace(state)))
    setErrors([])
    // `opening` already has one line for each step that could not be applied (fromOpened), so no summary is added here.
    setNotes(pending > 0 ? [pendingNote(state.unresolved), ...opening] : opening)
  }, [resetDoc])

  const openWorkspace = async (file?: string): Promise<void> => {
    if (importBlocked()) return // also the Ctrl+Shift+O shortcut, which the disabled button does not cover
    if (dirty && !window.confirm('Opening a workspace replaces what is open now. Unsaved changes will be lost.\n\nContinue?')) return
    setBusy(true)
    try {
      const res = await window.sightline.workspaceOpen(file)
      if (res.error) setErrors([res.error])
      if (!res.opened) return
      const old = datasets
      applyOpened(res.opened)
      for (const d of old) await window.sightline.closeDataset(d.id)
    } finally {
      setBusy(false)
    }
  }

  const saveWorkspace = async (saveAs: boolean): Promise<void> => {
    const ws = live.current.workspace
    const res = await window.sightline.workspaceSave(ws, live.current.wsFile, saveAs)
    if (res.error) setErrors([res.error])
    if (!res.file) return
    setWsFile(res.file)
    setSaved(snapshot(ws))
    setErrors([])
    notify(`Saved ${res.file.split(/[\\/]/).pop() ?? res.file}`)
  }

  /** Load a file that a missing dataset in the workspace should be reconnected to. */
  const reconnect = async (u: Unresolved): Promise<void> => {
    if (importBlocked()) return
    const path = await window.sightline.locateFile(refOf(u.entry))
    if (!path || importBlocked()) return
    setBusy(true)
    try {
      // An Excel source goes back to its own worksheet and the header row the workspace remembered; if the located
      // workbook has no such sheet it opens the normal way (the user may have pointed at a different file).
      const { source } = u.entry
      let res: OpenResult | null = null
      const choice = isFileSource(source) ? sheetChoiceOf(source) : null
      if (choice && /\.xls[xm]$/i.test(path)) {
        res = await window.sightline.openSheets(path, [choice])
        if (res.datasets.length === 0 && res.errors.some((e) => /has no sheet named/.test(e))) res = null
      }
      await receive(res ?? (await window.sightline.openPaths([path])), u)
    } finally {
      setBusy(false)
    }
  }

  /** A web address that was saved in the workspace but could not be downloaded: try it again. */
  const retryUrl = async (u: Unresolved): Promise<void> => {
    if (!isUrlSource(u.entry.source) || importBlocked()) return
    setBusy(true)
    try {
      await receive(await window.sightline.openUrl(u.entry.source.url), u)
    } finally {
      setBusy(false)
    }
  }

  /** A table of a database that a workspace remembers but could not read (offline, or this session has no password): connect again. */
  const connectDb = (u: Unresolved): void => {
    const origin = dbOriginOf(u.entry.source)
    if (!origin || importBlocked()) return
    setOpeningDb({ prefill: origin })
  }

  // Undo and redo (#63). They are paused while data loads: the loader writes back pins it read before an await.
  const [announced, setAnnounced] = useState({ text: '', n: 0 })
  const stepHistory = (kind: 'undo' | 'redo'): void => {
    if (busyRef.current) return
    const done = kind === 'undo' ? doc.undo() : doc.redo()
    if (!done) return
    const { where, label } = done
    // Show where the step was made: the dashboard, or the Explore chart of the dataset it belongs to.
    if (where.tab === 'dashboard') setTab('dashboard')
    else if (where.datasetId !== undefined && live.current.datasets.some((d) => d.id === where.datasetId)) {
      const id = where.datasetId
      setActiveId(id)
      setTab('explore')
      setRemoved(({ [id]: _stale, ...others }) => others)
    }
    setAnnounced((a) => ({ text: `${kind === 'undo' ? 'Undid' : 'Redid'} ${label}`, n: a.n + 1 }))
  }

  /** Opens the jump list (Ctrl+J): the fields of the open dataset and, when the Explore tab is showing, its shelves. */
  const openJump = (): void => setPalette({ mode: 'jump', shelves: tab === 'explore' ? shelfTargets(document) : [] })

  /** Takes keyboard focus to a field in the Explore field list (unfolding the list, and switching to the tab, first). */
  const jumpToField = (name: string): void => {
    requestFieldList()
    setTab('explore')
    whenReady(() => focusField(document, name))
  }

  /** Ctrl+1 … picks a tab, Ctrl+O opens data, Ctrl+K and Ctrl+J open the palette, Ctrl+/ lists the shortcuts (lib/shortcuts.ts). A tab that needs data is skipped without any. */
  const runShortcut = (a: ShortcutAction): void => {
    if (a.kind === 'help') setShowingShortcuts(true)
    else if (a.kind === 'open-data') void openDialog()
    else if (a.kind === 'palette') setPalette({ mode: 'commands' })
    else if (a.kind === 'jump') openJump()
    else {
      const target = TABS[a.index]
      if (target && (live.current.datasets.length > 0 || target.id === 'dashboard')) setTab(target.id)
    }
  }

  /** What Ctrl+K lists. Commands that cannot work right now (no data, nothing to undo) are left out, not greyed out. */
  const paletteCommands = (): PaletteCommand[] => {
    const hasData = datasets.length > 0
    const list: PaletteCommand[] = []
    TABS.forEach((t, i) => {
      if (hasData || t.id === 'dashboard') list.push({ id: `tab-${t.id}`, group: 'Go to', title: t.label, keys: `Ctrl+${i + 1}`, run: () => setTab(t.id) })
    })
    for (const d of datasets) {
      if (d.id !== activeId) list.push({ id: `dataset-${d.id}`, group: 'Dataset', title: d.name, keywords: 'switch open dataset', run: () => setActiveId(d.id) })
    }
    if (hasData) list.push({ id: 'jump', group: 'Go to', title: 'A field or shelf…', keywords: 'jump find column explore', keys: 'Ctrl+J', run: openJump })
    list.push(
      { id: 'open-data', title: 'Open data files…', keywords: 'import csv excel parquet json add', keys: 'Ctrl+O', run: () => void openDialog() },
      { id: 'open-url', title: 'Open data from a web address…', keywords: 'import url download', run: () => setOpeningUrl(true) },
      { id: 'open-db', title: 'Open a database table…', keywords: 'import sqlite postgres connection', run: () => setOpeningDb({}) },
      { id: 'open-workspace', title: 'Open a workspace…', keys: 'Ctrl+Shift+O', run: () => void openWorkspace() },
      { id: 'save-workspace', title: 'Save the workspace', keys: 'Ctrl+S', run: () => void saveWorkspace(false) },
      { id: 'save-workspace-as', title: 'Save the workspace as…', keys: 'Ctrl+Shift+S', run: () => void saveWorkspace(true) }
    )
    if (doc.canUndo) list.push({ id: 'undo', title: doc.undoLabel ? `Undo ${doc.undoLabel}` : 'Undo', keys: 'Ctrl+Z', run: () => stepHistory('undo') })
    if (doc.canRedo) list.push({ id: 'redo', title: doc.redoLabel ? `Redo ${doc.redoLabel}` : 'Redo', keys: 'Ctrl+Shift+Z', run: () => stepHistory('redo') })
    if (datasets.length >= 2) list.push({ id: 'join', title: 'Join datasets…', keywords: 'merge combine', run: () => setJoining(true) })
    if (active && canRefresh(active)) list.push({ id: 'refresh', title: `Refresh ${active.name}`, keywords: 'reload update disk', run: () => void refresh(active.id) })
    list.push(
      { id: 'sidebar', title: railed ? 'Expand the sidebar' : 'Collapse the sidebar', keywords: 'rail panel', run: toggleRail },
      { id: 'colors', title: 'Chart colors…', keywords: 'palette theme appearance settings', run: () => setColoring(true) },
      { id: 'shortcuts', title: 'Keyboard shortcuts', keywords: 'keys help', keys: 'Ctrl+/', run: () => setShowingShortcuts(true) }
    )
    return list
  }

  /** What Ctrl+J lists: the fields of the open dataset, then the shelves of the chart builder when it is showing. */
  const jumpCommands = (shelves: ShelfTarget[]): PaletteCommand[] => [
    ...(active?.columns ?? [])
      .filter((c) => !c.coded)
      .map((c): PaletteCommand => ({ id: `field-${c.name}`, group: 'Field', title: c.name, keywords: `${c.kind} ${c.type}`, run: () => jumpToField(c.name) })),
    ...shelves.map((s): PaletteCommand => ({ id: `shelf-${s.index}`, group: 'Shelf', title: s.label, run: () => whenReady(() => focusShelf(document, s.index)) }))
  ]

  const actions = useRef({ save: saveWorkspace, open: openWorkspace, history: stepHistory, shortcut: runShortcut })
  actions.current = { save: saveWorkspace, open: openWorkspace, history: stepHistory, shortcut: runShortcut }
  useEffect(() => {
    if (launched) return
    launched = true
    void (async () => {
      setBusy(true)
      try {
        // The last session (or a workspace passed on the command line) comes back first; data files passed on the
        // command line are then added on top, unless that session already has them.
        const paths = await window.sightline.launchPaths()
        const res = await window.sightline.workspaceStartup()
        if (res.error) setErrors([res.error])
        if (res.opened) applyOpened(res.opened)
        const have = res.opened?.entries.flatMap((e) => (e.dataset ? [e.dataset.path] : [])) ?? []
        await openPaths(paths.filter((p) => !have.some((h) => samePath(h, p))))
        // Pins used to live in localStorage; fold them into the workspace once (cleared after the first autosave).
        const legacy = loadLegacyPins()
        legacyIds.current = legacy.map((p) => p.id)
        if (legacy.length > 0) setPinsExternal((p) => mergeLegacyPins(p, legacy))
      } finally {
        setBusy(false)
        setReady(true)
      }
    })()
  }, [openPaths, applyOpened, setBusy, setPinsExternal])

  // Autosave the session so closing the app never loses work.
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => {
      window.sightline
        .sessionSave(workspace, wsFile)
        .then(() => {
          const ids = legacyIds.current
          if (ids.length > 0 && ids.every((id) => workspace.pins.some((p) => p.id === id))) {
            clearLegacyPins()
            legacyIds.current = []
          }
        })
        .catch(() => undefined)
    }, 700)
    return () => clearTimeout(timer)
  }, [ready, workspace, wsFile])

  useEffect(() => {
    const flush = (): void => {
      if (ready) void window.sightline.sessionSave(live.current.workspace, live.current.wsFile).catch(() => undefined)
    }
    const onKey = (e: KeyboardEvent): void => {
      const step = undoKeyOf(e)
      if (step) {
        // A text field keeps its own Ctrl+Z. While a dialog or popover is open the app does nothing, but still preventDefault
        // so the hidden default Edit menu cannot run a native undo on the page behind it. Anywhere else the app handles it.
        const decision = decideUndoKey(e.target, hasOpenDialog(document))
        if (decision === 'native') return
        e.preventDefault()
        if (decision === 'app') actions.current.history(step)
        return
      }
      if (!(e.ctrlKey || e.metaKey)) return
      // The window-wide shortcuts stay out while a dialog or popover is open, like undo does.
      const shortcut = shortcutOf(e)
      if (shortcut && !hasOpenDialog(document)) {
        e.preventDefault()
        actions.current.shortcut(shortcut)
        return
      }
      const key = e.key.toLowerCase()
      if (key === 's') {
        e.preventDefault()
        void actions.current.save(e.shiftKey)
      } else if (key === 'o' && e.shiftKey) {
        e.preventDefault()
        void actions.current.open()
      }
    }
    window.addEventListener('beforeunload', flush)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('beforeunload', flush)
      window.removeEventListener('keydown', onKey)
    }
  }, [ready])

  const wsName = wsFile ? (wsFile.split(/[\\/]/).pop() ?? wsFile) : null
  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${wsName ?? 'Untitled workspace'} – Sightline`
  }, [dirty, wsName])

  const close = async (id: string): Promise<void> => {
    await window.sightline.closeDataset(id)
    const rest = datasets.filter((d) => d.id !== id)
    setDatasets(rest)
    setCalcs(({ [id]: _closed, ...others }) => others)
    forgetDataset(id)
    setCleaning(({ [id]: _closed, ...others }) => others)
    setCleaningStatus(({ [id]: _closed, ...others }) => others)
    if (activeId === id) setActiveId(rest[rest.length - 1]?.id ?? null)
  }

  const setSpec = (spec: ChartSpec): void => {
    editSpec(spec)
    setRemoved(({ [spec.datasetId]: _edited, ...others }) => others)
  }

  /**
   * Re-reads a dataset's file into the same dataset id (main/refresh.ts) and brings the session along: the Explore chart
   * and every pin stay as they were except for columns the file no longer has, calculated fields come back where they
   * still work, dashboard filters stay. One notice reports what changed. Any failure leaves the old data on screen.
   */
  const refresh = async (id: string): Promise<void> => {
    const old = live.current.datasets.find((d) => d.id === id)
    if (!old || importBlocked()) return
    setBusy(true)
    setRefreshing(id)
    setRefreshed(null)
    try {
      const res = await window.sightline.refreshDataset(id)
      if (!res.ok) {
        if (res.canceled) setNotes([res.error])
        else setErrors([res.error])
        return
      }
      const { datasets: all, specs: allSpecs, pins: pinned, sharedFilters: shared } = live.current
      const next = res.dataset
      const uses: ChartUse[] = []
      const explore = allSpecs[id] ? fitSpecToColumns(allSpecs[id], next.columns) : null
      if (explore && explore.removed.length > 0) uses.push({ where: 'The Explore chart', removed: explore.removed })
      for (const p of pinned) {
        if (isTextBlock(p) || !pinMatches(p, next)) continue
        const fit = fitSpecToColumns(p.spec, next.columns)
        if (fit.removed.length > 0) uses.push({ where: `Dashboard chart "${p.title}"`, removed: fit.removed })
      }
      setDatasets((prev) => prev.map((d) => (d.id === id ? next : d)))
      setCalcs((prev) => {
        const { [id]: _old, ...others } = prev
        return res.calcFields.length > 0 ? { ...others, [id]: res.calcFields } : others
      })
      // The steps stay as they are; only what happened to them on the new data changes (a step may no longer apply).
      const stepStatus = res.cleaningStatus
      if (stepStatus) setCleaningStatus((prev) => ({ ...prev, [id]: stepStatus }))
      if (explore) {
        setSpecsExternal((s) => ({ ...s, [id]: explore.spec }))
        setRemoved(({ [id]: _old, ...others }) => (explore.removed.length > 0 ? { ...others, [id]: explore.removed } : others))
      }
      forgetDataset(id) // older Explore steps may name columns the file no longer has
      setRevisions((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }))
      setErrors([])
      setNotes(
        summarizeRefresh({
          name: old.name,
          rowsBefore: old.rowCount,
          rowsAfter: next.rowCount,
          changes: res.changes,
          calcFailures: res.calcFailures,
          cleaningIssues: cleaningIssues(live.current.cleaning[id], res.cleaningStatus),
          uses,
          ignoredFilters: [...new Set(filtersWithout(shared[sharedKey(next)] ?? [], next.columns).map((f) => f.field))],
          staleJoins: staleJoins(next, all).map((d) => d.name),
          fromUrl: isUrlRef(next.path),
          fromDb: next.db !== undefined
        })
      )
      setRefreshed(id)
      setTimeout(() => setRefreshed((r) => (r === id ? null : r)), 3000)
    } catch (e) {
      setErrors([(e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')])
    } finally {
      setBusy(false)
      setRefreshing(null)
    }
  }

  const saveCalcs = async (id: string, fields: CalcField[], rename?: [string, string]): Promise<Extract<CalcResult, { ok: false }> | null> => {
    const res = await window.sightline.setCalculatedFields(id, fields)
    if (!res.ok) return res
    setDatasets((prev) => prev.map((d) => (d.id === id ? res.dataset : d)))
    setCalcs((prev) => ({ ...prev, [id]: fields }))
    setSpecsExternal((prev) => (prev[id] ? { ...prev, [id]: pruneSpec(prev[id], res.dataset, rename) } : prev))
    forgetDataset(id) // a calculated field is a database view: steps from before it was changed no longer apply
    return null
  }

  /**
   * Replaces a dataset's cleaning steps (#65): adds one from an Insights finding, switches one on or off, or removes one.
   * The engine rebuilds the cleaned data (strict: it refuses when a calculated field would stop working) and every view
   * of the dataset is looked up again. Resolves to an error message for the caller to show, or `null` when it worked.
   */
  const applyCleaning = async (id: string, steps: CleaningStep[]): Promise<string | null> => {
    if (importBlocked()) return 'An import or refresh is running. Try again when it has finished.'
    setBusy(true)
    try {
      const res = await window.sightline.setCleaningSteps(id, steps)
      if (!res.ok) return res.error
      const { datasets: all, specs: allSpecs, pins: pinned } = live.current
      const next = res.dataset
      // The Explore chart loses the columns the steps took away (e.g. the "<column> #" code of a text column turned into numbers).
      const explore = allSpecs[id] ? fitSpecToColumns(allSpecs[id], next.columns) : null
      const lines = res.calcFailures.map((f) => `Calculated field "${f.name}" no longer works and was removed: ${f.error}`)
      if (explore && explore.removed.length > 0) lines.push(`The Explore chart used ${explore.removed.map((c) => `"${c}"`).join(', ')}, which the cleaning steps no longer leave in the data.`)
      for (const p of pinned) {
        if (isTextBlock(p) || !pinMatches(p, next)) continue
        const { removed } = fitSpecToColumns(p.spec, next.columns)
        if (removed.length > 0) lines.push(`Dashboard chart "${p.title}" used ${removed.map((c) => `"${c}"`).join(', ')}, which the cleaning steps no longer leave in the data.`)
      }
      const joins = staleJoins(next, all).map((d) => d.name)
      if (joins.length > 0) lines.push(`${joins.map((n) => `"${n}"`).join(', ')} ${joins.length === 1 ? 'was' : 'were'} built from the data before this change. Close the join and create it again to use the cleaned rows.`)
      setDatasets((prev) => prev.map((d) => (d.id === id ? next : d)))
      setCleaning((prev) => {
        const { [id]: _old, ...others } = prev
        return steps.length > 0 ? { ...others, [id]: steps } : others
      })
      setCleaningStatus((prev) => {
        const { [id]: _old, ...others } = prev
        return steps.length > 0 ? { ...others, [id]: res.status } : others
      })
      if (res.calcFailures.length > 0) {
        setCalcs((prev) => {
          const gone = new Set(res.calcFailures.map((f) => f.name))
          const kept = (prev[id] ?? []).filter((f) => !gone.has(f.name))
          const { [id]: _old, ...others } = prev
          return kept.length > 0 ? { ...others, [id]: kept } : others
        })
      }
      if (explore) {
        setSpecsExternal((s) => ({ ...s, [id]: explore.spec }))
        setRemoved(({ [id]: _old, ...others }) => (explore.removed.length > 0 ? { ...others, [id]: explore.removed } : others))
      }
      forgetDataset(id) // like a refresh, cleaning changes the data: older Explore steps may name columns it no longer has
      setRevisions((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }))
      setErrors([])
      setNotes(lines)
      return null
    } catch (e) {
      return (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    } finally {
      setBusy(false)
    }
  }

  // Creating a join that is already loaded returns the same dataset.
  const addJoined = async (ds: DatasetInfo): Promise<void> => {
    setJoining(false)
    if (datasets.some((d) => d.id === ds.id)) {
      setActiveId(ds.id)
      setTab('profile')
    } else await receiveBusy({ datasets: [ds], errors: [] })
  }

  const recreateJoin = async (def: JoinDef): Promise<void> => {
    try {
      await addJoined(await window.sightline.createJoin(def))
    } catch (e) {
      setErrors([(e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')])
    }
  }

  const pin = (title: string, full: ChartSpec): void => {
    if (!active) return
    const { datasetId: _ignored, ...spec } = full
    const id = crypto.randomUUID() // outside the updater: it may run twice (StrictMode) and must give one id
    editPins((p) => [...p, { id, title, path: active.path, sheet: active.sheet, spec }])
    setTab('dashboard')
  }

  /** A dashboard card's "Open in Explore" (#59): the card's chart takes the place of the dataset's Explore chart (Undo brings the old one back). */
  const openInExplore = (datasetId: string, spec: Omit<ChartSpec, 'datasetId'>): void => {
    if (!datasets.some((d) => d.id === datasetId)) return
    setSpec({ ...spec, datasetId })
    setActiveId(datasetId)
    setTab('explore')
  }

  const openInsight = (chart: NonNullable<Insight['chart']>): void => {
    if (!active) return
    setSpec({ ...defaultSpec(active), ...chart, datasetId: active.id, filters: [] })
    setTab('explore')
  }

  return (
    <div
      className={railed ? 'app railed' : 'app'}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(false)
        openDropped([...e.dataTransfer.files].map((f) => window.sightline.pathForFile(f)).filter(Boolean))
      }}
    >
      {railed && (
        <aside className="sidebar rail no-print" aria-label="Sidebar (collapsed)">
          <button className="rail-btn" aria-label="Expand the sidebar" title="Expand the sidebar" aria-expanded={false} onClick={toggleRail}>
            <BrandMark />
          </button>
          <button className="rail-btn primary" aria-label="Open data" title="Open data (Ctrl+O)" disabled={busy} onClick={() => void openDialog()}>
            <Icon name="plus" />
          </button>
          {missingCount > 0 && (
            // The missing files are listed (with Locate, Retry, Skip) in the full sidebar: this button opens it.
            <button
              className="rail-btn warn"
              aria-label={`${missingCount} dataset${missingCount === 1 ? '' : 's'} missing. Expand the sidebar to fix ${missingCount === 1 ? 'it' : 'them'}`}
              title={`${missingCount} missing: expand the sidebar to locate ${missingCount === 1 ? 'it' : 'them'}`}
              onClick={toggleRail}
            >
              <span aria-hidden className="rail-count">
                {missingCount}
              </span>
              <span className="rail-dot" aria-hidden />
            </button>
          )}
          <ul className="rail-list" aria-label="Datasets">
            {datasets.map((d) => (
              <li key={d.id}>
                <button
                  className={`rail-btn${d.id === activeId ? ' active' : ''}`}
                  aria-current={d.id === activeId ? 'true' : undefined}
                  aria-label={d.name}
                  title={`${d.name} · ${d.rowCount.toLocaleString()} rows`}
                  onClick={() => setActiveId(d.id)}
                >
                  <span aria-hidden>{(d.name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase()}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="rail-foot">
            <button className="rail-btn" aria-label="Join datasets" title="Join datasets…" disabled={datasets.length < 2} onClick={() => setJoining(true)}>
              <Icon name="join" />
            </button>
            <button className="rail-btn" aria-label={dirty ? 'Save the workspace (unsaved changes)' : 'Save the workspace'} title={`Save the workspace${wsName ? ` (${wsName})` : ''} · Ctrl+S`} onClick={() => void saveWorkspace(false)}>
              <Icon name="save" />
              {dirty && <span className="rail-dot accent" aria-hidden />}
            </button>
          </div>
        </aside>
      )}
      <aside className="sidebar no-print" hidden={railed}>
        <div className="brand">
          <BrandMark />
          Sightline
          <button className="rail-toggle" aria-label="Collapse the sidebar" title="Collapse the sidebar" aria-expanded={true} onClick={toggleRail}>
            <Icon name="chevron-left" size={14} />
          </button>
        </div>
        <AddDataButton busy={busy} onOpenFiles={() => void openDialog()} onOpenUrl={() => setOpeningUrl(true)} onOpenDatabase={() => setOpeningDb({})} />
        <ImportProgress state={imports} />
        <WorkspaceBar name={wsName} dirty={dirty} busy={busy} onOpen={() => void openWorkspace()} onSave={() => void saveWorkspace(false)} onSaveAs={() => void saveWorkspace(true)} />
        <h3 className="side-title">Datasets</h3>
        <ul className="dataset-list">
          {datasets.map((d) => (
            <li key={d.id} className={d.id === activeId ? 'active' : ''}>
              <button className="ds-main" aria-current={d.id === activeId ? 'true' : undefined} onClick={() => setActiveId(d.id)} title={d.join ? d.name : d.path}>
                <span className="ds-name">{d.name}</span>
                <span className="muted small-text">
                  {d.rowCount.toLocaleString()} rows · {d.columns.length} cols{cleaning[d.id]?.some((s) => s.enabled !== false) ? ' · cleaned' : ''}
                </span>
              </button>
              {canRefresh(d) && (
                <button
                  className={`ds-refresh${refreshing === d.id ? ' working' : ''}${refreshed === d.id ? ' done' : ''}`}
                  aria-label={refreshing === d.id ? `Refreshing ${d.name}…` : `Refresh ${d.name} ${d.db ? 'from the database' : isUrlRef(d.path) ? 'by downloading it again' : 'from disk'}`}
                  title={refreshing === d.id ? 'Refreshing…' : d.db ? 'Refresh from the database' : isUrlRef(d.path) ? 'Refresh by downloading again' : 'Refresh from disk'}
                  // Not `disabled`: a disabled button drops keyboard focus, and this one has it while it works.
                  aria-disabled={busy}
                  onClick={() => void refresh(d.id)}
                >
                  <Icon name={refreshed === d.id ? 'check' : 'refresh'} size={14} />
                </button>
              )}
              <button className="ds-close" aria-label={`Close ${d.name}`} disabled={refreshing === d.id} onClick={() => void close(d.id)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
          {datasets.length === 0 && (
            <li className="muted small-text pad">
              No data loaded
              <div>CSV, TSV, Excel, Parquet or JSON. Drop a file anywhere to open it.</div>
            </li>
          )}
        </ul>
        <button className="btn block" onClick={() => setJoining(true)} disabled={datasets.length < 2}>
          Join datasets…
        </button>
        <MissingFiles
          items={unresolved}
          busy={busy}
          onLocate={(u) => void reconnect(u)}
          onRetry={(u) => void retryUrl(u)}
          onConnect={connectDb}
          onDismiss={(u) => setUnresolved((list) => list.map((x) => (x === u ? { ...x, skipped: true } : x)))}
        />
        <div className="side-foot">
          <SettingsMenu onChartColors={() => setColoring(true)} />
          <button className="btn ghost small" title="Keyboard shortcuts (Ctrl+/)" aria-label="Keyboard shortcuts" onClick={() => setShowingShortcuts(true)}>
            <Icon name="keyboard" />
          </button>
          <span className="muted small-text">v{__APP_VERSION__}</span>
        </div>
      </aside>

      <main>
        <div className="topbar no-print">
          <nav className="tabs" role="tablist" aria-label="Views" onKeyDown={(e) => rovingKeyDown(e, '[role=tab]', true)}>
            {TABS.map((t) => {
              // A tab that needs a dataset stays reachable (aria-disabled, not disabled) so that its reason is read out and shown on hover.
              const locked = !active && t.id !== 'dashboard'
              return (
                <Fragment key={t.id}>
                  {t.id === 'dashboard' && active && (
                    <span className="tab-title" aria-hidden>
                      {active.name}
                    </span>
                  )}
                  <button
                    id={`tab-${t.id}`}
                    role="tab"
                    aria-selected={shownTab === t.id}
                    aria-controls="tabpanel"
                    aria-disabled={locked || undefined}
                    aria-describedby={locked ? 'tab-needs-data' : undefined}
                    title={locked ? NEEDS_DATA : `${t.label} (Ctrl+${TABS.indexOf(t) + 1})`}
                    tabIndex={t.id === tabStop ? 0 : -1}
                    className={[shownTab === t.id ? 'active' : '', t.id === 'dashboard' ? 'tab-dest' : ''].filter(Boolean).join(' ')}
                    onClick={() => !locked && setTab(t.id)}
                  >
                    {t.label}
                    {t.id === 'dashboard' && pins.length > 0 && <span className="badge">{pins.filter((p) => !isTextBlock(p)).length}</span>}
                  </button>
                </Fragment>
              )
            })}
            {!active && (
              <span id="tab-needs-data" className="sr-only">
                {NEEDS_DATA}
              </span>
            )}
          </nav>
          <HistoryButtons
            canUndo={doc.canUndo}
            canRedo={doc.canRedo}
            undoLabel={doc.undoLabel}
            redoLabel={doc.redoLabel}
            busy={busy}
            onUndo={() => stepHistory('undo')}
            onRedo={() => stepHistory('redo')}
          />
          <div className="sr-only-live" role="status" aria-live="polite">
            {announced.text}
            {announced.n % 2 === 1 ? '\u200b' : ''}
          </div>
        </div>

        <UpdatePrompt />

        {errors.length > 0 && (
          <div className="notice error" role="alert">
            {errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
            <button className="link" onClick={() => setErrors([])}>
              Dismiss
            </button>
          </div>
        )}


        <div className="content" id="tabpanel" role="tabpanel" aria-labelledby={shownTab ? `tab-${shownTab}` : undefined} aria-label={shownTab ? undefined : 'Welcome'}>
          <ErrorBoundary title="This tab couldn’t be shown" resetKey={[tab, activeId]}>
            {tab === 'dashboard' ? (
              <DashboardView
                pins={pins}
                datasets={datasets}
                onChange={editPins}
                sharedFilters={sharedFilters}
                onSharedFilters={editFilters}
                onOpenFiles={() => void openDialog()}
                onRecreateJoin={(def) => void recreateJoin(def)}
                onExplore={active ? () => setTab('explore') : undefined}
                onOpenInExplore={openInExplore}
              />
            ) : !active ? (
              <Welcome onOpen={() => void openDialog()} onOpenUrl={() => setOpeningUrl(true)} onOpenDatabase={() => setOpeningDb({})} />
            ) : tab === 'data' ? (
              <DataView key={`${active.id}:${revisions[active.id] ?? 0}`} dataset={active} />
            ) : tab === 'profile' ? (
              <ProfileView
                key={`${active.id}:${revisions[active.id] ?? 0}`}
                dataset={active}
                onExplore={(c) => {
                  setSpec({
                    ...defaultSpec(active),
                    ...(c.kind === 'numeric' ? { chart: 'histogram', x: c.name, y: undefined } : { chart: 'bar', x: c.name, y: undefined, agg: 'count' }),
                    datasetId: active.id
                  })
                  setTab('explore')
                }}
              />
            ) : tab === 'sql' ? (
              <SqlView datasets={datasets} state={sql} setState={setSql} busy={busy} onSaved={(ds) => void addJoined(ds)} />
            ) : tab === 'explore' && specs[active.id] ? (
              <ExploreView
                dataset={active}
                spec={specs[active.id]}
                removed={removed[active.id]}
                setSpec={setSpec}
                onPin={pin}
                calcs={calcs[active.id] ?? []}
                onCalcs={(fields, rename) => saveCalcs(active.id, fields, rename)}
              />
            ) : (
              // Not remounted on a new revision: the steps list and the open dialog keep their place (and keyboard focus)
              // while the findings are looked up again.
              <InsightsView
                key={active.id}
                dataset={active}
                revision={revisions[active.id] ?? 0}
                steps={cleaning[active.id] ?? NO_STEPS}
                status={cleaningStatus[active.id] ?? NO_STATUS}
                busy={busy}
                onOpen={openInsight}
                onExplore={() => setTab('explore')}
                onCleaning={(steps) => applyCleaning(active.id, steps)}
              />
            )}
          </ErrorBoundary>
        </div>
      </main>

      {workbooks.length > 0 && (
        <SheetPicker
          key={workbooks[0].path}
          workbook={workbooks[0]}
          busy={busy}
          onImport={(choices) => void importSheets(workbooks[0], choices)}
          onCancel={() => setWorkbooks((w) => w.slice(1))}
        />
      )}

      {joining && <JoinDialog datasets={datasets} leftId={activeId} onCancel={() => setJoining(false)} onCreated={addJoined} />}

      {openingUrl && (
        <OpenUrlDialog
          blocked={busy}
          onWorking={(working) => {
            urlRunning.current = working
          }}
          onClose={() => setOpeningUrl(false)}
          onOpened={(res) => {
            setOpeningUrl(false)
            void receiveBusy(res)
          }}
        />
      )}

      {openingDb && (
        <OpenDatabaseDialog
          prefill={openingDb.prefill}
          blocked={busy}
          onWorking={(working) => {
            urlRunning.current = working // like Open from URL: it has its own progress, and no second import may start beside it
          }}
          onClose={() => setOpeningDb(null)}
          onOpened={(res) => {
            setOpeningDb(null)
            void receiveBusy(res)
          }}
        />
      )}

      {coloring && <ChartColorsDialog onClose={() => setColoring(false)} />}
      {showingShortcuts && <ShortcutsDialog tabCount={TABS.length} onClose={() => setShowingShortcuts(false)} />}
      {palette?.mode === 'commands' && <CommandPalette label="Command palette" placeholder="Type a command, a tab or a dataset" commands={paletteCommands()} onClose={() => setPalette(null)} />}
      {palette?.mode === 'jump' && (
        <CommandPalette
          label="Jump to a field or shelf"
          placeholder="Type a field or shelf name"
          commands={jumpCommands(palette.shelves)}
          empty="Open data first: there are no fields to jump to yet."
          onClose={() => setPalette(null)}
        />
      )}

      {/* Short-lived notes (refresh summaries, "Saved", import warnings) time out; errors above stay until dismissed. */}
      <Toasts notes={notes} onDismiss={(text) => setNotes((n) => n.filter((x) => x !== text))} />

      {dragging && (
        <div className="drop-overlay">
          <div>Drop files to open</div>
        </div>
      )}
    </div>
  )
}

function BrandMark(): React.JSX.Element {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="3.5" fill="currentColor" />
    </svg>
  )
}

function Welcome({ onOpen, onOpenUrl, onOpenDatabase }: { onOpen: () => void; onOpenUrl: () => void; onOpenDatabase: () => void }): React.JSX.Element {
  return (
    <div className="empty-state">
      <h1>See what’s in your data</h1>
      <p>
        Open a spreadsheet or data file to profile it, build charts by dragging fields, and let Sightline point out
        outliers, relationships and what drives your numbers.
      </p>
      <button className="btn primary" onClick={onOpen}>
        Open data…
      </button>
      <button className="btn" onClick={onOpenUrl}>
        Open from URL…
      </button>
      <button className="btn" onClick={onOpenDatabase}>
        Open database…
      </button>
      <p className="muted small-text">or drag a file anywhere onto this window</p>
    </div>
  )
}


