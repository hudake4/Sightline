import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { DatasetInfo } from '../../../shared/types'
import { SQL_DEFAULT_NAME, SQL_MAX_CHARS, SQL_NAME_MAX, sqlRef, sqlTables, type SqlResult } from '../../../shared/sql'
import { full } from '../lib/format'
import { isSuperseded } from '../lib/queryChannel'
import { ExportMenu, ExportNotice, useExport } from './ExportMenu'
import './sql.css'

const PAGE = 200

/** What the SQL tab keeps while another tab is shown: the editor text and the latest outcome. Kept by the app, so it survives tab switches. */
export interface SqlState {
  query: string
  /** The query the result below was made from (the editor may have changed since). */
  ranQuery: string | null
  result: SqlResult | null
  error: string | null
  notice: string | null
}

export const INITIAL_SQL: SqlState = { query: '', ranQuery: null, result: null, error: null, notice: null }

const cleanError = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface Props {
  datasets: DatasetInfo[]
  state: SqlState
  setState: Dispatch<SetStateAction<SqlState>>
  /** A result was saved as a dataset: the app opens it like a join. */
  onSaved: (ds: DatasetInfo) => void
  busy: boolean
}

export function SqlView({ datasets, state, setState, onSaved, busy }: Props): React.JSX.Element {
  const tables = useMemo(() => sqlTables(datasets), [datasets])
  const [running, setRunning] = useState(false)
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState(SQL_DEFAULT_NAME)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const editor = useRef<HTMLTextAreaElement>(null)
  const request = useRef(0)
  const exporter = useExport()

  // A first query to start from, so the tab is never an empty box.
  useEffect(() => {
    if (state.query === '' && tables.length > 0) setState((s) => (s.query === '' ? { ...s, query: `SELECT *\nFROM ${tables[0].ref}\nLIMIT 100` } : s))
  }, [state.query, tables, setState])

  // Leaving the tab (or closing the app's last dataset) stops a query that is still running.
  useEffect(
    () => () => {
      if (request.current > 0) window.sightline.cancelQueries('sql')
    },
    []
  )

  const { query, result, ranQuery } = state
  const trimmed = query.trim()

  const run = (): void => {
    if (running || trimmed === '') return
    const id = ++request.current
    const text = query
    setRunning(true)
    setPage(0)
    setSaveError(null)
    window.sightline
      .runSql(text)
      .then((res) => {
        if (id !== request.current) return
        setState((s) => ({ ...s, result: res, ranQuery: text, error: null, notice: null }))
      })
      .catch((e: unknown) => {
        if (id !== request.current) return
        // A cancel (button or tab change) is not a failure; the previous result stays.
        setState((s) => (isSuperseded(e) ? { ...s, notice: 'Query canceled.' } : { ...s, error: cleanError(e), notice: null }))
      })
      .finally(() => {
        if (id === request.current) setRunning(false)
      })
  }

  const cancel = (): void => {
    window.sightline.cancelQueries('sql')
  }

  /** Puts `text` into the editor at the cursor (replacing the selection). */
  const insert = (text: string): void => {
    const el = editor.current
    const start = el?.selectionStart ?? query.length
    const end = el?.selectionEnd ?? query.length
    const next = query.slice(0, start) + text + query.slice(end)
    if (next.length > SQL_MAX_CHARS) return
    setState((s) => ({ ...s, query: next }))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  const save = async (): Promise<void> => {
    if (!ranQuery || saving) return
    setSaving(true)
    setSaveError(null)
    try {
      const ds = await window.sightline.saveSql(ranQuery, name)
      setNaming(false)
      onSaved(ds)
    } catch (e) {
      setSaveError(cleanError(e))
    } finally {
      setSaving(false)
    }
  }

  const exportAs = (format: 'csv' | 'xlsx'): void => {
    if (!ranQuery) return
    void exporter.run(() => window.sightline.exportSql(ranQuery, format, name === SQL_DEFAULT_NAME ? 'Query result' : name))
  }

  const rows = result?.rows ?? []
  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE)
  const stale = result !== null && ranQuery !== query

  return (
    <div className="sql-view">
      <aside className="sql-tables" aria-label="Datasets and columns you can query">
        <h2 className="side-title">Tables</h2>
        {tables.length === 0 && <p className="muted small-text">Open a dataset to query it.</p>}
        <ul>
          {tables.map((t) => (
            <li key={t.id}>
              <details>
                <summary>
                  <button className="sql-ref" onClick={(e) => (e.preventDefault(), insert(t.ref))} title={`Insert ${t.ref} (from ${t.name})`}>
                    {t.alias}
                  </button>
                </summary>
                <ul className="sql-cols">
                  {t.columns.map((c) => (
                    <li key={c.name}>
                      <button className="sql-col" onClick={() => insert(sqlRef(c.name))} title={`${c.name} · ${c.type}`}>
                        <span className="sql-col-name">{c.name}</span>
                        <span className="muted small-text">{c.type}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
        <p className="muted small-text sql-hint">Read-only: SELECT, WITH, VALUES and FROM queries over the datasets above. Files, the database itself and commands that change anything are blocked.</p>
      </aside>

      <section className="sql-main">
        <label className="sr-only" htmlFor="sql-editor">
          SQL query
        </label>
        <textarea
          id="sql-editor"
          ref={editor}
          className="sql-editor"
          value={query}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          maxLength={SQL_MAX_CHARS}
          placeholder="SELECT region, sum(sales) FROM retail_orders GROUP BY 1"
          onChange={(e) => setState((s) => ({ ...s, query: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              run()
            }
          }}
        />
        <div className="sql-actions">
          {running ? (
            <button className="btn" onClick={cancel}>
              Cancel
            </button>
          ) : (
            <button className="btn primary" onClick={run} disabled={trimmed === '' || tables.length === 0}>
              Run
            </button>
          )}
          <span className="muted small-text">Ctrl+Enter to run</span>
          <span className="sql-status muted small-text" role="status" aria-live="polite">
            {running
              ? 'Running…'
              : state.notice
                ? state.notice
                : result
                  ? `${result.rows.length.toLocaleString('en-US')}${result.truncated ? '+' : ''} row${result.rows.length === 1 ? '' : 's'} · ${result.columns.length.toLocaleString('en-US')} column${result.columns.length === 1 ? '' : 's'} · ${result.ms.toLocaleString('en-US')} ms${stale ? ' · the editor has changed since' : ''}`
                  : ''}
          </span>
          <ExportMenu
            busy={exporter.busy}
            label="Export result"
            items={[
              { label: 'CSV', hint: 'Every row of the query, not only the rows shown', disabled: !ranQuery, onSelect: () => exportAs('csv') },
              { label: 'Excel workbook', hint: 'Every row of the query, up to Excel’s limit', disabled: !ranQuery, onSelect: () => exportAs('xlsx') }
            ]}
          />
          <button className="btn" disabled={!ranQuery || busy} onClick={() => setNaming((n) => !n)} aria-expanded={naming}>
            Save as dataset…
          </button>
        </div>

        {naming && ranQuery && (
          <form
            className="sql-save"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <label className="field-label">
              Name of the new dataset
              <input className="search" value={name} maxLength={SQL_NAME_MAX} onChange={(e) => setName(e.target.value)} autoFocus />
            </label>
            <button className="btn primary" type="submit" disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button className="btn" type="button" onClick={() => setNaming(false)}>
              Cancel
            </button>
            <span className="muted small-text">Runs the query again and keeps the whole result as a new dataset. It is rebuilt from the query when a workspace opens.</span>
          </form>
        )}
        {saveError && (
          <div className="sql-error" role="alert">
            {saveError}
          </div>
        )}
        <ExportNotice status={exporter.status} onDismiss={exporter.dismiss} />

        {state.error && (
          <div className="sql-error" role="alert">
            {state.error}
          </div>
        )}

        {result && (
          <>
            {result.truncated && (
              <p className="muted small-text">
                Only the first {result.rows.length.toLocaleString('en-US')} rows are shown. Add a LIMIT or a WHERE to narrow the query; an export or a saved dataset has every row.
              </p>
            )}
            {result.cutCells > 0 && <p className="muted small-text">{result.cutCells.toLocaleString('en-US')} long text value{result.cutCells === 1 ? ' was' : 's were'} shortened for display.</p>}
            {rows.length > PAGE && (
              <div className="sql-pager">
                <button className="btn small" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}>
                  ‹ Previous
                </button>
                <span className="muted small-text">
                  Rows {(page * PAGE + 1).toLocaleString('en-US')} to {Math.min(rows.length, page * PAGE + PAGE).toLocaleString('en-US')} of {rows.length.toLocaleString('en-US')}
                </span>
                <button className="btn small" onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1}>
                  Next ›
                </button>
              </div>
            )}
            <div className="table-scroll sql-result" aria-busy={running}>
              <table className="grid">
                <thead>
                  <tr>
                    <th className="rownum">#</th>
                    {result.columns.map((c, i) => (
                      <th key={i} className={c.numeric ? 'num' : ''} title={`${c.name} · ${c.type}`}>
                        {c.name}
                        <span className="sql-type muted"> {c.type}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={page * PAGE + i}>
                      <td className="rownum">{(page * PAGE + i + 1).toLocaleString('en-US')}</td>
                      {r.map((v, j) => {
                        const numeric = result.columns[j]?.numeric
                        const text = v === null ? null : typeof v === 'number' && numeric ? full(v) : String(v)
                        return (
                          <td key={j} className={numeric ? 'num' : ''} title={text ?? undefined}>
                            {text === null ? <span className="null">null</span> : text}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.rows.length === 0 && <div className="data-empty muted">The query returned no rows.</div>}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
