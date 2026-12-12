import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ColumnInfo, DatasetInfo, DataPageResult, DataSort } from '../../../shared/types'
import { alignsRight, cellText, kindGlyph } from '../lib/format'
import { arrangeColumns, NO_VIEW, pinnedOffsets, pruneView, type ColumnView } from '../lib/dataColumns'
import { PREF, readFlag, saveFlag } from '../lib/layoutPrefs'
import { DataColumnsMenu } from './DataColumnsMenu'
import { Icon } from './Icon'
import { TableSkeletonRows } from './Skeleton'
import './dataview.css'

const PAGE_SIZE = 100
const SEARCH_DELAY_MS = 250
const MIN_COL = 60
const ROWNUM_WIDTH = 64

/** Which columns were pinned or hidden and how wide they were made, per dataset, so a visit to another tab does not undo it. Session only. */
const remembered = new Map<string, { view: ColumnView; widths: Record<string, number> }>()

/** Starting width of a column from its header and the longest value on the first page. */
function initialWidth(col: ColumnInfo, rows: DataPageResult['rows']): number {
  // Header: glyph, name and sort arrow; body: the longest value on this page.
  let chars = (col.name.length * 8 + 76 - 28) / 7.6
  for (const r of rows) {
    const len = (cellText(col.kind, r[col.name]) ?? 'null').length
    if (len > chars) chars = len
  }
  return Math.min(Math.max(Math.round(chars * 7.6 + 28), 90), 320)
}

/** The Data tab is keyed by dataset so sorting, search, page and column widths start fresh for each one. */
export function DataView({ dataset }: { dataset: DatasetInfo }): React.JSX.Element {
  return <DataGrid key={dataset.id} dataset={dataset} />
}

