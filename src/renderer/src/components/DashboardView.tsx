import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChartSpec, DashboardExportFormat, DatasetInfo, JoinDef } from '../../../shared/types'
import { cleanClickAction, effectiveClick } from '../../../shared/cardActions.ts'
import { parseJoinKey, sourceLabel } from '../../../shared/join'
import { snapshotName, type DashboardSnapshot } from '../../../shared/dashboardSnapshot.ts'
import { fitSpecToColumns } from '../../../shared/refresh'
import {
  CARD_PX,
  GRID_COLS,
  HEIGHTS,
  PAPER_CHART_PX,
  WIDTH_PRESETS,
  colsOf,
  customHeight,
  drawnHeight,
  indexOfItem,
  insertAfter,
  isTextBlock,
  layoutClass,
  moveBy,
  moveNextTo,
  newTextBlock,
  removeItem,
  resolveLayout,
  setLayout,
  setTextStyle,
  updateText,
  widthPatch,
  type CardHeight,
  type CardLayout,
  type TextBlock,
  type TextStyle
} from '../lib/dashLayout'
import { addFilters, mergeFilters, pickFilters, sharedKey, withFilters, type SharedFilters } from '../lib/sharedFilters'
import { sameHighlight, setClick, type Highlight } from '../lib/cardActions'
import { pinMatches, pinSource, type DashItem, type Pin } from '../lib/state'
import { describeFilter, FilterBar } from './FilterBar'
import { ChartView } from './ChartView'
import { ErrorBoundary } from './ErrorBoundary'
import { ExportMenu } from './ExportMenu'
import { ColumnsHandle, HeightHandle } from './ResizeHandle'
import { collectSnapshot, settleCharts } from '../lib/snapshotDom'
import { Icon } from './Icon'
import { RemovedNote } from './RemovedNote'

interface Props {
  pins: DashItem[]
  datasets: DatasetInfo[]
  onChange: (update: (items: DashItem[]) => DashItem[]) => void
  sharedFilters: SharedFilters
  onSharedFilters: (filters: SharedFilters) => void
  onOpenFiles: () => void
  onRecreateJoin: (def: JoinDef) => void
  /** Offered in the empty dashboard when a dataset is open: switches to Explore, where charts are built and pinned. */
  onExplore?: () => void
  /** A card's "Open in Explore" (#59): shows the card's chart, with the filters it is drawn with, in Explore on its dataset. */
  onOpenInExplore?: (datasetId: string, spec: Omit<ChartSpec, 'datasetId'>) => void
}

type Drop = { id: string; place: 'before' | 'after' } | null

const HEIGHT_LABEL: Record<CardHeight, string> = { normal: 'Normal', tall: 'Tall' }
const DRAG_TYPE = 'application/x-sightline-card'

