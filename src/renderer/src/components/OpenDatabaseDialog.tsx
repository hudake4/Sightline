import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { DEFAULT_PG_PORT, tableName, type DbConnection, type DbTableInfo, type DbTableRef, type SslMode } from '../../../shared/database'
import type { ImportEvent } from '../../../shared/import'
import type { OpenResult } from '../../../shared/types'
import { useDialog } from '../lib/a11y'
import { BUSY_NOTICE } from '../lib/importGuard'
import { describeImport, foldImportEvent } from '../lib/importProgress'
import './open-url.css'
import './open-database.css'

export interface DbPrefill {
  connection: DbConnection
  /** The table to tick once the list is shown (the one a workspace was waiting for). */
  table?: DbTableRef
}

interface Props {
  onClose: () => void
  /** The tables were read and imported. */
  onOpened: (res: OpenResult) => void
  /** Another import is running: this one has to wait (importGuard.ts). */
  blocked?: boolean
  /** Tells the window while tables are being read, so it does not start a second import beside it. */
  onWorking?: (working: boolean) => void
  /** Details of a connection a workspace remembered (never a password): the form starts filled in. */
  prefill?: DbPrefill
}

const cleanError = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const keyOf = (t: DbTableRef): string => `${t.schema ?? ''}\u0000${t.table}`

const SSL_LABELS: Record<SslMode, string> = {
  verify: 'Encrypted, check the certificate (recommended)',
  'no-verify': 'Encrypted, do not check the certificate',
  off: 'Not encrypted'
}

/**
 * "Open database" (#64): connect to a SQLite file or a PostgreSQL server, pick tables, and read them in as datasets (a snapshot,
 * like a file). Two steps in one dialog: the connection, then the tables. The password is typed here, sent to the main process
 * once and dropped from this window as soon as the connection works; the main process keeps it for the session only (it is never
 * saved, not even in a workspace). A problem is shown in the dialog so it can be fixed and tried again. Escape closes the dialog,
 * or cancels the read while one is running.
 */
