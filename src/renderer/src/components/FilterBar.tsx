import { useEffect, useRef, useState } from 'react'
import type { DatasetInfo, Filter } from '../../../shared/types'
import { full } from '../lib/format'

interface Props {
  dataset: DatasetInfo
  filters: Filter[]
  onChange: (filters: Filter[]) => void
}

export function describeFilter(f: Filter): string {
  if (f.op === 'in') {
    const v = f.values ?? []
    return `${f.field}: ${v.length > 2 ? `${v.slice(0, 2).join(', ')} +${v.length - 2}` : v.join(', ')}`
  }
  const lo = f.min !== undefined ? (typeof f.min === 'number' ? full(f.min) : f.min) : null
  const hi = f.max !== undefined ? (typeof f.max === 'number' ? full(f.max) : f.max) : null
  if (lo !== null && hi !== null) return `${f.field}: ${lo} to ${hi}`
  return lo !== null ? `${f.field} ≥ ${lo}` : `${f.field} ≤ ${hi}`
}

export function FilterBar({ dataset, filters, onChange }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <div className="filter-bar">
      <span className="label">Filters</span>
      {filters.map((f, i) => (
        <span className="chip" key={`${f.field}-${i}`}>
          {describeFilter(f)}
          <button aria-label={`Remove filter on ${f.field}`} onClick={() => onChange(filters.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
      <div className="popover-anchor">
        <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          + Add filter
        </button>
        {open && (
          <FilterEditor
            dataset={dataset}
            onClose={() => setOpen(false)}
            onApply={(f) => {
              onChange([...filters.filter((x) => !(x.field === f.field && x.op === f.op)), f])
              setOpen(false)
            }}
          />
        )}
      </div>
      {filters.length > 0 && (
        <button className="btn small ghost" onClick={() => onChange([])}>
          Clear all
        </button>
      )}
    </div>
  )
}

function FilterEditor({ dataset, onApply, onClose }: { dataset: DatasetInfo; onApply: (f: Filter) => void; onClose: () => void }): React.JSX.Element {
  const [field, setField] = useState(dataset.columns[0]?.name ?? '')
  const col = dataset.columns.find((c) => c.name === field)
  const [values, setValues] = useState<string[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const range = col?.kind === 'numeric' || col?.kind === 'temporal'

  useEffect(() => {
    setPicked(new Set())
    setSearch('')
    setMin('')
    setMax('')
    if (!col || range) return setValues([])
    let cancelled = false
    void window.sightline.distinctValues(dataset.id, col.name, 200).then((v) => !cancelled && setValues(v))
    return () => {
      cancelled = true
    }
  }, [dataset.id, col, range])

  useEffect(() => {
    const away = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [onClose])

  const shown = values.filter((v) => v.toLowerCase().includes(search.toLowerCase()))
  const valid = range ? min !== '' || max !== '' : picked.size > 0

  const apply = (): void => {
    if (!col) return
    if (range) {
      const conv = (s: string): number | string | undefined => (s === '' ? undefined : col.kind === 'numeric' ? Number(s) : s)
      onApply({ field, op: 'range', min: conv(min), max: conv(max) })
    } else onApply({ field, op: 'in', values: [...picked] })
  }

  return (
    <div className="popover" ref={ref} role="dialog" aria-label="Add filter">
      <label className="field-label">
        Field
        <select value={field} onChange={(e) => setField(e.target.value)}>
          {dataset.columns.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </select>
      </label>
      {range ? (
        <div className="row-2">
          <label className="field-label">
            From
            <input type={col?.kind === 'temporal' ? 'date' : 'number'} value={min} onChange={(e) => setMin(e.target.value)} />
          </label>
          <label className="field-label">
            To
            <input type={col?.kind === 'temporal' ? 'date' : 'number'} value={max} onChange={(e) => setMax(e.target.value)} />
          </label>
        </div>
      ) : (
        <>
          <input className="search" placeholder="Search values" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="value-list">
            {shown.map((v) => (
              <label key={v} className="check">
                <input
                  type="checkbox"
                  checked={picked.has(v)}
                  onChange={(e) => {
                    const next = new Set(picked)
                    if (e.target.checked) next.add(v)
                    else next.delete(v)
                    setPicked(next)
                  }}
                />
                <span>{v}</span>
              </label>
            ))}
            {shown.length === 0 && <div className="muted pad">No values</div>}
          </div>
        </>
      )}
      <div className="popover-actions">
        <button className="btn small ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn small primary" disabled={!valid} onClick={apply}>
          Apply
        </button>
      </div>
    </div>
  )
}
