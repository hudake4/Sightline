import { useEffect, useState } from 'react'
import type { DatasetInfo, JoinDef, JoinPreview, JoinType } from '../../../shared/types'
import { JOIN_TYPES, sourceKey } from '../../../shared/join'
import { rovingKeyDown, useDialog } from '../lib/a11y'
import { full, kindGlyph } from '../lib/format'
import './JoinDialog.css'

interface Props {
  datasets: DatasetInfo[]
  /** Dataset preselected on the left. */
  leftId: string | null
  onCancel: () => void
  onCreated: (dataset: DatasetInfo) => void
}

type Keys = JoinDef['keys']

const TYPE_HELP: Record<JoinType, (l: string, r: string) => string> = {
  inner: () => 'Only rows whose key is in both datasets.',
  left: (l, r) => `Every row of ${l}, with ${r} columns where the key matches.`,
  right: (l, r) => `Every row of ${r}, with ${l} columns where the key matches.`,
  full: () => 'Every row of both; columns from the side without a match are empty.'
}

export function JoinDialog({ datasets, leftId, onCancel, onCreated }: Props): React.JSX.Element {
  const [lid, setLid] = useState(() => leftId ?? datasets[0]?.id ?? '')
  const [rid, setRid] = useState(() => [...datasets].reverse().find((d) => d.id !== lid)?.id ?? lid)
  const [type, setType] = useState<JoinType>('left')
  const [keys, setKeys] = useState<Keys>([])
  const [preview, setPreview] = useState<JoinPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const dialog = useDialog(onCancel)

  const left = datasets.find((d) => d.id === lid)
  const right = datasets.find((d) => d.id === rid)
  const def: JoinDef | null = left && right && keys.length > 0 ? { left: sourceKey(left), right: sourceKey(right), keys, type } : null
  const defKey = JSON.stringify(def)

  useEffect(() => {
    if (!left || !right) return
    let cancelled = false
    void suggestKeys(left, right).then((k) => !cancelled && setKeys(k))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lid, rid])

  useEffect(() => {
    if (!def) {
      setPreview(null)
      setError(null)
      return
    }
    let cancelled = false
    setLoading(true)
    window.sightline
      .joinPreview(def)
      .then((p) => {
        if (cancelled) return
        setPreview(p)
        setError(null)
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setPreview(null)
        setError(cleanError(e))
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defKey])

  const create = async (): Promise<void> => {
    if (!def) return
    setCreating(true)
    try {
      onCreated(await window.sightline.createJoin(def))
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setCreating(false)
    }
  }

  // Keys belong to the datasets they were picked for; drop them in the same update so no stale pair is previewed.
  const pickSide = (set: (id: string) => void, id: string): void => {
    setKeys([])
    set(id)
  }

  const setKey = (i: number, side: 'left' | 'right', name: string): void => setKeys((k) => k.map((p, j) => (j === i ? { ...p, [side]: name } : p)))
  const L = left?.name ?? 'left'
  const R = right?.name ?? 'right'

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={dialog} className="join-dialog" role="dialog" aria-modal="true" aria-labelledby="join-title" tabIndex={-1}>
        <header className="join-head">
          <h2 id="join-title">Join datasets</h2>
          <div className="spacer" />
          <button className="ds-close" aria-label="Close" onClick={onCancel}>
            ×
          </button>
        </header>

        <div className="join-sides">
          <label className="field-label">
            Left
            <select value={lid} autoFocus onChange={(e) => pickSide(setLid, e.target.value)}>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field-label">
            Right
            <select value={rid} onChange={(e) => pickSide(setRid, e.target.value)}>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="join-type">
          <div className="segmented" role="radiogroup" aria-label="Join type" onKeyDown={(e) => rovingKeyDown(e, '[role=radio]', true)}>
            {JOIN_TYPES.map((t) => (
              <button key={t} role="radio" aria-checked={type === t} tabIndex={type === t ? 0 : -1} className={type === t ? 'active' : ''} onClick={() => setType(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <span className="muted small-text">{TYPE_HELP[type](L, R)}</span>
        </div>

        <div className="join-keys">
          <span className="field-label">Match rows where</span>
          {keys.map((k, i) => (
            <div className="join-key" key={i}>
              <select aria-label={`Left key ${i + 1}`} value={k.left} onChange={(e) => setKey(i, 'left', e.target.value)}>
                {left?.columns.filter((c) => !c.coded).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <span className="muted">=</span>
              <select aria-label={`Right key ${i + 1}`} value={k.right} onChange={(e) => setKey(i, 'right', e.target.value)}>
                {right?.columns.filter((c) => !c.coded).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              {keys.length > 1 && (
                <button className="btn small ghost" aria-label={`Remove key ${i + 1}`} onClick={() => setKeys((ks) => ks.filter((_, j) => j !== i))}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {left && right && keys.length > 0 && (
            <button className="link small-text" onClick={() => setKeys((ks) => [...ks, { left: left.columns[0].name, right: right.columns[0].name }])}>
              + Add key
            </button>
          )}
        </div>

        {error && (
          <div className="notice error join-error" role="alert">
            {error}
          </div>
        )}

        {preview && !error && (
          <>
            <div className="join-stats">
              <Stat label="Matched" value={preview.matched} />
              <Stat label={`Only in ${L}`} value={preview.leftOnly} />
              <Stat label={`Only in ${R}`} value={preview.rightOnly} />
              <Stat label="Result rows" value={preview.resultRows} warn={preview.warnings.length > 0} />
            </div>
            <p className="muted small-text">
              {L} has {full(preview.leftRows)} rows and {R} has {full(preview.rightRows)}.
              {preview.renamed.length > 0 && <> Renamed because both have them: {preview.renamed.map((r) => `${r.from} → ${r.to}`).join(', ')}.</>}
            </p>
            {preview.warnings.map((w) => (
              <div key={w} className="notice warn join-warn" role="status">
                {w}
              </div>
            ))}
            <div className="table-scroll join-preview" tabIndex={0} role="region" aria-label="Preview of the joined rows">
              <table className="grid">
                <thead>
                  <tr>
                    {preview.columns.map((c) => (
                      <th key={c.name} className={c.kind === 'numeric' ? 'num' : ''}>
                        <span className="glyph" aria-hidden>
                          {kindGlyph(c.kind)}
                        </span>{' '}
                        {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r, i) => (
                    <tr key={i}>
                      {preview.columns.map((c) => {
                        const v = r[c.name]
                        return (
                          <td key={c.name} className={c.kind === 'numeric' ? 'num' : ''}>
                            {v === null || v === undefined ? <span className="null">null</span> : c.kind === 'numeric' ? full(Number(v)) : String(v)}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        <footer className="join-foot">
          {loading && <span className="muted small-text">Checking the join…</span>}
          <div className="spacer" />
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn primary" disabled={!preview || !!error || loading || creating || preview.resultRows === 0} onClick={() => void create()}>
            {creating ? 'Joining…' : 'Create joined dataset'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }): React.JSX.Element {
  return (
    <div className={`stat join-stat ${warn ? 'warn' : ''}`}>
      <div className="stat-value">{full(value)}</div>
      <div className="stat-label">{label}</div>
    </div>
  )
}

/** Same-named columns of the same kind, preferring the one closest to unique on the right (a lookup key). */
async function suggestKeys(left: DatasetInfo, right: DatasetInfo): Promise<Keys> {
  const lower = (s: string): string => s.toLowerCase()
  const leftCols = left.columns.filter((c) => !c.coded)
  const rightCols = right.columns.filter((c) => !c.coded)
  const match = (name: string): DatasetInfo['columns'][number] | undefined => rightCols.find((c) => lower(c.name) === lower(name))
  const common = leftCols.filter((c) => match(c.name)?.kind === c.kind)
  if (common.length === 0) {
    const l = leftCols[0]
    const r = rightCols.find((c) => c.kind === l.kind) ?? rightCols[0]
    return l && r ? [{ left: l.name, right: r.name }] : []
  }
  let best = common[0]
  try {
    const profile = await window.sightline.profile(right.id)
    const distinct = (name: string): number => profile.columns.find((c) => lower(c.name) === lower(name))?.distinct ?? 0
    best = common.reduce((a, b) => (distinct(b.name) > distinct(a.name) ? b : a))
  } catch {
    /* fall back to the first shared column */
  }
  return [{ left: best.name, right: match(best.name)!.name }]
}

function cleanError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