function DataGrid({ dataset }: { dataset: DatasetInfo }): React.JSX.Element {
  const [sort, setSort] = useState<DataSort | null>(null)
  const [searchText, setSearchText] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [jump, setJump] = useState<string | null>(null)
  const [result, setResult] = useState<DataPageResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [widths, setWidths] = useState<Record<string, number>>(() => remembered.get(dataset.id)?.widths ?? {})
  const [view, setView] = useState<ColumnView>(() => remembered.get(dataset.id)?.view ?? NO_VIEW)
  // Compact rows fit more of a big table on screen; the choice is kept between runs.
  const [compact, setCompact] = useState(() => readFlag(PREF.dataCompact) ?? false)
  const request = useRef(0)
  const appliedSearch = useRef('')

  // The numeric codes of text columns are chart helpers, not part of the data.
  const columns = useMemo(() => dataset.columns.filter((c) => !c.coded), [dataset.columns])
  // Drawn: the pinned columns first, none of the hidden ones.
  const arranged = useMemo(() => arrangeColumns(columns, view), [columns, view])
  const shownColumns = arranged.visible
  useEffect(() => setView((v) => pruneView(v, columns.map((c) => c.name))), [columns])
  useEffect(() => {
    remembered.set(dataset.id, { view, widths })
  }, [dataset.id, view, widths])

  // Debounce the search box; a new search starts again from the first page.
  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchText.trim()
      if (next === appliedSearch.current) return
      appliedSearch.current = next
      setSearch(next)
      setPage(0)
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(t)
  }, [searchText])

  // A calculated field that was removed or renamed can no longer be sorted by.
  useEffect(() => {
    setSort((s) => (s && !columns.some((c) => c.name === s.column) ? null : s))
  }, [columns])

  useEffect(() => {
    const id = ++request.current
    setLoading(true)
    window.sightline
      .dataPage({ datasetId: dataset.id, offset: page * PAGE_SIZE, limit: PAGE_SIZE, sort, search })
      .then((r) => {
        if (id !== request.current) return // a newer request replaced this one
        setError(null)
        // The data shrank under us (new search, removed field): go to the last page that exists.
        if (r.rows.length === 0 && r.total > 0 && page > 0) {
          setPage(Math.floor((r.total - 1) / PAGE_SIZE))
          return
        }
        setResult(r)
        setLoading(false)
        setWidths((w) => {
          const missing = columns.filter((c) => w[c.name] === undefined)
          if (missing.length === 0) return w
          const next = { ...w }
          for (const c of missing) next[c.name] = initialWidth(c, r.rows)
          return next
        })
      })
      .catch((e: unknown) => {
        if (id !== request.current) return
        setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(e))
        setLoading(false)
      })
  }, [dataset.id, columns, sort, search, page, retry])

  const cycleSort = (name: string): void => {
    setSort((s) => (!s || s.column !== name ? { column: name, dir: 'asc' } : s.dir === 'asc' ? { column: name, dir: 'desc' } : null))
    setPage(0)
  }

  const startResize = useCallback((e: React.PointerEvent, name: string, startWidth: number) => {
    e.preventDefault()
    e.stopPropagation()
    const handle = e.currentTarget as HTMLElement
    handle.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const move = (m: PointerEvent): void => setWidths((w) => ({ ...w, [name]: Math.max(MIN_COL, Math.round(startWidth + m.clientX - x0)) }))
    const up = (): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }, [])

  const resizeKey = (e: React.KeyboardEvent, name: string, current: number): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const step = (e.shiftKey ? 40 : 10) * (e.key === 'ArrowRight' ? 1 : -1)
    setWidths((w) => ({ ...w, [name]: Math.max(MIN_COL, current + step) }))
  }

  const total = result?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const first = result && result.rows.length > 0 ? result.offset + 1 : 0
  const last = result ? result.offset + result.rows.length : 0
  const searching = search !== ''
  const commitJump = (): void => {
    const n = Number(jump)
    setJump(null)
    if (Number.isInteger(n) && n >= 1 && n <= pages) setPage(n - 1)
  }

  const colWidth = (c: ColumnInfo): number => widths[c.name] ?? 140
  const tableWidth = ROWNUM_WIDTH + shownColumns.reduce((sum, c) => sum + colWidth(c), 0)
  // A pinned column sticks where the ones before it end, after the row numbers.
  const pinLeft = pinnedOffsets(shownColumns.map(colWidth), arranged.pinnedCount, ROWNUM_WIDTH)
  const stick = (i: number): { className: string; style?: React.CSSProperties } =>
    i < arranged.pinnedCount ? { className: `pinned${i === arranged.pinnedCount - 1 ? ' pinned-last' : ''}`, style: { left: pinLeft[i] } } : { className: '' }
  const setDensity = (on: boolean): void => {
    setCompact(on)
    saveFlag(PREF.dataCompact, on)
  }

  return (
    <div className="data-view">
      <div className="data-toolbar">
        <input
          className="search data-search"
          type="search"
          placeholder="Search all columns"
          aria-label="Search all columns"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setSearchText('')
          }}
          maxLength={200}
        />
        <span className="muted small-text data-count" role="status" aria-live="polite">
          {error
            ? 'Could not load rows'
            : !result
              ? 'Loading rows…'
              : total === 0
                ? searching
                  ? 'No matching rows'
                  : 'No rows'
                : `Rows ${first.toLocaleString()} to ${last.toLocaleString()} of ${total.toLocaleString()}${
                    searching ? ` matching (${dataset.rowCount.toLocaleString()} in all)` : ''
                  }`}
        </span>
        <DataColumnsMenu columns={columns} view={view} onChange={setView} />
        <div className="segmented" role="group" aria-label="Row density">
          <button className={!compact ? 'active' : ''} aria-pressed={!compact} title="Comfortable rows" onClick={() => setDensity(false)}>
            <Icon name="rows" size={14} /> Comfortable
          </button>
          <button className={compact ? 'active' : ''} aria-pressed={compact} title="Compact rows: more rows on screen" onClick={() => setDensity(true)}>
            Compact
          </button>
        </div>
        <span className="data-pager">
          <button className="btn" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0 || !result} aria-label="Previous page">
            <Icon name="chevron-left" size={14} /> Previous
          </button>
          <label className="data-jump muted small-text">
            Page
            <input
              type="number"
              min={1}
              max={pages}
              value={jump ?? page + 1}
              aria-label="Go to page"
              onChange={(e) => setJump(e.target.value)}
              onBlur={() => jump !== null && commitJump()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitJump()
                if (e.key === 'Escape') setJump(null)
              }}
            />
            of {pages.toLocaleString()}
          </label>
          <button className="btn" onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} disabled={!result || page >= pages - 1} aria-label="Next page">
            Next <Icon name="chevron-right" size={14} />
          </button>
        </span>
      </div>

      {error && (
        <div className="data-error" role="alert">
          <span>{error}</span>
          <button className="btn" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      <div className={`table-scroll data-scroll${loading ? ' is-loading' : ''}`} aria-busy={loading}>
        <table className={`grid data-grid${compact ? ' compact' : ''}`} style={{ width: tableWidth }}>
          <colgroup>
            <col style={{ width: ROWNUM_WIDTH }} />
            {shownColumns.map((c) => (
              <col key={c.name} style={{ width: colWidth(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="rownum">#</th>
              {shownColumns.map((c, i) => {
                const dir = sort?.column === c.name ? sort.dir : null
                const pin = stick(i)
                return (
                  <th
                    key={c.name}
                    className={[alignsRight(c.kind) ? 'num' : '', dir ? 'sorted' : '', pin.className].filter(Boolean).join(' ')}
                    style={pin.style}
                    aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}
                  >
                    <button
                      className="th-sort"
                      onClick={() => cycleSort(c.name)}
                      title={`Sort by ${c.name}${dir === 'asc' ? ' (ascending; click for descending)' : dir === 'desc' ? ' (descending; click to clear)' : ''}`}
                    >
                      <span className="glyph" aria-hidden>
                        {kindGlyph(c.kind)}
                      </span>
                      <span className="th-name">{c.name}</span>
                      {i < arranged.pinnedCount && (
                        <span className="th-pin" title="Pinned to the left">
                          <Icon name="pin" size={12} />
                          <span className="sr-only">(pinned)</span>
                        </span>
                      )}
                      <span className="th-arrow" aria-hidden>
                        {dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : ''}
                      </span>
                    </button>
                    <span
                      className="col-resize"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`Resize ${c.name}`}
                      tabIndex={0}
                      onPointerDown={(e) => startResize(e, c.name, colWidth(c))}
                      onKeyDown={(e) => resizeKey(e, c.name, colWidth(c))}
                    />
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {result?.rows.map((r, i) => (
              <tr key={result.offset + i}>
                <td className="rownum">{(result.offset + i + 1).toLocaleString()}</td>
                {shownColumns.map((c, ci) => {
                  const text = cellText(c.kind, r[c.name])
                  const pin = stick(ci)
                  return (
                    <td key={c.name} className={[alignsRight(c.kind) ? 'num' : '', pin.className].filter(Boolean).join(' ')} style={pin.style} title={text ?? undefined}>
                      {text === null ? <span className="null">null</span> : text}
                    </td>
                  )
                })}
              </tr>
            ))}
            {/* The first page is on its way: placeholder rows keep the table the size it will be. */}
            {!result && !error && <TableSkeletonRows rows={12} columns={shownColumns.length} />}
          </tbody>
        </table>
        {result && result.rows.length === 0 && !error && (
          <div className="data-empty muted">
            {searching ? (
              <>
                <strong className="data-empty-title">No rows contain “{search}”.</strong>
                <span>Search looks in every column. Check the spelling, or try a shorter piece of the text.</span>
                <button className="btn small" onClick={() => setSearchText('')}>
                  Clear search
                </button>
              </>
            ) : (
              <>
                <strong className="data-empty-title">This dataset has no rows.</strong>
                <span>The file was read, but it holds a header and no data. Fix the file and use Refresh, or open another one.</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