export function DashboardView({ pins, datasets, onChange, sharedFilters, onSharedFilters, onOpenFiles, onRecreateJoin, onExplore, onOpenInExplore }: Props): React.JSX.Element {
  const [status, setStatus] = useState<string | null>(null)
  const [cross, setCross] = useState(false)
  // The marks a "highlight" card was last clicked on. Never saved: like a hover, it is for looking, not part of the dashboard.
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [announce, setAnnounce] = useState('')
  const [tables, setTables] = useState<ReadonlySet<string>>(new Set())
  const [dragId, setDragId] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  // The card whose options are open (one at a time). It is kept here, not in the card, so it stays open while a move re-inserts the card.
  const [menuFor, setMenuFor] = useState<string | null>(null)
  // The size a card is being dragged to. It is shown while the pointer is down and only saved (one undo step) when it is released.
  const [live, setLive] = useState<{ id: string; patch: CardLayout } | null>(null)
  // After a keyboard move React re-inserts the card's DOM node, which drops focus; put it back.
  const refocus = useRef<{ id: string; control: string } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  // Paper mode: the PDF export lays the dashboard out at the printed page width in the light theme, so the
  // capture is the on-screen layout rather than a re-flow done at print time (see the export-pdf handler).
  const [paper, setPaper] = useState(false)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const host = window as unknown as { __sightlinePrepare?: (on: boolean) => Promise<void>; __sightlineSnapshot?: () => Promise<DashboardSnapshot> }
    host.__sightlinePrepare = async (on) => {
      setPaper(on)
      await new Promise((r) => setTimeout(r, on ? 1200 : 0))
    }
    // The PNG and HTML exports read the dashboard while it is in paper mode (the main process switches it on first).
    host.__sightlineSnapshot = async () => {
      const el = root.current
      if (!el) throw new Error('The dashboard is not showing')
      await settleCharts(el)
      return collectSnapshot(el)
    }
    return () => {
      delete host.__sightlinePrepare
      delete host.__sightlineSnapshot
    }
  }, [])

  // The options close on a click outside them and on Escape (focus goes back to the button that opened them).
  useEffect(() => {
    if (menuFor === null) return
    const outside = (e: MouseEvent): void => {
      if (!(e.target as Element).closest?.('.card-more')) setMenuFor(null)
    }
    const escape = (e: KeyboardEvent): void => {
      // Escape anywhere in the card whose options are open (focus may be on its handle or its title, not in the options).
      if (e.key !== 'Escape' || !(e.target as Element).closest?.(`[data-item="${CSS.escape(menuFor)}"]`)) return
      e.preventDefault()
      setMenuFor(null)
      root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(menuFor)}"] [data-control="more"]`)?.focus()
    }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menuFor])

  useLayoutEffect(() => {
    const want = refocus.current
    if (!want) return
    refocus.current = null
    root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(want.id)}"] [data-control="${want.control}"]`)?.focus()
  }, [pins])

  const exportAs = async (format: 'pdf' | DashboardExportFormat): Promise<void> => {
    setExporting(true)
    setStatus(null)
    try {
      const name = snapshotName(new Date())
      if (format === 'pdf') {
        const path = await window.sightline.exportPdf(`${name}.pdf`)
        if (path) setStatus(`Saved ${path}`)
      } else {
        const r = await window.sightline.exportDashboard(format, name)
        if (r.status === 'saved') setStatus(`Saved ${r.file}${r.notes.length > 0 ? ` (${r.notes.join(' ')})` : ''}`)
        else if (r.status === 'failed') setStatus(`Export failed: ${r.error}`)
      }
    } catch (e) {
      setStatus(`Export failed: ${(e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`)
    } finally {
      setExporting(false)
      // The menu button was disabled while exporting, which drops keyboard focus; give it back.
      setTimeout(() => {
        if (document.activeElement === document.body) root.current?.querySelector<HTMLElement>('.export-menu > button')?.focus()
      }, 0)
    }
  }

  const titleOf = (item: DashItem): string => (isTextBlock(item) ? (item.style === 'heading' ? 'heading' : 'text block') : item.title)

  /** A chart card's dataset and what it is drawn with: the chart minus columns the data lost, and the filters (dashboard and its own) that apply. */
  const resolve = (pin: Pin) => {
    const ds = datasets.find((d) => pinMatches(pin, d))
    const shared = ds ? (sharedFilters[sharedKey(ds)] ?? []) : []
    const inherit = pin.inheritFilters !== false
    // Columns the data no longer has (a refreshed file, a file edited since the workspace was saved) are left out of the chart and named on the card; the pin itself keeps them.
    const fitted = ds ? fitSpecToColumns(pin.spec, ds.columns) : null
    const spec = fitted?.spec ?? pin.spec
    const merged = ds ? mergeFilters(shared, spec.filters, ds.columns.map((c) => c.name), inherit) : null
    return { ds, shared, inherit, fitted, spec, merged }
  }

  // The highlight stops when the card that set it is removed.
  const marks = highlight && pins.some((p) => p.id === highlight.source) ? highlight : null

  const move = (id: string, delta: number, control: string): void => {
    const from = indexOfItem(pins, id)
    const to = Math.max(0, Math.min(pins.length - 1, from + delta))
    if (from < 0 || to === from) return
    refocus.current = { id, control }
    onChange((items) => moveBy(items, id, delta))
    setAnnounce(`${titleOf(pins[from])} moved to position ${to + 1} of ${pins.length}`)
  }

  const addText = (style: TextStyle): void => {
    const id = crypto.randomUUID()
    refocus.current = { id, control: 'text' }
    onChange((items) => insertAfter(items, newTextBlock(id, style)))
  }

  const dragProps = (item: DashItem) => ({
    onDragOver: (e: React.DragEvent<HTMLElement>) => {
      if (!dragId || dragId === item.id) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      const r = e.currentTarget.getBoundingClientRect()
      // Side by side with others: the drop marker is at the card's left or right edge; a card that fills its row, above or below.
      const side = colsOf(item) < GRID_COLS ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height
      const place = side < 0.5 ? 'before' : 'after'
      setDrop((d) => (d && d.id === item.id && d.place === place ? d : { id: item.id, place }))
    },
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      if (!dragId) return
      e.preventDefault()
      if (drop && drop.id === item.id) {
        const from = dragId
        const target = drop
        onChange((items) => moveNextTo(items, from, target.id, target.place))
        setAnnounce(`${titleOf(pins[indexOfItem(pins, from)])} moved next to ${titleOf(item)}`)
      }
      setDragId(null)
      setDrop(null)
    }
  })

  // Cards showing their Table view instead of the chart: the table is the keyboard / screen-reader equivalent of the
  // canvas. Never saved with the workspace, and the PDF always draws the chart.
  const toggleTable = (id: string, on: boolean): void =>
    setTables((s) => {
      const next = new Set(s)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  /**
   * The card's toolbar: the drag handle, and one "Options" button for everything else (move, width, height, view, remove).
   * Both fade in when the card is pointed at or has keyboard focus (styles.css), so a card reads as its chart first; they stay
   * in the tab order and the options keep their labels, so nothing is lost to a keyboard or a screen reader.
   */
  const controls = (item: DashItem): React.JSX.Element => {
    const l = resolveLayout(item)
    const i = indexOfItem(pins, item.id)
    const name = titleOf(item)
    const cols = colsOf(showing(item))
    const card = isTextBlock(item) ? null : resolve(item)
    const open = menuFor === item.id
    const panel = `options-${item.id}`
    // Choosing a preset height gives up a dragged one.
    const heightSet = (h: CardHeight): void => onChange((items) => setLayout(items, item.id, { h, px: undefined }))
    return (
      <div className={`card-tools no-print${open ? ' open' : ''}`}>
        <button
          className="btn small ghost drag-handle"
          data-control="handle"
          draggable
          title="Drag to reorder, or use the arrow keys"
          aria-label={`Reorder ${name}. Drag, or use the arrow keys to move it`}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData(DRAG_TYPE, item.id)
            const card = e.currentTarget.closest('.dash-item')
            if (card) e.dataTransfer.setDragImage(card, 24, 16)
            setDragId(item.id)
          }}
          onDragEnd={() => {
            setDragId(null)
            setDrop(null)
          }}
          onKeyDown={(e) => {
            const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
            if (!delta) return
            e.preventDefault()
            move(item.id, delta, 'handle')
          }}
        >
          <Icon name="grip" />
        </button>
        <div className="card-more">
          <button
            className="btn small ghost"
            data-control="more"
            aria-expanded={open}
            aria-controls={open ? panel : undefined}
            aria-label={`Options for ${name}`}
            title="Move, resize, view as a table, set what clicking a mark does, open in Explore, remove"
            onClick={() => setMenuFor(open ? null : item.id)}
          >
            <Icon name="more" />
          </button>
          {open && (
            <div className="popover card-options" id={panel} role="group" aria-label={`Options for ${name}`}>
              <div className="opt-row">
                <span className="opt-label">Position</span>
                <span className="opt-controls">
                  <button className="btn small" data-control="earlier" disabled={i <= 0} aria-label={`Move ${name} earlier`} title="Move earlier" onClick={() => move(item.id, -1, 'earlier')}>
                    <Icon name="chevron-left" size={14} /> Earlier
                  </button>
                  <button className="btn small" data-control="later" disabled={i >= pins.length - 1} aria-label={`Move ${name} later`} title="Move later" onClick={() => move(item.id, 1, 'later')}>
                    Later <Icon name="chevron-right" size={14} />
                  </button>
                </span>
              </div>
              <div className="opt-row">
                <label className="opt-label" htmlFor={`${panel}-width`}>
                  Width
                </label>
                <select id={`${panel}-width`} data-control="width" value={cols} aria-label={`Width of ${name}`} onChange={(e) => onChange((items) => setLayout(items, item.id, widthPatch(Number(e.target.value))))}>
                  {!WIDTH_PRESETS.some((p) => p.cols === cols) && <option value={cols}>{cols} of 12 columns</option>}
                  {WIDTH_PRESETS.map((p) => (
                    <option key={p.cols} value={p.cols}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              {isTextBlock(item) ? (
                <div className="opt-row">
                  <span className="opt-label">Style</span>
                  <div className="segmented" role="group" aria-label="Text style">
                    {(['heading', 'text'] as TextStyle[]).map((s) => (
                      <button key={s} className={item.style === s ? 'active' : ''} aria-pressed={item.style === s} onClick={() => onChange((items) => setTextStyle(items, item.id, s))}>
                        {s === 'heading' ? 'Heading' : 'Text'}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div className="opt-row">
                    <span className="opt-label">Height</span>
                    <div className="segmented" role="group" aria-label={`Height of ${name}`}>
                      {HEIGHTS.map((h) => (
                        <button key={h} className={l.h === h && customHeight(item) === undefined ? 'active' : ''} aria-pressed={l.h === h && customHeight(item) === undefined} onClick={() => heightSet(h)}>
                          {HEIGHT_LABEL[h]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="opt-row">
                    <span className="opt-label">Show as</span>
                    <div className="segmented" role="group" aria-label={`View of ${name}`}>
                      {(['chart', 'table'] as const).map((v) => (
                        <button key={v} className={(v === 'table') === tables.has(item.id) ? 'active' : ''} aria-pressed={(v === 'table') === tables.has(item.id)} onClick={() => toggleTable(item.id, v === 'table')}>
                          {v === 'table' ? 'Table' : 'Chart'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="opt-row">
                    <label className="opt-label" htmlFor={`${panel}-click`}>
                      Click a mark
                    </label>
                    <select
                      id={`${panel}-click`}
                      data-control="click"
                      value={item.click ?? ''}
                      aria-label={`What clicking a mark on ${name} does`}
                      onChange={(e) => onChange((items) => setClick(items, item.id, cleanClickAction(e.target.value)))}
                    >
                      <option value="">{cross ? 'Filter other charts (dashboard switch)' : 'Nothing (dashboard switch)'}</option>
                      <option value="filter">Filter other charts</option>
                      <option value="highlight">Highlight related marks</option>
                      <option value="off">Nothing</option>
                    </select>
                  </div>
                  <div className="opt-row">
                    <button
                      className="btn small"
                      data-control="explore"
                      disabled={!card?.ds || !card.merged || !onOpenInExplore}
                      aria-label={`Open ${name} in Explore`}
                      title={card?.ds ? 'Show this chart, with the filters it is drawn with, in Explore' : 'Open its data first'}
                      onClick={() => {
                        if (!card?.ds || !card.merged) return
                        setMenuFor(null)
                        onOpenInExplore?.(card.ds.id, { ...card.spec, filters: card.merged.effective })
                      }}
                    >
                      Open in Explore
                    </button>
                  </div>
                </>
              )}
              <div className="opt-row">
                <button
                  className="btn small danger-text"
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    setMenuFor(null)
                    onChange((items) => removeItem(items, item.id))
                  }}
                >
                  Remove from the dashboard
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }

  /** The item as it looks right now: the size being dragged to, if any, over the saved one. */
  const showing = (item: DashItem): DashItem => (live && live.id === item.id ? { ...item, layout: { ...item.layout, ...live.patch } } : item)

  /** How many of the grid's 12 columns the card spans, as the CSS variable the grid reads and as `data-cols` for the exports. */
  const spanProps = (item: DashItem): { style: React.CSSProperties; 'data-cols': number } => {
    const cols = colsOf(showing(item))
    return { style: { '--cols': cols } as React.CSSProperties, 'data-cols': cols }
  }

  const itemClass = (item: DashItem): string => {
    const mark = drop && drop.id === item.id ? ` drop-${drop.place}` : ''
    return `dash-item ${layoutClass(showing(item))}${dragId === item.id ? ' dragging' : ''}${mark}`
  }

  /** Save a size change from a drag handle: live values only preview, the last one goes into the layout. */
  const dragSize = (id: string, patch: CardLayout, final: boolean): void => {
    if (!final) {
      setLive((l) => ({ id, patch: { ...(l && l.id === id ? l.patch : {}), ...patch } }))
      return
    }
    setLive(null)
    onChange((items) => setLayout(items, id, patch.px ? { ...patch, h: undefined } : patch))
  }

  const textCard = (block: TextBlock): React.JSX.Element => (
    <section className={`${itemClass(block)} text-card ${block.style}${block.text.trim() ? '' : ' blank'}`} key={block.id} data-item={block.id} {...spanProps(block)} {...dragProps(block)}>
      {controls(block)}
      {block.style === 'heading' ? (
        <input
          className="text-input"
          data-control="text"
          value={block.text}
          placeholder="Heading"
          aria-label="Heading text"
          onChange={(e) => onChange((items) => updateText(items, block.id, e.target.value))}
        />
      ) : (
        <textarea
          className="text-input"
          data-control="text"
          value={block.text}
          placeholder="Write a note…"
          aria-label="Text block"
          rows={Math.max(2, block.text.split('\n').length)}
          onChange={(e) => onChange((items) => updateText(items, block.id, e.target.value))}
        />
      )}
    </section>
  )

  const chartCard = (pin: Pin): React.JSX.Element => {
    const { ds, shared, inherit, fitted, spec, merged } = resolve(pin)
    // Pins on a joined dataset are keyed by its definition, so the join can be rebuilt from the pin.
    const join = ds ? null : parseJoinKey(pin.path)
    const click = effectiveClick(pin.click, cross)
    const patch = (fields: Partial<Pin>): void => onChange((items) => items.map((x) => (x.id === pin.id && !isTextBlock(x) ? { ...x, ...fields } : x)))
    return (
      <section className={`chart-card dash-card ${itemClass(pin)}`} key={pin.id} data-item={pin.id} {...spanProps(pin)} {...dragProps(pin)}>
        <header>
          <input
            className="title-input"
            value={pin.title}
            aria-label="Chart title"
            onChange={(e) => onChange((items) => items.map((x) => (x.id === pin.id ? { ...x, title: e.target.value } : x)))}
          />
        </header>
        {controls(pin)}
        {fitted && fitted.removed.length > 0 && <RemovedNote names={fitted.removed} what="This chart" />}
        {spec.filters.length > 0 && <p className="muted small-text">Filtered: {spec.filters.map((f) => describeFilter(f, ds?.columns)).join(' · ')}</p>}
        {merged && merged.inherited.length > 0 && (
          <p className="muted small-text inherited">
            <span className="marker">Dashboard</span> {merged.inherited.map((f) => describeFilter(f, ds?.columns)).join(' · ')}
          </p>
        )}
        {merged && merged.overridden.length > 0 && (
          <p className="muted small-text">
            Dashboard filter on {[...new Set(merged.overridden.map((f) => f.field))].join(', ')} overridden by this chart’s own filter
          </p>
        )}
        {merged && merged.ignored.length > 0 && (
          <p className="muted small-text">Dashboard filter on {[...new Set(merged.ignored.map((f) => f.field))].join(', ')} ignored: not in this data anymore</p>
        )}
        {shared.length > 0 && !inherit && <p className="muted small-text">Dashboard filters are off for this chart</p>}
        {(shared.length > 0 || !inherit) && (
          <label className="check small-text no-print">
            <input type="checkbox" checked={inherit} onChange={(e) => patch({ inheritFilters: e.target.checked })} />
            <span>Use dashboard filters</span>
          </label>
        )}
        {ds && merged ? (
          <ErrorBoundary compact title="This chart couldn’t be drawn" resetKey={[JSON.stringify(spec), JSON.stringify(merged.effective), ds.id, ds.columns]}>
            <ChartView
              spec={{ ...spec, datasetId: ds.id, filters: merged.effective }}
              dataset={ds}
              paper={paper}
              view={tables.has(pin.id) && !paper ? 'table' : 'chart'}
              title={pin.title}
              height={drawnHeight(customHeight(showing(pin)), paper)}
              highlight={marks && marks.key === sharedKey(ds) ? marks.filters : undefined}
              onPick={
                click === 'off'
                  ? undefined
                  : (pick) => {
                      const fresh = pickFilters(spec, ds.columns, pick)
                      if (fresh.length === 0) return
                      if (click === 'filter') {
                        // Filtering changes which marks there are, so a highlight of the old ones is let go.
                        setHighlight(null)
                        onSharedFilters(withFilters(sharedFilters, sharedKey(ds), addFilters(shared, fresh)))
                        return
                      }
                      // Clicking the highlighted mark again takes the highlight off.
                      const next: Highlight = { key: sharedKey(ds), source: pin.id, filters: fresh }
                      const off = sameHighlight(marks, next)
                      setHighlight(off ? null : next)
                      setAnnounce(off ? 'Highlight cleared' : `Highlighting ${fresh.map((f) => describeFilter(f, ds.columns)).join(' and ')} on the charts from ${ds.name}`)
                    }
              }
            />
          </ErrorBoundary>
        ) : join ? (
          <div className="chart-wrap">
            <div className="chart-msg">
              <span>
                This chart uses the join <b>{sourceLabel(pin.path)}</b>.
                <br />
                Open {sourceLabel(join.left)} and {sourceLabel(join.right)}, then{' '}
                <button className="btn small" onClick={() => onRecreateJoin(join)}>
                  Re-create join
                </button>
              </span>
            </div>
          </div>
        ) : (
          <div className="chart-wrap">
            <div className="chart-msg">
              <span>
                Open <b>{pinSource(pin)}</b> to show this chart.
                <br />
                <button className="btn small" onClick={onOpenFiles}>
                  Open files…
                </button>
              </span>
            </div>
          </div>
        )}
        <HeightHandle
          label={`Resize the height of ${pin.title || 'this chart'}`}
          min={CARD_PX.min}
          max={CARD_PX.max}
          value={customHeight(showing(pin))}
          onChange={(px, final) => dragSize(pin.id, { px }, final)}
          onReset={() => onChange((items) => setLayout(items, pin.id, { h: 'normal', px: undefined }))}
        />
        <ColumnsHandle
          label={`Resize the width of ${pin.title || 'this chart'}`}
          cols={colsOf(showing(pin))}
          onChange={(cols, final) => dragSize(pin.id, widthPatch(cols), final)}
        />
      </section>
    )
  }

  if (pins.length === 0) {
    return (
      <div className="empty-state inline">
        <h2>Your dashboard is empty</h2>
        <p>Build a chart in Explore and choose “Pin to dashboard” to collect it here. Pinned charts are saved with your workspace.</p>
        {onExplore ? (
          <button className="btn primary" onClick={onExplore}>
            Build a chart in Explore
          </button>
        ) : (
          <>
            <p className="muted small-text">Open a dataset first, then build a chart to pin.</p>
            <button className="btn primary" onClick={onOpenFiles}>
              Open data…
            </button>
          </>
        )}
      </div>
    )
  }

  const chartPins = pins.filter((p): p is Pin => !isTextBlock(p))
  const charts = chartPins.length
  const texts = pins.length - charts
  // One shared filter bar per open file (or worksheet) that has charts; filters follow the source, like pins do.
  const files = datasets.filter((d, i) => chartPins.some((p) => pinMatches(p, d)) && datasets.findIndex((x) => sharedKey(x) === sharedKey(d)) === i)
  const active = files.filter((d) => (sharedFilters[sharedKey(d)] ?? []).length > 0)

  return (
    <div className={paper ? 'dashboard paper' : 'dashboard'} ref={root}>
      <div className="dash-bar no-print">
        <span className="muted">
          {charts} chart{charts === 1 ? '' : 's'}
          {texts > 0 && ` · ${texts} text block${texts === 1 ? '' : 's'}`}
        </span>
        <div className="spacer" />
        {status && (
          <span className="muted small-text" role="status">
            {status}
          </span>
        )}
        <button className="btn small" onClick={() => addText('heading')}>
          Add heading
        </button>
        <button className="btn small" onClick={() => addText('text')}>
          Add text
        </button>
        <ExportMenu
          busy={exporting}
          items={[
            { label: 'PDF document', hint: 'A4 landscape; a card is never split across pages', onSelect: () => void exportAs('pdf') },
            { label: 'PNG image', hint: 'One picture of the whole dashboard, at 2x', onSelect: () => void exportAs('png') },
            { label: 'HTML page', hint: 'One self-contained file that opens offline', onSelect: () => void exportAs('html') }
          ]}
        />
      </div>
      <p className="hint no-print">
        Point at a card, or tab to it, to show its drag handle and its options (⋯). Drag the handle to reorder, or focus it and use the arrow keys. The page is a 12-column grid: drag a chart’s right edge to snap its width to whole columns (or use the arrow keys on that edge), and its bottom edge to make it any height. The options also set the width and a Tall height, switch to a table, choose what clicking a mark does (filter the other charts from the same file, highlight the matching marks on them, or nothing), open the chart in Explore, and remove the card. The PDF, PNG and HTML exports follow this layout, except that a chart is drawn at most {PAPER_CHART_PX}px tall there so a card fits on a PDF page.
      </p>
      {files.length > 0 && (
        <div className="shared-filters no-print">
          <div className="shared-head">
            <span className="muted small-text">Dashboard filters apply to every chart from the same file.</span>
            <label className="check small-text" title="The default for every chart. A chart’s own options (⋯) can filter, highlight or do nothing instead.">
              <input type="checkbox" checked={cross} onChange={(e) => setCross(e.target.checked)} />
              <span>Click a mark to filter other charts</span>
            </label>
          </div>
          {marks && (
            <div className="highlight-note">
              <span className="marker">Highlight</span>
              <span className="small-text">
                {marks.filters.map((f) => describeFilter(f, files.find((d) => sharedKey(d) === marks.key)?.columns)).join(' · ')} · from {chartPins.find((p) => p.id === marks.source)?.title || 'a chart'}
              </span>
              <button className="btn small ghost" onClick={() => setHighlight(null)}>
                Clear highlight
              </button>
            </div>
          )}
          {files.map((ds) => (
            <div className="shared-row" key={sharedKey(ds)}>
              {files.length > 1 && <span className="shared-file">{ds.name}</span>}
              <FilterBar dataset={ds} filters={sharedFilters[sharedKey(ds)] ?? []} onChange={(f) => onSharedFilters(withFilters(sharedFilters, sharedKey(ds), f))} />
            </div>
          ))}
        </div>
      )}
      {active.length > 0 && (
        <p className="print-only small-text shared-print">
          Dashboard filters: {active.map((ds) => `${files.length > 1 ? `${ds.name} — ` : ''}${(sharedFilters[sharedKey(ds)] ?? []).map((f) => describeFilter(f, ds.columns)).join(' · ')}`).join('; ')}
        </p>
      )}
      <div className="dash-grid">{pins.map((item) => (isTextBlock(item) ? textCard(item) : chartCard(item)))}</div>
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
    </div>
  )
}
