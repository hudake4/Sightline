import { useEffect, useRef, useState } from 'react'
import type { ColumnInfo, DatasetInfo, Filter } from '../../../shared/types'
import { full } from '../lib/format'

interface Props {
  dataset: DatasetInfo
  filters: Filter[]
  onChange: (filters: Filter[]) => void
}

/** A filter in words. Pass the dataset so a filter on a numeric code reads as its labels, not "2, 3". */
export function describeFilter(f: Filter, columns?: ColumnInfo[]): string {
  if (f.op === 'in') {
    const labels = columns?.find((c) => c.name === f.field)?.coded?.labels
    const v = (f.values ?? []).map((x) => (labels ? (labels[Number(x) - 1] ?? x) : x))
    return `${f.field}: ${v.length > 2 ? `${v.slice(0, 2).join(', ')} +${v.length - 2}` : v.join(', ')}`
  }
  const lo = f.min !== undefined ? (typeof f.min === 'number' ? full(f.min) : f.min) : null
  const hi = f.max !== undefined ? (typeof f.max === 'number' ? full(f.max) : f.max) : null
  if (lo !== null && hi !== null) return `${f.field}: ${lo} to ${hi}`
  return lo !== null ? `${f.field} ≥ ${lo}` : `${f.field} ≤ ${hi}`
}

export function FilterBar({ dataset, filters, onChange }: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  return (
    <div className="filter-bar">
      <span className="label">Filters</span>
      {filters.map((f, i) => (
        <span className="chip" key={`${f.field}-${i}`}>
          {describeFilter(f, dataset.columns)}
          <button aria-label={`Remove filter on ${f.field}`} onClick={() => onChange(filters.filter((_, j) => j !== i))}>
            ×
          </button>
        </span>
      ))}
      <div className="popover-anchor">
        <button ref={opener} className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
          + Add filter
        </button>
        {open && (
          <FilterEditor
            dataset={dataset}
            onClose={(refocus) => {
              setOpen(false)
              if (refocus) opener.current?.focus()
            }}
            onApply={(f) => {
              onChange([...filters.filter((x) => !(x.field === f.field && x.op === f.op)), f])
              setOpen(false)
              opener.current?.focus()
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

/** onClose(true) when the editor was dismissed from the keyboard or its own buttons (focus goes back to the button that opened it); false when the user clicked elsewhere. */
function FilterEditor({ dataset, onApply, onClose }: { dataset: DatasetInfo; onApply: (f: Filter) => void; onClose: (refocus: boolean) => void }): React.JSX.Element {
  const [field, setField] = useState(dataset.columns[0]?.name ?? '')
  const col = dataset.columns.find((c) => c.name === field)
  // `value` is what the filter carries (the number for a code), `label` what the person sees.
  const [values, setValues] = useState<{ value: string; label: string }[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  // A code is a category with numbers for names: pick from its labels instead of typing a range.
  const range = (col?.kind === 'numeric' || col?.kind === 'temporal') && !col.coded

  useEffect(() => {
    setPicked(new Set())
    setSearch('')
    setMin('')
    setMax('')
    if (col?.coded) return setValues(col.coded.labels.map((label, i) => ({ value: String(i + 1), label })))
    if (!col || range) return setValues([])
    let cancelled = false
    void window.sightline.distinctValues(dataset.id, col.name, 200).then((v) => !cancelled && setValues(v.map((x) => ({ value: x, label: x }))))
    return () => {
      cancelled = true
    }
  }, [dataset.id, col, range])

  useEffect(() => {
    const away = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose(false)
    }
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose(true)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [onClose])

  // Keyboard users arrive in the popover instead of being left on the button that opened it.
  useEffect(() => ref.current?.querySelector('select')?.focus(), [])

  const shown = values.filter((v) => v.label.toLowerCase().includes(search.toLowerCase()))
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
          <input className="search" placeholder="Search values" aria-label="Search values" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="value-list">
            {shown.map((v) => (
              <label key={v.value} className="check">
                <input
                  type="checkbox"
                  checked={picked.has(v.value)}
                  onChange={(e) => {
                    const next = new Set(picked)
                    if (e.target.checked) next.add(v.value)
                    else next.delete(v.value)
                    setPicked(next)
                  }}
                />
                <span>{v.label}</span>
              </label>
            ))}
            {shown.length === 0 && <div className="muted pad">No values</div>}
          </div>
        </>
      )}
      <div className="popover-actions">
        <button className="btn small ghost" onClick={() => onClose(true)}>
          Cancel
        </button>
        <button className="btn small primary" disabled={!valid} onClick={apply}>
          Apply
        </button>
      </div>
    </div>
  )
}
