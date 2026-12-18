import { useEffect, useId, useRef, useState } from 'react'
import type { CalcCheck, CalcField, DatasetInfo } from '../../../shared/types'
import { useDialog } from '../lib/a11y'
import { full, kindGlyph } from '../lib/format'
import '../calc.css'

interface Props {
  dataset: DatasetInfo
  /** The field being edited; omitted for a new one. */
  field?: CalcField
  /** Fields the expression may use (calculated fields after the edited one are left out). */
  available: string[]
  onSave: (field: CalcField) => Promise<string | null>
  onDelete?: () => Promise<string | null>
  onClose: () => void
}

const REFERENCE: [string, string[]][] = [
  [
    'Numbers',
    [
      '+ - * / %',
      'ABS(x)',
      'ROUND(x, digits)',
      'TRUNC(x, digits)',
      'CEIL(x)',
      'FLOOR(x)',
      'SIGN(x)',
      'MOD(x, y)',
      'SQRT(x)',
      'LN(x)',
      'LOG(x)',
      'EXP(x)',
      'POWER(x, y)',
      'GREATEST(a, b, …)',
      'LEAST(a, b, …)',
      'CLAMP(x, low, high)',
      'BIN(x, size)',
      'PI()',
      'SIN(r)  COS(r)  TAN(r)',
      'ASIN(x)  ACOS(x)  ATAN(x)',
      'ATAN2(y, x)',
      'DEGREES(r)  RADIANS(d)'
    ]
  ],
  ['Logic', ['= <> < <= > >=', 'AND  OR  NOT', 'x IS NULL', "x IN ('a', 'b')", 'IF(test, then, else)', 'CASE WHEN test THEN a ELSE b END', 'COALESCE(a, b, …)', 'IFNULL(x, fallback)', 'ZN(x)', 'NULLIF(x, y)', 'ISNULL(x)']],
  ['Text', ['a || b', 'UPPER(s)', 'LOWER(s)', 'TRIM(s)', 'LENGTH(s)', 'SUBSTR(s, start, length)', 'LEFT(s, n)', 'RIGHT(s, n)', 'REPLACE(s, find, with)', 'CONTAINS(s, part)', 'STARTSWITH(s, part)', 'ENDSWITH(s, part)', 'FIND(s, part)', 'SPLIT(s, delimiter, n)', 'CONCAT(a, b, …)', "LPAD(s, 5, '0')", 'RPAD(s, width, fill)', 'REVERSE(s)']],
  ['Patterns', ["REGEXP_MATCH(s, 'pattern')", "REGEXP_EXTRACT(s, 'pattern', group)", "REGEXP_REPLACE(s, 'pattern', with)"]],
  [
    'Dates',
    [
      'YEAR(d)',
      'QUARTER(d)',
      'MONTH(d)',
      'WEEK(d)',
      'DAY(d)',
      'WEEKDAY(d)',
      'HOUR(d)',
      'MONTHNAME(d)',
      'DAYNAME(d)',
      "DATETRUNC('month', d)",
      "DATEPART('year', d)",
      "DATEDIFF('day', start, end)",
      "DATEADD('month', 3, d)",
      'MAKEDATE(year, month, day)',
      'ENDOFMONTH(d)',
      'TODAY()',
      'NOW()'
    ]
  ],
  ['Convert and test', ['NUMBER(x)', 'TEXT(x)', 'DATE(x)', 'ISNUMBER(x)', 'ISDATE(x)']]
]

const ref = (name: string): string => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `[${name.replace(/]/g, ']]')}]`)