export function OpenDatabaseDialog({ onClose, onOpened, blocked = false, onWorking, prefill }: Props): React.JSX.Element {
  const first = prefill?.connection
  const [engine, setEngine] = useState<'sqlite' | 'postgres'>(first?.engine ?? 'postgres')
  const [path, setPath] = useState(first?.engine === 'sqlite' ? first.path : '')
  const [host, setHost] = useState(first?.engine === 'postgres' ? first.host : 'localhost')
  const [port, setPort] = useState(String(first?.engine === 'postgres' ? first.port : DEFAULT_PG_PORT))
  const [database, setDatabase] = useState(first?.engine === 'postgres' ? first.database : '')
  const [user, setUser] = useState(first?.engine === 'postgres' ? first.user : '')
  const [password, setPassword] = useState('')
  const [ssl, setSsl] = useState<SslMode>(first?.engine === 'postgres' ? first.ssl : 'verify')
  /** The main process still remembers the password of this connection (typed earlier in this session). */
  const [remembered, setRemembered] = useState(false)

  const [connecting, setConnecting] = useState(false)
  const [connection, setConnection] = useState<DbConnection | null>(null)
  const [tables, setTables] = useState<DbTableInfo[]>([])
  const [filter, setFilter] = useState('')
  const [chosen, setChosen] = useState<Set<string>>(new Set())

  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [canceling, setCanceling] = useState(false)
  const [event, setEvent] = useState<ImportEvent | null>(null)
  const latest = useRef<ImportEvent | null>(null)
  const cancelWanted = useRef(false)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const firstField = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const id = useId()
  const errorId = useId()
  const f = (name: string): string => `${id}-${name}`

  const cancel = (): void => {
    cancelWanted.current = true
    setCanceling(true)
    if (latest.current) window.sightline.cancelImport(latest.current.op)
  }
  const dialog = useDialog<HTMLDivElement>(() => (working ? cancel() : onClose()))

  // Progress of the read and of the import that follows it. A cancel asked for before the first event goes out with it.
  useEffect(() => {
    if (!working) return
    return window.sightline.onImportProgress((e) => {
      latest.current = e
      setEvent((prev) => foldImportEvent(prev, e))
      if (cancelWanted.current) window.sightline.cancelImport(e.op)
    })
  }, [working])

  useEffect(() => {
    if (working) cancelButton.current?.focus()
  }, [working])

  const tellWorking = useRef(onWorking)
  tellWorking.current = onWorking
  useEffect(() => {
    tellWorking.current?.(working)
    return () => tellWorking.current?.(false)
  }, [working])

  /** The connection the form describes, or the reason it cannot be used yet. */
  const formConnection = (): DbConnection | string => {
    if (engine === 'sqlite') return path.trim() ? { engine: 'sqlite', path: path.trim() } : 'Choose the SQLite file to open.'
    const n = Number(port)
    if (!host.trim()) return 'Enter the server name (for example localhost or db.example.com).'
    if (!Number.isInteger(n) || n < 1 || n > 65535) return 'The port must be a number from 1 to 65535 (PostgreSQL usually uses 5432).'
    if (!database.trim()) return 'Enter the name of the database.'
    if (!user.trim()) return 'Enter the user name.'
    return { engine: 'postgres', host: host.trim(), port: n, database: database.trim(), user: user.trim(), ssl }
  }

  const connect = async (known?: DbConnection, useRemembered = false): Promise<void> => {
    if (connecting) return
    const c = known ?? formConnection()
    if (typeof c === 'string') {
      setError(c)
      return
    }
    setError(null)
    setNote(null)
    setConnecting(true)
    try {
      // Blank + remembered: the main process uses the password it kept. Blank otherwise is an empty password (some servers need none).
      const res = await window.sightline.dbTables(c, c.engine === 'postgres' ? (password === '' && (remembered || useRemembered) ? undefined : password) : undefined)
      if (!res.ok) {
        setError(res.error)
        return
      }
      setPassword('') // the main process has it now; this window does not need to hold it any longer
      setRemembered(true)
      setConnection(c)
      setTables(res.tables)
      setChosen(prefill?.table && res.tables.some((t) => keyOf(t) === keyOf(prefill.table!)) ? new Set([keyOf(prefill.table)]) : new Set())
      if (res.tables.length === 0) setNote('This database has no tables or views that Sightline can read.')
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setConnecting(false)
    }
  }

  // A workspace that is waiting for this connection: if the session still knows the password, skip the form.
  useEffect(() => {
    const c = prefill?.connection
    if (!c) return
    let live = true
    void window.sightline.dbSession(c).then((known) => {
      if (!live) return
      setRemembered(known)
      if (known) void connect(c, true)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the dialog opens
  }, [])

  useEffect(() => {
    if (!connection && !connecting) firstField.current?.focus()
  }, [connection, connecting, engine])

  const pickFile = async (): Promise<void> => {
    const picked = await window.sightline.dbPickFile()
    if (picked) {
      setPath(picked)
      setError(null)
    }
  }

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return needle ? tables.filter((t) => tableName(t).toLowerCase().includes(needle) || (t.schema ?? '').toLowerCase().includes(needle)) : tables
  }, [tables, filter])

  const toggle = (t: DbTableRef): void =>
    setChosen((prev) => {
      const next = new Set(prev)
      if (!next.delete(keyOf(t))) next.add(keyOf(t))
      return next
    })

  const open = async (): Promise<void> => {
    if (working || !connection) return
    if (blocked) {
      setError(BUSY_NOTICE)
      return
    }
    const picked = tables.filter((t) => chosen.has(keyOf(t))).map(({ schema, table }): DbTableRef => ({ ...(schema ? { schema } : {}), table }))
    if (picked.length === 0) {
      setError('Tick at least one table to open.')
      return
    }
    setError(null)
    setNote(null)
    setEvent(null)
    latest.current = null
    cancelWanted.current = false
    setCanceling(false)
    setWorking(true)
    try {
      const res = await window.sightline.dbOpen(connection, picked)
      if (res.datasets.length > 0) {
        // Some may have failed (a table that was dropped meanwhile): the window shows those errors with the new datasets.
        return onOpened(res)
      }
      if (res.canceled) setNote('Canceled. Nothing was added.')
      else setError(res.errors.join(' ') || 'The tables could not be opened.')
    } catch (e) {
      setError(cleanError(e))
    }
    setWorking(false)
  }

  const view = working ? describeImport(event, canceling) : null
  const pg = engine === 'postgres'

  return (
    <div className="modal-backdrop" role="presentation">
      <div ref={dialog} className="modal open-url open-database" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>Open database</h2>

        {!connection ? (
          <form
            className="url-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              void connect()
            }}
          >
            <div className="db-grid">
              <label className="field-label db-wide" htmlFor={f('engine')}>
                Database type
                <select id={f('engine')} className="url-input" value={engine} disabled={connecting} onChange={(e) => (setEngine(e.target.value as 'sqlite' | 'postgres'), setError(null))}>
                  <option value="postgres">PostgreSQL</option>
                  <option value="sqlite">SQLite file</option>
                </select>
              </label>

              {!pg && (
                <div className="field-label db-wide">
                  <label htmlFor={f('path')}>SQLite file</label>
                  <div className="db-file">
                    <input
                      ref={firstField}
                      id={f('path')}
                      className="url-input"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="C:\data\shop.db"
                      value={path}
                      readOnly={connecting}
                      aria-invalid={error ? true : undefined}
                      aria-describedby={error ? errorId : undefined}
                      onChange={(e) => (setPath(e.target.value), setError(null))}
                    />
                    <button type="button" className="btn" onClick={() => void pickFile()} disabled={connecting}>
                      Browse…
                    </button>
                  </div>
                </div>
              )}

              {pg && (
                <>
                  <label className="field-label db-host" htmlFor={f('host')}>
                    Server
                    <input ref={firstField} id={f('host')} className="url-input" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="localhost" value={host} readOnly={connecting} onChange={(e) => (setHost(e.target.value), setError(null))} />
                  </label>
                  <label className="field-label db-port" htmlFor={f('port')}>
                    Port
                    <input id={f('port')} className="url-input" type="text" inputMode="numeric" autoComplete="off" value={port} readOnly={connecting} onChange={(e) => (setPort(e.target.value), setError(null))} />
                  </label>
                  <label className="field-label db-wide" htmlFor={f('database')}>
                    Database
                    <input id={f('database')} className="url-input" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} value={database} readOnly={connecting} onChange={(e) => (setDatabase(e.target.value), setError(null))} />
                  </label>
                  <label className="field-label" htmlFor={f('user')}>
                    User name
                    <input id={f('user')} className="url-input" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} value={user} readOnly={connecting} onChange={(e) => (setUser(e.target.value), setError(null))} />
                  </label>
                  <label className="field-label" htmlFor={f('password')}>
                    Password
                    <input
                      id={f('password')}
                      className="url-input"
                      type="password"
                      autoComplete="off"
                      placeholder={remembered ? 'Remembered for this session' : ''}
                      value={password}
                      readOnly={connecting}
                      aria-describedby={f('password-note')}
                      onChange={(e) => (setPassword(e.target.value), setError(null))}
                    />
                  </label>
                  <label className="field-label db-wide" htmlFor={f('ssl')}>
                    Encryption
                    <select id={f('ssl')} className="url-input" value={ssl} disabled={connecting} onChange={(e) => setSsl(e.target.value as SslMode)}>
                      {(Object.keys(SSL_LABELS) as SslMode[]).map((m) => (
                        <option key={m} value={m}>
                          {SSL_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>

            <p id={f('password-note')} className="muted small-text">
              {pg
                ? 'The password is used to connect and kept in memory until you close Sightline. It is never saved: not in a workspace, not on disk. Sightline only reads: it cannot change your database.'
                : 'Sightline opens the file read-only: it cannot change your database.'}{' '}
              The tables you pick are copied into Sightline as they are now; use Refresh to read them again.
            </p>

            {error && (
              <div id={errorId} className="url-error" role="alert">
                {error}
              </div>
            )}
            <div className="sr-only" role="status" aria-live="polite">
              {connecting ? 'Connecting…' : ''}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose}>
                Close
              </button>
              <button type="submit" className="btn primary" disabled={connecting}>
                {connecting ? 'Connecting…' : 'Connect'}
              </button>
            </div>
          </form>
        ) : (
          <form
            className="url-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              void open()
            }}
          >
            <p className="muted small-text db-where">
              {connection.engine === 'sqlite' ? connection.path : `${connection.user}@${connection.host}:${connection.port}/${connection.database}`}
            </p>
            <label className="field-label" htmlFor={f('filter')}>
              Tables and views ({tables.length})
              <input id={f('filter')} className="url-input" type="search" autoComplete="off" spellCheck={false} placeholder="Filter…" value={filter} readOnly={working} onChange={(e) => setFilter(e.target.value)} />
            </label>
            <ul className="db-tables" aria-label="Tables and views">
              {shown.map((t) => {
                const key = keyOf(t)
                return (
                  <li key={key}>
                    <label className="db-table">
                      <input type="checkbox" checked={chosen.has(key)} disabled={working} onChange={() => toggle(t)} />
                      <span className="db-table-name">{tableName(t)}</span>
                      {t.kind === 'view' && <span className="muted small-text">view</span>}
                      {t.schema && t.schema !== 'public' && <span className="sr-only">in schema {t.schema}</span>}
                    </label>
                  </li>
                )
              })}
              {shown.length === 0 && <li className="muted small-text pad">{tables.length === 0 ? 'Nothing to show.' : 'No table matches the filter.'}</li>}
            </ul>

            {error && (
              <div id={errorId} className="url-error" role="alert">
                {error}
              </div>
            )}
            {note && !error && (
              <div className="url-info small-text" role="status">
                {note}
              </div>
            )}
            <div className="sr-only" role="status" aria-live="polite">
              {view ? view.spoken : ''}
            </div>
            {view && (
              <div className="url-progress" role="group" aria-labelledby={f('progress')}>
                <div id={f('progress')} className="import-title" title={view.title}>
                  {view.title}
                </div>
                <div
                  className={`import-bar${view.indeterminate ? ' indeterminate' : ''}`}
                  role="progressbar"
                  aria-labelledby={f('progress')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={view.percent ?? undefined}
                  aria-valuetext={view.spoken}
                >
                  <div className="import-fill" style={view.percent === null ? undefined : { width: `${view.percent}%` }} />
                </div>
                <div className="import-detail muted small-text" aria-hidden>
                  {view.detail}
                </div>
              </div>
            )}
            {working && !view && (
              <div className="muted small-text" aria-hidden>
                Starting…
              </div>
            )}

            <div className="modal-actions">
              {working ? (
                <button key="cancel" ref={cancelButton} type="button" className="btn" onClick={cancel} disabled={canceling}>
                  {canceling ? 'Canceling…' : 'Cancel'}
                </button>
              ) : (
                <>
                  <button key="back" type="button" className="btn" onClick={() => (setConnection(null), setError(null), setNote(null))}>
                    Back
                  </button>
                  <button key="close" type="button" className="btn" onClick={onClose}>
                    Close
                  </button>
                </>
              )}
              <button type="submit" className="btn primary" disabled={working || chosen.size === 0}>
                {working ? 'Opening…' : chosen.size > 1 ? `Open ${chosen.size} tables` : 'Open'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
