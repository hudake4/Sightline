import { useEffect, useId, useMemo, useState } from 'react'
import { describeStep, type CleaningFix, type CleaningPreview, type CleaningStepDraft } from '../../../shared/cleaning'
import type { DatasetInfo } from '../../../shared/types'
import { useDialog } from '../lib/a11y'
import { full } from '../lib/format'
import { isSuperseded, useQueryChannel } from '../lib/queryChannel'
import '../calc.css'
import './cleaning.css'

interface Props {
  dataset: DatasetInfo
  /** The finding's suggestion; the user can still change its options before applying. */
  fix: CleaningFix
  /** Adds the step. Resolves to an error message to show in the dialog, or `null` when it worked (the dialog then closes). */
  onApply: (draft: CleaningStepDraft) => Promise<string | null>
  onClose: () => void
}

type FillMode = 'value' | 'mean' | 'median' | 'mostCommon'

const FILL_LABEL: Record<FillMode, string> = {
  value: 'A value I type',
  mean: 'The average',
  median: 'The median',
  mostCommon: 'The most common value'
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** The signed change of a row count, with a real minus sign: "−66", "+0". */
const delta = (before: number, after: number): string => `${after < before ? '−' : after > before ? '+' : '±'}${full(Math.abs(after - before))}`

/** What the engine writes for an empty value and for a row a step removes in a preview's examples. */
const EMPTY = '(empty)'
const REMOVED = '(removed)'

/** An example value: empty values are dimmed, and spaces at either end are marked (`·`) so "North " and "North" can be told apart. */
function ExampleValue({ text }: { text: string }): React.JSX.Element {
  if (text === '' || text === EMPTY || text === REMOVED) return <span className="null">{text === '' ? EMPTY : text}</span>
  const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, '']
  if (!lead && !trail) return <>{text}</>
  const marks = (s: string): string => s.replace(/ /g, '·').replace(/\t/g, '⇥').replace(/[\r\n]/g, '↵')
  return (
    <>
      {lead && <span className="ws" title="Spaces before the text">{marks(lead)}</span>}
      {body}
      {trail && <span className="ws" title="Spaces after the text">{marks(trail)}</span>}
    </>
  )
}