export function CalcFieldDialog({ dataset, field, available, onSave, onDelete, onClose }: Props): React.JSX.Element {
  const [name, setName] = useState(field?.name ?? '')
  const [expression, setExpression] = useState(field?.expression ?? '')
  const [check, setCheck] = useState<CalcCheck | null>(null)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const exprRef = useRef<HTMLTextAreaElement>(null)
  const titleId = useId()
  const dialog = useDialog(onClose)

  // Live check, debounced so typing stays smooth; stale answers are ignored.
  useEffect(() => {
    setSaveError(null)
    if (!expression.trim()) {
      setCheck(null)
      setChecking(false)
      return
    }
    let cancelled = false
    setChecking(true)
    const timer = setTimeout(() => {
      window.sightline
        .checkCalculatedField(dataset.id, { name, expression }, field?.name)
        .then((c) => !cancelled && setCheck(c))
        .catch((e: unknown) => !cancelled && setCheck({ ok: false, target: 'expression', error: e instanceof Error ? e.message : String(e) }))
        .finally(() => !cancelled && setChecking(false))
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [dataset.id, field?.name, name, expression])

  const nameError = check && !check.ok && check.target === 'name' ? check.error : null
  const exprError = check && !check.ok && check.target === 'expression' ? check : null
  const canSave = !!name.trim() && !!check?.ok && !checking && !saving

  const run = async (action: () => Promise<string | null>): Promise<void> => {
    setSaving(true)
    setSaveError(null)
    try {
      const err = await action()
      if (err) setSaveError(err)
      else onClose()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }
  const save = (): void => {
    if (canSave) void run(() => onSave({ name: name.trim(), expression }))
  }

  const insert = (text: string): void => {
    const el = exprRef.current
    const start = el?.selectionStart ?? expression.length
    const end = el?.selectionEnd ?? expression.length
    setExpression(expression.slice(0, start) + text + expression.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + text.length, start + text.length)
    })
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        className="modal calc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save()
        }}
      >
        <h2 id={titleId}>{field ? 'Edit calculated field' : 'New calculated field'}</h2>
        <label className="field-label">
          Name
          <input className="text-input" value={name} autoFocus={!field} maxLength={64} placeholder="margin" aria-invalid={!!nameError} onChange={(e) => setName(e.target.value)} />
        </label>
        {nameError && <div className="calc-error" role="alert">{nameError}</div>}
        <label className="field-label">
          Expression
          <textarea
            ref={exprRef}
            className="calc-expr"
            value={expression}
            autoFocus={!!field}
            rows={4}
            spellCheck={false}
            placeholder="profit / sales"
            aria-invalid={!!exprError}
            onChange={(e) => setExpression(e.target.value)}
          />
        </label>
        <div className="calc-tools">
          <select value="" aria-label="Insert field" onChange={(e) => e.target.value && insert(ref(e.target.value))}>
            <option value="">Insert field…</option>
            {available.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span className="muted small-text">Fields with spaces go in [brackets], text in 'single quotes'. Dividing by zero gives an empty value.</span>
        </div>
        <details className="calc-ref">
          <summary>Functions and operators</summary>
          <div className="calc-ref-grid">
            {REFERENCE.map(([group, items]) => (
              <div key={group}>
                <h4>{group}</h4>
                {items.map((i) => (
                  <code key={i}>{i}</code>
                ))}
              </div>
            ))}
          </div>
        </details>

        <div className="calc-result" aria-live="polite">
          {!expression.trim() ? (
            <span className="muted">Type an expression to see a preview.</span>
          ) : exprError ? (
            <div className="calc-error" role="alert">
              {exprError.error}
              {exprError.at !== undefined && <Pointer text={expression} at={exprError.at} />}
            </div>
          ) : check?.ok ? (
            <>
              <div className="calc-type">
                <span className={`glyph ${check.kind}`} aria-hidden>
                  {kindGlyph(check.kind)}
                </span>
                <span>
                  {check.kind === 'numeric' ? 'Measure' : 'Dimension'} · {check.type.toLowerCase()} · {full(check.nonNull)} of {full(check.total)} rows have a value
                </span>
                {checking && <span className="chart-loading static" aria-label="Checking" />}
              </div>
              <div className="calc-preview" tabIndex={0} role="region" aria-label="Preview of the first rows">
                <table className="grid">
                  <thead>
                    <tr>
                      {check.columns.map((c, i) => (
                        <th key={i} className={i === check.columns.length - 1 ? 'calc-col' : ''}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {check.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((v, j) => (
                          <td key={j} className={j === r.length - 1 ? 'calc-col' : ''}>
                            {v === null ? <span className="null">null</span> : typeof v === 'number' ? full(v) : String(v)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <span className="muted">Checking…</span>
          )}
        </div>

        {saveError && (
          <div className="calc-error" role="alert">
            {saveError}
          </div>
        )}
        <footer className="modal-actions">
          {onDelete &&
            (confirmDelete ? (
              <button className="btn small danger" disabled={saving} onClick={() => void run(onDelete)}>
                Confirm delete
              </button>
            ) : (
              <button className="btn small ghost" onClick={() => setConfirmDelete(true)}>
                Delete field
              </button>
            ))}
          <div className="spacer" />
          <button className="btn small ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn small primary" disabled={!canSave} onClick={save} title="Ctrl+Enter">
            {saving ? 'Saving…' : field ? 'Save changes' : 'Add field'}
          </button>
        </footer>
      </div>
    </div>
  )
}

/** The expression around an error with the offending character marked. */
function Pointer({ text, at }: { text: string; at: number }): React.JSX.Element {
  const from = Math.max(0, at - 30)
  return (
    <code className="calc-pointer">
      {from > 0 && '…'}
      {text.slice(from, at)}
      <mark>{text[at] ?? ' '}</mark>
      {text.slice(at + 1, at + 30)}
      {at + 30 < text.length && '…'}
    </code>
  )
}
