import { useEffect, useMemo, useRef, useState } from 'react'
import { describeStep, type CleaningFix, type CleaningStep, type StepStatus } from '../../../shared/cleaning'
import { CATEGORY_LABEL as CATEGORY, insightsTable, SEVERITY_LABEL } from '../../../shared/insightExport'
import type { DatasetInfo, Insight, InsightCategory, InsightReport, InsightSeverity } from '../../../shared/types'
import { full } from '../lib/format'
import { CleaningDialog } from './CleaningDialog'
import { ExportNotice, useExport } from './ExportMenu'
import { CardSkeletons } from './Skeleton'
import './cleaning.css'

const SEVERITY: Record<InsightSeverity, { label: string; icon: string }> = {
  warning: { label: SEVERITY_LABEL.warning, icon: '▲' },
  notable: { label: SEVERITY_LABEL.notable, icon: '●' },
  info: { label: SEVERITY_LABEL.info, icon: '○' }
}

const SEVERITIES: InsightSeverity[] = ['warning', 'notable', 'info']

interface Props {
  dataset: DatasetInfo
  /** Changes whenever the dataset's rows were replaced (refresh, cleaning): the findings are looked up again. */
  revision?: number
  /** The dataset's cleaning steps (#65), in the order they apply, and what happened to each when they were last applied. */
  steps: CleaningStep[]
  status: StepStatus[]
  /** An import, refresh or cleaning run is in progress: the data cannot be changed now. */
  busy: boolean
  onOpen: (chart: NonNullable<Insight['chart']>) => void
  /** Offered when there is nothing to show: opens the Explore tab. */
  onExplore?: () => void
  /** Replaces the cleaning steps. Resolves to an error message to show, or `null` when it worked. */
  onCleaning: (steps: CleaningStep[]) => Promise<string | null>
}