export function CleaningDialog({ dataset, fix, onApply, onClose }: Props): React.JSX.Element {
  const titleId = useId()
  const resultId = useId()
  const [applying, setApplying] = useState(false)
  // Escape, like the backdrop and Cancel, does nothing while Apply runs: closing then would lose a failure to apply.
  const dialog = useDialog(applying ? undefined : onClose)
  const channel = useQueryChannel('cleaning')

  // The options the user may change: only a fill has any.
  const fill = fix.step.kind === 'fillMissing' ? fix.step : null
  const columnName = 'column' in fix.step ? fix.step.column : undefined
  const columnKind = dataset.columns.find((c) => c.name === columnName)?.kind
  const numeric = columnKind === 'numeric'
  const temporal = columnKind === 'temporal'
  const [mode, setMode] = useState<FillMode>(fill?.with ?? 'median')
  const [value, setValue] = useState(fill?.value === undefined ? '' : String(fill.value))
  const modes = useMemo<FillMode[]>(() => (numeric ? ['median', 'mean', 'mostCommon', 'value'] : ['value', 'mostCommon']), [numeric])

  /** The step to preview and apply, or null while the options are incomplete (a fill with a value but no value typed). */
  const draft = useMemo<CleaningStepDraft | null>(() => {
    if (!fill) return fix.step
    if (mode !== 'value') return { kind: 'fillMissing', column: fill.column, with: mode }
    const text = value.trim()
    if (text === '') return null
    // A number column takes the typed value as a number so the preview does not fail on its text form.
    return { kind: 'fillMissing', column: fill.column, with: 'value', value: numeric && Number.isFinite(Number(text)) ? Number(text) : text }
  }, [fix.step, fill, mode, value, numeric])
  const draftKey = draft ? JSON.stringify(draft) : ''

  // The preview belongs to the draft it was computed for, so a stale one is never shown (or applied) after an option changes.
  const [shown, setShown] = useState<{ key: string; preview: CleaningPreview } | null>(null)
  const [applyError, setApplyError] = useState<string | null>(null)

  // Debounced, cancellable: typing in the value box replaces the query still running, and closing the dialog cancels it.
  useEffect(() => {
    setApplyError(null)
    if (!draft) return
    let cancelled = false
    const timer = setTimeout(() => {
      window.sightline
        .previewCleaning(dataset.id, draft, channel)
        .then((preview) => !cancelled && setShown({ key: draftKey, preview }))
        .catch((e: unknown) => {
          if (cancelled || isSuperseded(e)) return
          setShown({ key: draftKey, preview: { ok: false, error: errorText(e) } })
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.sightline.cancelQueries(channel)
    }
    // `draft` is derived from `draftKey`; depending on the key keeps an unchanged draft from restarting the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset.id, draftKey, channel])

  const preview = draft && shown?.key === draftKey ? shown.preview : null
  const loading = draft !== null && preview === null
  const changes = preview?.ok === true && (preview.rowsAfter !== preview.rowsBefore || preview.cellsChanged > 0)
  const canApply = draft !== null && changes && !applying
  // Steps that remove rows list the rows (After would only repeat "(removed)" in every line).
  const removal = preview?.ok === true && preview.examples.length > 0 && preview.examples.every((x) => x.after === REMOVED)

  const apply = async (): Promise<void> => {
    if (!draft || !canApply) return
    setApplying(true)
    setApplyError(null)
    try {
      const err = await onApply(draft)
      if (err) setApplyError(err)
      else onClose()
    } catch (e) {
      setApplyError(errorText(e))
    } finally {
      setApplying(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !applying && onClose()}>
      <div
        ref={dialog}
        className="modal cleaning-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={resultId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void apply()
        }}
      >
        <h2 id={titleId}>{fix.label.replace(/…$/, '')}</h2>
        <p className="muted small-text cleaning-what">
          {describeStep({ id: '', ...(draft ?? fix.step) } as Parameters<typeof describeStep>[0])}. Your file on disk is never changed; you can switch this step off or remove it at any time.
        </p>

        {fill && (
          <div className="cleaning-options">
            <label className="field-label">
              Fill empty {fill.column} with
              <select value={mode} onChange={(e) => setMode(e.target.value as FillMode)}>
                {modes.map((m) => (
                  <option key={m} value={m}>
                    {FILL_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            {mode === 'value' && (
              <label className="field-label">
                Value
                <input className="text-input" value={value} maxLength={200} placeholder={numeric ? '0' : temporal ? 'YYYY-MM-DD' : 'Unknown'} onChange={(e) => setValue(e.target.value)} />
              </label>
            )}
          </div>
        )}

        <div id={resultId} className="cleaning-result" aria-live="polite" aria-busy={loading}>
          {!draft ? (
            <span className="muted">{temporal ? 'Type a date, such as 2024-01-31, to see what would change.' : 'Type a value to see what would change.'}</span>
          ) : preview === null ? (
            <span className="muted cleaning-loading">
              Checking what would change… <span className="chart-loading static" aria-hidden />
            </span>
          ) : !preview.ok ? (
            <div className="calc-error" role="alert">
              {preview.error}
            </div>
          ) : (
            <>
              <dl className="cleaning-stats">
                <div>
                  <dt>Rows</dt>
                  <dd>
                    {preview.rowsAfter === preview.rowsBefore ? (
                      <>
                        {full(preview.rowsBefore)} <span className="muted">(no change)</span>
                      </>
                    ) : (
                      <>
                        {full(preview.rowsBefore)} → {full(preview.rowsAfter)} <span className="cleaning-delta">({delta(preview.rowsBefore, preview.rowsAfter)})</span>
                      </>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Cells changed</dt>
                  <dd>{full(preview.cellsChanged)}</dd>
                </div>
              </dl>
              {!changes && <p className="muted">Nothing would change, so there is nothing to apply.</p>}
              {preview.examples.length > 0 && (
                <table className={`grid cleaning-examples${removal ? ' removal' : ''}`}>
                  <caption>{removal ? 'Rows that would be removed' : 'Examples'}</caption>
                  <thead>
                    <tr>
                      <th>{removal ? 'Row' : 'Before'}</th>
                      {!removal && <th>After</th>}
                      <th className="num">{removal ? 'Copies' : 'Rows'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.examples.map((x, i) => (
                      <tr key={i}>
                        <td>
                          <ExampleValue text={x.before} />
                        </td>
                        {!removal && (
                          <td>
                            <ExampleValue text={x.after} />
                          </td>
                        )}
                        <td className="num">{full(x.rows)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {preview.warnings.length > 0 && (
                <div className="notice warn cleaning-warnings" role="status">
                  {preview.warnings.map((w) => (
                    <div key={w}>{w}</div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {applyError && (
          <div className="calc-error" role="alert">
            {applyError}
          </div>
        )}
        <footer className="modal-actions">
          <div className="spacer" />
          <button className="btn small ghost" onClick={onClose} disabled={applying}>
            Cancel
          </button>
          <button className="btn small primary" disabled={!canApply} onClick={() => void apply()} title="Ctrl+Enter">
            {applying ? 'Applying…' : 'Apply'}
          </button>
        </footer>
      </div>
    </div>
  )
}
