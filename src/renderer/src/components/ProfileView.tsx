import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ColumnProfile, DatasetInfo, DatasetProfile } from '../../../shared/types'
import { compact, dateText, full, kindGlyph, percent } from '../lib/format'
import { applyOrder, isCustom, loadProfileOrder, moveBy, moveNextTo, orderKey, saveProfileOrder } from '../lib/profileOrder'
import { Icon } from './Icon'
import { CardSkeletons } from './Skeleton'

const DRAG_TYPE = 'application/x-sightline-column-card'

type Drop = { name: string; place: 'before' | 'after' } | null

/** What a column card needs to be dragged, moved with the arrow keys, and to show where a drag would land. */
interface Reorder {
  position: number
  count: number
  dragging: boolean
  drop: 'before' | 'after' | null
  onDragStart: (e: React.DragEvent<HTMLElement>) => void
  onDragEnd: () => void
  onDragOver: (e: React.DragEvent<HTMLElement>) => void
  onDrop: (e: React.DragEvent<HTMLElement>) => void
  onMove: (delta: number) => void
}

export function ProfileView({ dataset, onExplore }: { dataset: DatasetInfo; onExplore: (column: ColumnProfile) => void }): React.JSX.Element {
  const [profile, setProfile] = useState<DatasetProfile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = orderKey(dataset)
  // The order the person gave the cards (remembered per file); `undefined` is the dataset's own order.
  const [saved, setSaved] = useState<string[] | undefined>(() => loadProfileOrder(key))
  const [dragName, setDragName] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop>(null)
  const [announce, setAnnounce] = useState('')
  // After a keyboard move React re-inserts the card's DOM node, which drops focus; put it back on the handle.
  const refocus = useRef<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSaved(loadProfileOrder(key))
    setDragName(null)
    setDrop(null)
  }, [key])

  useLayoutEffect(() => {
    const want = refocus.current
    if (!want) return
    refocus.current = null
    grid.current?.querySelector<HTMLElement>(`[data-column="${CSS.escape(want)}"] .drag-handle`)?.focus()
  }, [saved])

  useEffect(() => {
    let cancelled = false
    setProfile(null)
    setError(null)
    window.sightline
      .profile(dataset.id)
      .then((p) => !cancelled && setProfile(p))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [dataset.id])

  if (error) return <div className="notice error" role="alert">{error}</div>
  if (!profile) {
    return (
      <div className="profile" aria-busy>
        <div className="sr-only" role="status">
          Profiling {dataset.name}…
        </div>
        <CardSkeletons count={4} className="stat-row" />
        <CardSkeletons count={Math.min(6, Math.max(3, dataset.columns.length))} className="col-grid" />
      </div>
    )
  }

  const cells = profile.rowCount * profile.columns.length
  const missing = profile.columns.reduce((s, c) => s + c.nulls, 0)

  const names = profile.columns.map((c) => c.name)
  const byName = new Map(profile.columns.map((c) => [c.name, c]))
  const order = applyOrder(names, saved)
  const custom = isCustom(order, names)

  const commit = (next: string[]): void => {
    setSaved(next)
    saveProfileOrder(key, isCustom(next, names) ? next : null)
  }
  const move = (name: string, delta: number): void => {
    const next = moveBy(order, name, delta)
    if (next === order) return
    refocus.current = name
    commit(next)
    setAnnounce(`${name} moved to position ${next.indexOf(name) + 1} of ${next.length}`)
  }
  const reset = (): void => {
    setSaved(undefined)
    saveProfileOrder(key, null)
    setAnnounce('Cards back in column order')
  }
  const endDrag = (): void => {
    setDragName(null)
    setDrop(null)
  }

  const reorderFor = (name: string, i: number): Reorder => ({
    position: i + 1,
    count: order.length,
    dragging: dragName === name,
    drop: drop?.name === name ? drop.place : null,
    onDragStart: (e) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(DRAG_TYPE, name)
      const card = e.currentTarget.closest('.col-card')
      if (card) e.dataTransfer.setDragImage(card, 24, 16)
      setDragName(name)
    },
    onDragEnd: endDrag,
    onDragOver: (e) => {
      if (!dragName || dragName === name) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      const r = e.currentTarget.getBoundingClientRect()
      // The cards sit side by side, so the marker is at the card's left or right edge.
      const place = (e.clientX - r.left) / r.width < 0.5 ? 'before' : 'after'
      setDrop((d) => (d && d.name === name && d.place === place ? d : { name, place }))
    },
    onDrop: (e) => {
      if (!dragName) return
      e.preventDefault()
      if (drop && drop.name === name) {
        const next = moveNextTo(order, dragName, name, drop.place)
        if (next !== order) {
          commit(next)
          setAnnounce(`${dragName} moved next to ${name}`)
        }
      }
      endDrag()
    },
    onMove: (delta) => move(name, delta)
  })

  return (
    <div className="profile">
      <div className="stat-row">
        <Stat label="Rows" value={full(profile.rowCount)} />
        <Stat label="Columns" value={String(profile.columns.length)} />
        <Stat label="Missing cells" value={cells ? percent(missing / cells, missing / cells < 0.1 ? 1 : 0) : '0%'} />
        <Stat label="Duplicate rows" value={full(profile.duplicateRows)} />
      </div>
      {custom && (
        <div className="col-order-bar">
          <button className="btn small ghost" title="Put the cards back in the order of the columns in the file" onClick={reset}>
            Reset card order
          </button>
        </div>
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
      <div className="col-grid" ref={grid}>
        {order.map((name, i) => (
          <ColumnCard key={name} col={byName.get(name) as ColumnProfile} total={profile.rowCount} onExplore={() => onExplore(byName.get(name) as ColumnProfile)} reorder={reorderFor(name, i)} />
        ))}
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  )
}

function ColumnCard({ col, total, onExplore, reorder }: { col: ColumnProfile; total: number; onExplore: () => void; reorder: Reorder }): React.JSX.Element {
  const complete = total ? col.count / total : 1
  const cls = `col-card${reorder.dragging ? ' dragging' : ''}${reorder.drop ? ` drop-${reorder.drop}` : ''}`
  return (
    <article className={cls} data-column={col.name} onDragOver={reorder.onDragOver} onDrop={reorder.onDrop}>
      <header>
        <button
          className="btn small ghost drag-handle"
          draggable
          title="Drag to reorder, or use the arrow keys"
          aria-label={`Reorder ${col.name}, card ${reorder.position} of ${reorder.count}. Drag, or use the arrow keys to move it`}
          onDragStart={reorder.onDragStart}
          onDragEnd={reorder.onDragEnd}
          onKeyDown={(e) => {
            const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0
            if (!delta) return
            e.preventDefault()
            reorder.onMove(delta)
          }}
        >
          <Icon name="grip" />
        </button>
        <span className={`glyph ${col.kind}`} aria-hidden>
          {kindGlyph(col.kind)}
        </span>
        <h3 title={col.name}>{col.name}</h3>
        <span className="type">{col.type.toLowerCase()}</span>
      </header>

      <div className="complete" title={`${full(col.nulls)} missing`}>
        <div className="meter" aria-hidden>
          <span style={{ width: `${complete * 100}%` }} />
        </div>
        <span className="muted small-text">
          {col.nulls === 0 ? 'Complete' : `${percent(1 - complete, 1 - complete < 0.1 ? 1 : 0)} missing`} · {full(col.distinct)} distinct
        </span>
      </div>

      {col.histogram && <Spark counts={col.histogram.counts} label={`Distribution of ${col.name}`} />}
      {col.top && <TopValues col={col} />}

      <dl className="facts">
        {col.kind === 'numeric' && (
          <>
            <Fact k="Min" v={full(col.min as number)} />
            <Fact k="Median" v={full(col.median)} />
            <Fact k="Mean" v={full(col.mean)} />
            <Fact k="Max" v={full(col.max as number)} />
            <Fact k="Std dev" v={full(col.stddev)} />
            <Fact k="Outliers" v={col.outliers ? full(col.outliers) : '0'} />
          </>
        )}
        {col.kind === 'temporal' && (
          <>
            <Fact k="From" v={col.min === null || col.min === undefined ? '–' : dateText(col.min)} />
            <Fact k="To" v={col.max === null || col.max === undefined ? '–' : dateText(col.max)} />
          </>
        )}
      </dl>
      <button className="btn small" aria-label={`Explore ${col.name}`} onClick={onExplore}>
        Explore
      </button>
    </article>
  )
}

function Fact({ k, v }: { k: string; v: string }): React.JSX.Element {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  )
}

function Spark({ counts, label }: { counts: number[]; label: string }): React.JSX.Element {
  const max = Math.max(...counts, 1)
  const w = 240
  const h = 52
  const gap = 2
  const bw = (w - gap * (counts.length - 1)) / counts.length
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} preserveAspectRatio="none">
      {counts.map((c, i) => {
        const bh = Math.max(c > 0 ? 2 : 0, (c / max) * h)
        return <rect key={i} x={i * (bw + gap)} y={h - bh} width={bw} height={bh} rx={1.5} />
      })}
    </svg>
  )
}

function TopValues({ col }: { col: ColumnProfile }): React.JSX.Element {
  const max = Math.max(...(col.top ?? []).map((t) => t.count), 1)
  return (
    <ul className="top-values">
      {col.top?.slice(0, 5).map((t) => (
        <li key={t.value}>
          <span className="tv-name" title={t.value}>
            {t.value}
          </span>
          <span className="meter" aria-hidden>
            <span style={{ width: `${(t.count / max) * 100}%` }} />
          </span>
          <span className="tv-count">{compact(t.count)}</span>
        </li>
      ))}
    </ul>
  )
}