export function InsightsView({ dataset, revision = 0, steps, status, busy, onOpen, onExplore, onCleaning }: Props): React.JSX.Element {
  const [report, setReport] = useState<InsightReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [severity, setSeverity] = useState<InsightSeverity | 'all'>('all')
  const [category, setCategory] = useState<InsightCategory | 'all'>('all')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [fixing, setFixing] = useState<CleaningFix | null>(null)
  const [refocus, setRefocus] = useState(0)
  const exporter = useExport()
  const panelHeading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let cancelled = false
    setReport(null)
    setError(null)
    setSeverity('all')
    setCategory('all')
    setExpanded({})
    window.sightline
      .insights(dataset.id)
      .then((r) => !cancelled && setReport(r))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [dataset.id, revision])

  // After a step is added or removed the control that had focus is gone (the findings are looked up again): land on the steps list.
  useEffect(() => {
    if (refocus > 0) (panelHeading.current ?? document.getElementById('tab-insights'))?.focus()
  }, [refocus])

  const categories = useMemo(() => [...new Set((report?.insights ?? []).map((i) => i.category))], [report])
  const shown = useMemo(
    () => (report?.insights ?? []).filter((i) => (severity === 'all' || i.severity === severity) && (category === 'all' || i.category === category)),
    [report, severity, category]
  )

  const panel =
    steps.length > 0 ? <CleaningSteps dataset={dataset} steps={steps} status={status} busy={busy} headingRef={panelHeading} onCleaning={onCleaning} onChanged={() => setRefocus((n) => n + 1)} /> : null
  const dialog = fixing && (
    <CleaningDialog
      dataset={dataset}
      fix={fixing}
      onClose={() => setFixing(null)}
      onApply={async (draft) => {
        // The same step may already be in the list, switched off (its finding came back): switch it on instead of adding a copy.
        const sameAs = (s: CleaningStep): boolean => {
          const { id: _i, enabled: _e, ...rest } = s
          const keys = new Set([...Object.keys(rest), ...Object.keys(draft)])
          return [...keys].every((k) => (rest as Record<string, unknown>)[k] === (draft as Record<string, unknown>)[k])
        }
        const off = steps.find((s) => s.enabled === false && sameAs(s))
        const err = await onCleaning(off ? steps.map((s) => (s === off ? { ...s, enabled: true } : s)) : [...steps, { id: crypto.randomUUID(), ...draft } as CleaningStep])
        if (!err) setRefocus((n) => n + 1)
        return err
      }}
    />
  )
  const frame = (content: React.JSX.Element): React.JSX.Element =>
    panel || dialog ? (
      <div className="insights">
        {panel}
        {content}
        {dialog}
      </div>
    ) : (
      content
    )

  if (error) return frame(<div className="notice error" role="alert">{error}</div>)
  if (!report) {
    return frame(
      <div aria-busy>
        <div className="muted pad" role="status">
          Looking for patterns in {dataset.name}…
        </div>
        <CardSkeletons count={3} className="insight-skeletons" />
      </div>
    )
  }

  const notes = report.notes.length > 0 && (
    <details className="insight-notes">
      <summary>About this analysis ({report.notes.length} note{report.notes.length === 1 ? '' : 's'})</summary>
      <ul>
        {report.notes.map((n, k) => (
          <li key={k}>{n}</li>
        ))}
      </ul>
    </details>
  )

  if (report.insights.length === 0) {
    return (
      <div className="insights">
        {panel}
        <div className="empty-state inline small">
          <h2>Nothing stands out</h2>
          <p>
            Sightline looked through {report.rows.toLocaleString('en-US')} rows and found no quality problems, strong relationships, group differences or trends. That is a fine result.
          </p>
          <p className="muted small-text">To look for something yourself, chart the fields in Explore, or check each column in Profile.</p>
          {onExplore && (
            <button className="btn" onClick={onExplore}>
              Open Explore
            </button>
          )}
        </div>
        {notes}
        {dialog}
      </div>
    )
  }

  const count = (s: InsightSeverity): number => report.insights.filter((i) => i.severity === s).length
  const isOpen = (i: Insight): boolean => expanded[i.id] ?? i.severity !== 'info'
  const setAll = (open: boolean): void => setExpanded(Object.fromEntries(shown.map((i) => [i.id, open])))

  return (
    <div className="insights">
      {panel}
      <p className="muted">
        {report.insights.length} finding{report.insights.length === 1 ? '' : 's'} from {report.rows.toLocaleString('en-US')} rows and {report.columns} fields: data quality, outliers, relationships, group differences and trends over time. These are leads to investigate, not conclusions.
      </p>

      <div className="insight-filters">
        <div className="segmented" role="group" aria-label="Filter by importance">
          <button className={severity === 'all' ? 'active' : ''} aria-pressed={severity === 'all'} onClick={() => setSeverity('all')}>
            All {report.insights.length}
          </button>
          {SEVERITIES.filter((s) => count(s) > 0).map((s) => (
            <button key={s} className={severity === s ? 'active' : ''} aria-pressed={severity === s} onClick={() => setSeverity(s)} title={SEVERITY[s].label}>
              <span aria-hidden>{SEVERITY[s].icon}</span> {SEVERITY[s].label} {count(s)}
            </button>
          ))}
        </div>
        {categories.length > 1 && (
          <select value={category} onChange={(e) => setCategory(e.target.value as InsightCategory | 'all')} aria-label="Filter by type">
            <option value="all">All types</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {CATEGORY[c]}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button
          className="btn small"
          disabled={exporter.busy || shown.length === 0}
          title="Save the findings listed below as a CSV file: title, type, importance, summary and the numbers behind each"
          onClick={() => void exporter.run(() => window.sightline.exportTable(insightsTable(shown), 'csv', `Findings - ${dataset.name.replace(/\.[^.\\/ ]+(?= \/ |$)/, '')}`))}
        >
          {exporter.busy ? 'Exporting…' : 'Export CSV'}
        </button>
        <button className="btn small ghost" onClick={() => setAll(true)}>
          Expand all
        </button>
        <button className="btn small ghost" onClick={() => setAll(false)}>
          Collapse all
        </button>
      </div>

      <ExportNotice status={exporter.status} onDismiss={exporter.dismiss} />
      {shown.length === 0 && (
        <div className="empty-state inline small">
          <h2>No findings match these filters</h2>
          <p>
            {report.insights.length} finding{report.insights.length === 1 ? ' is' : 's are'} hidden by the importance and type filters above.
          </p>
          <button
            className="btn"
            onClick={() => {
              setSeverity('all')
              setCategory('all')
            }}
          >
            Show all findings
          </button>
        </div>
      )}
      <ul>
        {shown.map((i) => {
          const open = isOpen(i)
          const hasMore = Boolean(i.facts?.length || i.examples?.length || i.advice)
          return (
            <li key={i.id} className={`insight ${i.severity}`}>
              <span className="sev" title={SEVERITY[i.severity].label}>
                <span aria-hidden>{SEVERITY[i.severity].icon}</span> {SEVERITY[i.severity].label}
              </span>
              <div className="body">
                <div className="cat">
                  {CATEGORY[i.category]}
                  {i.columns?.map((c) => (
                    <span key={c} className="tag">
                      {c}
                    </span>
                  ))}
                </div>
                <h3>{i.title}</h3>
                <p>{i.detail}</p>
                {open && (
                  <>
                    {i.facts && i.facts.length > 0 && (
                      <dl className="facts">
                        {i.facts.map((f) => (
                          <div key={f.label}>
                            <dt>{f.label}</dt>
                            <dd>{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {i.examples && i.examples.length > 0 && (
                      <div className="examples">
                        <span className="label">Examples</span>
                        <ul>
                          {i.examples.map((e, k) => (
                            <li key={k}>{e}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {i.advice && (
                      <p className="advice">
                        <strong>What to do</strong> {i.advice}
                      </p>
                    )}
                  </>
                )}
                {hasMore && (
                  <button className="btn small ghost toggle" aria-expanded={open} onClick={() => setExpanded((x) => ({ ...x, [i.id]: !open }))}>
                    {open ? 'Hide details' : 'Show details'}
                  </button>
                )}
              </div>
              {(i.chart || i.fixes?.length) && (
                <div className="fixes">
                  {i.fixes?.map((fix, k) => (
                    <button
                      key={fix.label}
                      className={`btn small${k === 0 ? ' primary' : ''}`}
                      disabled={busy}
                      title={describeStep({ id: '', ...fix.step } as CleaningStep)}
                      aria-label={`${fix.label}: ${i.title}`}
                      onClick={() => setFixing(fix)}
                    >
                      {fix.label}
                    </button>
                  ))}
                  {i.chart && (
                    <button className="btn small" onClick={() => onOpen(i.chart!)}>
                      Open chart
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {notes}
      <p className="muted small">Analysed in {report.ms < 1000 ? `${report.ms} ms` : `${(report.ms / 1000).toFixed(1)} s`}.</p>
      {dialog}
    </div>
  )
}

/** What a step did when it was last applied, as a badge and a short sentence. */
function stepEffect(step: CleaningStep, st: StepStatus | undefined): { badge?: { label: string; kind: StepStatus['state'] }; text: string } {
  const state = step.enabled === false ? 'off' : st?.state
  if (state === 'off') return { badge: { label: 'Off', kind: 'off' }, text: 'Switched off: the data is as if this step was not there.' }
  if (!st) return { text: 'Not applied yet.' }
  if (state === 'failed') return { badge: { label: 'Could not apply', kind: 'failed' }, text: `Could not apply: ${st.error ?? 'unknown problem'}. It stays in the list so you can remove it.` }
  if (state === 'unsupported') return { badge: { label: 'Not supported', kind: 'unsupported' }, text: 'This step comes from a newer version of Sightline. It is kept but not applied.' }
  if (state === 'noop') return { badge: { label: 'No effect', kind: 'noop' }, text: 'Nothing to change in the current data.' }
  const removed = Math.max(0, st.rowsBefore - st.rowsAfter)
  const parts = [
    removed > 0 ? `${full(removed)} row${removed === 1 ? '' : 's'} removed` : '',
    st.cellsChanged > 0 ? `${full(st.cellsChanged)} cell${st.cellsChanged === 1 ? '' : 's'} changed` : ''
  ].filter(Boolean)
  return { text: parts.length > 0 ? parts.join(' · ') : 'No rows or cells changed.' }
}

/** The "Cleaning steps (n)" list: each step can be switched off and on, or removed. Both re-apply the steps at once. */
function CleaningSteps({
  dataset,
  steps,
  status,
  busy,
  headingRef,
  onCleaning,
  onChanged
}: {
  dataset: DatasetInfo
  steps: CleaningStep[]
  status: StepStatus[]
  busy: boolean
  headingRef: React.RefObject<HTMLHeadingElement | null>
  onCleaning: (steps: CleaningStep[]) => Promise<string | null>
  onChanged: () => void
}): React.JSX.Element {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const disabled = busy || working
  // The rows the file had: what the first step that ran started from. With every step off the data is the file as it is.
  const original = status.find((s) => s.state === 'applied' || s.state === 'noop')?.rowsBefore ?? dataset.rowCount

  const change = async (next: CleaningStep[], moveFocus: boolean): Promise<void> => {
    setWorking(true)
    setError(null)
    try {
      const err = await onCleaning(next)
      if (err) setError(err)
      else if (moveFocus) onChanged()
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="cleaning-steps" aria-labelledby="cleaning-steps-title" data-cleaning-panel>
      <h2 id="cleaning-steps-title" ref={headingRef} tabIndex={-1}>
        Cleaning steps ({steps.length})
      </h2>
      <ol>
        {steps.map((step) => {
          const st = status.find((s) => s.id === step.id)
          const fx = stepEffect(step, st)
          const off = step.enabled === false
          const name = describeStep(step)
          return (
            <li key={step.id} className={`cleaning-step${off ? ' off' : ''}`}>
              <span className="what">{name}</span>
              <span className="effect">
                {fx.badge && <span className={`cleaning-badge ${fx.badge.kind}`}>{fx.badge.label}</span>}
                <span>{fx.text}</span>
              </span>
              <span className="controls">
                {st?.state !== 'unsupported' && <button
                  className="btn small cleaning-switch"
                  role="switch"
                  aria-checked={!off}
                  aria-label={name}
                  disabled={disabled}
                  onClick={() => void change(steps.map((s) => (s.id === step.id ? { ...s, enabled: off } : s)), false)}
                >
                  {off ? 'Off' : 'On'}
                </button>}
                <button className="btn small ghost" aria-label={`Remove step: ${name}`} disabled={disabled} onClick={() => void change(steps.filter((s) => s.id !== step.id), true)}>
                  Remove
                </button>
              </span>
            </li>
          )
        })}
      </ol>
      {error && (
        <div className="calc-error" role="alert">
          {error}
        </div>
      )}
      <p className="cleaning-foot" aria-live="polite">
        {full(dataset.rowCount)} of {full(Math.max(original, dataset.rowCount))} rows · the file on disk is never changed
      </p>
    </section>
  )
}
