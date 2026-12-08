import {
  sanitizeCleaningSteps,
  type CleaningMode,
  type CleaningPreview,
  type CleaningResult,
  type CleaningStep,
  type CleaningStepDraft,
  type StepStatus
} from '../shared/cleaning.ts'
import { isSuperseded } from '../shared/queryChannel.ts'
import type { ColumnKind, DatasetInfo } from '../shared/types'
import { rebase } from './calcFields.ts'
import { dateFromText, numberFromText, variantKey } from './cleanSql.ts'
import { get, ident, kindOf, lit, run, type Dataset } from './db.ts'

// Data cleaning (#65): steps such as "remove duplicate rows" or "convert amount to numbers", applied without ever
// touching the imported table:
//
//   TABLE t_1          the data as imported (the "file in memory"); never modified
//   TABLE t_1_clean    t_1 with every enabled step applied; exists only while at least one step applies
//   VIEW  t_1_calc     code layers + calculated fields (calcFields.ts), over t_1_clean when it exists
//
// The cleaned copy is a table, not a view: Insights, charts and the Data tab scan it many times, and a view would redo
// the dedupe window, the text conversions and the spelling join on every query. The price is a second copy of the
// data in memory for a cleaned dataset. Steps change rarely, so rebuilding the copy from t_1 on every change costs
// about as much as an import, and undoing, removing or switching off a step is just another rebuild.
//
// Each step is one SQL layer over the previous one. The first layer adds the row's position in the file (rowid) as a
// hidden column, every step passes it through, and the copy is written in that order, so removing rows never
// reshuffles the rest. Steps are rules, not value snapshots ("most common spelling wins", "fill with the median"), so
// re-applying them after a Refresh or on opening a workspace follows the new data.

const MAX_STEPS = 100
const ROW = '__sl_row'
const MAX_CHANGE_EXAMPLES = 8
const MAX_ROW_EXAMPLES = 3
const KNOWN = new Set(['removeDuplicates', 'convertType', 'mergeVariants', 'fillMissing', 'dropMissing'])

interface Col {
  name: string
  type: string
  kind: ColumnKind
}

/** One SQL layer. `column` is set for steps that rewrite one column in place (its changed cells are counted). */
interface Layer {
  sql: string
  column?: string
  /** The step changes the column's type, so every value it had counts as changed. */
  retyped?: boolean
}

type Outcome = Layer | { state: 'noop' | 'failed'; error: string }

/** The step list as last applied, and whether the cleaned copy exists. */
interface Cleaning {
  steps: CleaningStep[]
  clean: boolean
}

const cleanings = new WeakMap<Dataset, Cleaning>()
const queues = new WeakMap<Dataset, Promise<unknown>>()

const fmt = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 4 })
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0].replace(/^[\w ]*Error: /, '')
const rawOf = (ds: Dataset): string => ds.base ?? ds.table
const cte = (i: number): string => `__sl_s${i}`
const shown = (v: unknown): string => (v === null || v === undefined ? '(empty)' : String(v))

function info(ds: Dataset): DatasetInfo {
  const { table: _t, base: _b, profile: _p, ...rest } = ds
  return rest
}

/** Runs one change of a dataset's cleaning at a time: they share the staging table. */
function serial<T>(ds: Dataset, fn: () => Promise<T>): Promise<T> {
  const p = (queues.get(ds) ?? Promise.resolve()).then(fn, fn)
  queues.set(ds, p.catch(() => undefined))
  return p
}

async function describe(table: string): Promise<Col[]> {
  return (await run(`DESCRIBE ${table}`)).map((r) => ({ name: String(r.column_name), type: String(r.column_type), kind: kindOf(String(r.column_type)) }))
}

/** A name for the hidden row-position column that no real column has (DuckDB compares names case-insensitively). */
function rowKey(cols: Col[]): string {
  const taken = new Set(cols.map((c) => c.name.toLowerCase()))
  let name = ROW
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${ROW}_${i}`
  return name
}

// ---------------------------------------------------------------------------
// Building the layers
// ---------------------------------------------------------------------------

const noun = (to: 'number' | 'date'): string => (to === 'date' ? 'dates' : 'numbers')
const statLabel = { mean: 'average', median: 'median', mostCommon: 'most common value' } as const
const statSql = { mean: 'avg', median: 'median', mostCommon: 'mode' } as const

/** The SQL of one step over the layer `prev`, or why it does not apply. Updates `cols` to the types the step leaves. */
async function stepLayer(step: CleaningStep, cols: Col[], prev: string, key: string): Promise<Outcome> {
  if (step.kind === 'removeDuplicates') {
    // Keeps the first copy. PARTITION BY treats NULLs as equal, like the DISTINCT * that Profile and Insights count with.
    const all = cols.map((c) => ident(c.name)).join(', ')
    return { sql: `SELECT * FROM ${prev} QUALIFY row_number() OVER (PARTITION BY ${all} ORDER BY ${ident(key)}) = 1` }
  }
  const col = cols.find((c) => c.name === step.column)
  if (!col) return { state: 'failed', error: `${step.column} is no longer in the data` }
  const c = ident(col.name)
  switch (step.kind) {
    case 'convertType': {
      const target: ColumnKind = step.to === 'date' ? 'temporal' : 'numeric'
      if (col.kind === target) return { state: 'noop', error: `${col.name} already holds ${noun(step.to)}` }
      if (col.kind !== 'text') return { state: 'failed', error: `${col.name} is not a text column` }
      const expr = step.to === 'date' ? dateFromText(c) : numberFromText(c)
      col.type = step.to === 'date' ? 'DATE' : 'DOUBLE'
      col.kind = target
      return { sql: `SELECT * REPLACE (${expr} AS ${c}) FROM ${prev}`, column: col.name, retyped: true }
    }
    case 'mergeVariants': {
      if (col.type !== 'VARCHAR') return { state: 'failed', error: `${col.name} is not a text column` }
      // Within each spelling key, the most frequent spelling wins (ties: the alphabetically first).
      const map = `SELECT k, first(v ORDER BY n DESC, v) canon FROM (SELECT ${c} v, ${variantKey(c)} k, count(*) n FROM ${prev} WHERE ${c} IS NOT NULL GROUP BY 1, 2) GROUP BY k HAVING count(*) > 1`
      return { sql: `SELECT p.* REPLACE (COALESCE(m.canon, p.${c}) AS ${c}) FROM ${prev} p LEFT JOIN (${map}) m ON ${variantKey(`p.${c}`)} = m.k`, column: col.name }
    }
    case 'fillMissing': {
      let fill: string
      if (step.with === 'value') {
        const literal = typeof step.value === 'number' ? String(step.value) : lit(String(step.value ?? ''))
        const [r] = await run(`SELECT TRY_CAST(${literal} AS ${col.type}) IS NULL bad`)
        if (r.bad) return { state: 'failed', error: `“${step.value}” is not a valid value for ${col.name} (${col.type})` }
        fill = `CAST(${literal} AS ${col.type})`
      } else {
        if (step.with !== 'mostCommon' && col.kind !== 'numeric') return { state: 'failed', error: `${col.name} does not hold numbers, so it has no ${statLabel[step.with]}` }
        // Cast back to the column's type, so a whole-number column stays whole (the average is rounded).
        fill = `CAST((SELECT ${statSql[step.with]}(${c}) FROM ${prev}) AS ${col.type})`
      }
      return { sql: `SELECT * REPLACE (COALESCE(${c}, ${fill}) AS ${c}) FROM ${prev}`, column: col.name }
    }
    case 'dropMissing':
      return { sql: `SELECT * FROM ${prev} WHERE ${c} IS NOT NULL` }
  }
  return { state: 'failed', error: 'Unknown step' }
}

interface Planned {
  status: StepStatus
  /** Index of the layer the step's counts are read after. */
  at: number
  applied: boolean
}

interface Built {
  key: string
  /** Layer 0 reads the source table and adds the row position. */
  layers: Layer[]
  /** The source table's columns. */
  cols: Col[]
  steps: Planned[]
}

async function plan(from: string, cols: Col[], list: CleaningStep[]): Promise<Built> {
  const key = rowKey(cols)
  // rowid is the row's position in a table; a real column named "rowid" would hide it.
  const position = cols.some((c) => c.name.toLowerCase() === 'rowid') ? 'row_number() OVER () - 1' : 'rowid'
  const layers: Layer[] = [{ sql: `SELECT *, ${position} AS ${ident(key)} FROM ${from}` }]
  const tracked = cols.map((c) => ({ ...c }))
  const steps: Planned[] = []
  for (const step of list) {
    const status: StepStatus = { id: step.id, state: 'applied', rowsBefore: 0, rowsAfter: 0, cellsChanged: 0 }
    const skip = (state: StepStatus['state'], error?: string): void => {
      steps.push({ status: { ...status, state, ...(error ? { error } : {}) }, at: layers.length - 1, applied: false })
    }
    if (!KNOWN.has(step.kind)) {
      skip('unsupported', 'This step comes from a newer version of Sightline')
      continue
    }
    if (step.enabled === false) {
      skip('off')
      continue
    }
    let out: Outcome
    try {
      out = await stepLayer(step, tracked, cte(layers.length - 1), key)
    } catch (e) {
      if (isSuperseded(e)) throw e
      out = { state: 'failed', error: reason(e) }
    }
    if ('sql' in out) {
      layers.push(out)
      steps.push({ status, at: layers.length - 1, applied: true })
    } else skip(out.state, out.error)
  }
  return { key, layers, cols, steps }
}

const withClause = (b: Built, materialized = false): string =>
  `WITH ${b.layers.map((l, i) => `${cte(i)} AS ${materialized ? 'MATERIALIZED ' : ''}(${l.sql})`).join(', ')}`

/**
 * FROM/WHERE over the cells layer i changed in its column: values that differ from layer i-1 (compared as text), or,
 * when the step changes the column's type, every value it had (each one is rewritten).
 */
const changedCells = (b: Built, i: number): string => {
  const { column, retyped } = b.layers[i]
  const c = ident(column!)
  const changed = retyped ? `p.${c} IS NOT NULL` : `CAST(p.${c} AS VARCHAR) IS DISTINCT FROM CAST(q.${c} AS VARCHAR)`
  return `FROM ${cte(i - 1)} p JOIN ${cte(i)} q USING (${ident(b.key)}) WHERE ${changed}`
}

/** Fills in every step's row and cell counts, and returns the number of rows after the last layer. */
async function measure(b: Built): Promise<number> {
  const parts = b.layers.map((l, i) => {
    const rows = `(SELECT count(*) FROM ${cte(i)})::DOUBLE r${i}`
    return l.column ? `${rows}, (SELECT count(*) ${changedCells(b, i)})::DOUBLE c${i}` : rows
  })
  const [r] = await run(`${withClause(b, true)} SELECT ${parts.join(', ')}`)
  for (const s of b.steps) {
    s.status.rowsAfter = Number(r[`r${s.at}`])
    s.status.rowsBefore = s.applied ? Number(r[`r${s.at - 1}`]) : s.status.rowsAfter
    s.status.cellsChanged = s.applied && b.layers[s.at].column ? Number(r[`c${s.at}`]) : 0
  }
  return Number(r[`r${b.layers.length - 1}`])
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

type Applied = { ok: true; status: StepStatus[]; calcFailures: { name: string; error: string }[] } | { ok: false; error: string }

/**
 * Rebuilds the cleaned copy from the imported table with `list`, moves the calculated-field view onto it and updates
 * the row count. The copy is built under `<raw>_clean_next` and checked against the calculated fields before it
 * replaces `<raw>_clean`, so a refusal (strict mode) leaves everything as it was.
 */
async function applySteps(ds: Dataset, list: CleaningStep[], mode: CleaningMode): Promise<Applied> {
  const raw = rawOf(ds)
  const next = `${raw}_clean_next`
  const clean = `${raw}_clean`
  const rawCols = await describe(raw)
  const b = await plan(raw, rawCols, list)
  let rows: number
  try {
    rows = await measure(b)
    if (b.layers.length > 1) {
      const k = ident(b.key)
      await run(`CREATE OR REPLACE TABLE ${next} AS ${withClause(b)} SELECT * EXCLUDE (${k}) FROM ${cte(b.layers.length - 1)} ORDER BY ${k}`)
    }
  } catch (e) {
    await run(`DROP TABLE IF EXISTS ${next}`)
    if (isSuperseded(e) || mode === 'strict') throw e
    // Restoring must not fail: fall back to the data as imported and report the steps that were meant to apply.
    for (const s of b.steps) {
      if (s.applied) Object.assign(s, { applied: false, status: { ...s.status, state: 'failed', error: reason(e) } })
      s.at = 0
    }
    b.layers.length = 1
    rows = await measure(b)
  }

  const active = b.layers.length > 1
  const moved = await rebase(ds, active ? next : raw, active ? await describe(next) : rawCols, mode)
  if (!moved.ok) {
    await run(`DROP TABLE IF EXISTS ${next}`)
    return { ok: false, error: `This would stop the calculated field “${moved.field}” working: ${moved.error} Edit or delete it first.` }
  }
  if (active) {
    // Queries that run in between can fail on the missing table; the app blocks cleaning while it is busy.
    await run(`DROP TABLE IF EXISTS ${clean}`)
    await run(`ALTER TABLE ${next} RENAME TO ${clean}`)
    await moved.apply(clean)
  } else {
    await moved.apply()
    await run(`DROP TABLE IF EXISTS ${next}`)
    await run(`DROP TABLE IF EXISTS ${clean}`)
  }
  ds.rowCount = rows
  cleanings.set(ds, { steps: list, clean: active })
  return { ok: true, status: b.steps.map((s) => s.status), calcFailures: moved.failures }
}

/**
 * Replaces a dataset's cleaning steps (all of them, in order, including those switched off) and rebuilds its cleaned
 * copy from the imported data. A step that no longer applies (its column is gone, say) is reported in `status` and
 * skipped; the others still apply. `strict` (the default) refuses when a calculated field would stop working;
 * `restore` leaves such fields out and reports them in `calcFailures`.
 */
export async function setCleaningSteps(id: string, steps: CleaningStep[], mode: CleaningMode = 'strict'): Promise<CleaningResult> {
  try {
    const ds = get(id)
    if (!Array.isArray(steps)) return { ok: false, error: 'Invalid cleaning steps' }
    if (steps.length > MAX_STEPS) return { ok: false, error: `A dataset can have at most ${MAX_STEPS} cleaning steps` }
    const { steps: list, dropped } = sanitizeCleaningSteps(steps)
    if (dropped > 0) return { ok: false, error: 'Invalid cleaning step' }
    const r = await serial(ds, () => applySteps(ds, list, mode === 'restore' ? 'restore' : 'strict'))
    if (!r.ok) return r
    return { ok: true, dataset: info(ds), status: r.status, calcFailures: r.calcFailures }
  } catch (e) {
    return { ok: false, error: reason(e) }
  }
}

/**
 * The forgiving variant for a dataset that is being loaded (workspace open, the `prepare` hook of a Refresh): the
 * dataset does not have to be registered, nothing is refused, and calculated fields that stop working are left out and
 * reported. Call it before restoring calculated fields, which may read cleaned columns. Malformed steps are ignored.
 */
export async function restoreCleaningSteps(ds: Dataset, steps: CleaningStep[]): Promise<{ status: StepStatus[]; calcFailures: { name: string; error: string }[] }> {
  const { steps: list } = sanitizeCleaningSteps(Array.isArray(steps) ? steps.slice(0, MAX_STEPS) : [])
  if (list.length === 0 && !cleanings.get(ds)?.clean) {
    cleanings.set(ds, { steps: [], clean: false })
    return { status: [], calcFailures: [] }
  }
  let error: string
  try {
    const r = await serial(ds, () => applySteps(ds, list, 'restore'))
    if (r.ok) return { status: r.status, calcFailures: r.calcFailures }
    error = r.error
  } catch (e) {
    error = reason(e)
  }
  // Something unexpected: keep the steps (so they are saved again) and report them as not applied.
  cleanings.set(ds, { steps: list, clean: cleanings.get(ds)?.clean ?? false })
  const n = ds.rowCount
  return {
    status: list.map((s) => ({ id: s.id, state: s.enabled === false ? 'off' : 'failed', ...(s.enabled === false ? {} : { error }), rowsBefore: n, rowsAfter: n, cellsChanged: 0 })),
    calcFailures: []
  }
}

/** The dataset's cleaning steps as last applied, including those switched off or failing (for Refresh and saving). */
export function cleaningStepsOf(ds: Dataset): CleaningStep[] {
  return [...(cleanings.get(ds)?.steps ?? [])]
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

/** Changed values, before → after, the ones that become empty first. */
async function changedExamples(b: Built, column: string): Promise<{ before: string; after: string; rows: number }[]> {
  const c = ident(column)
  // A whole number DuckDB prints as a decimal ("41.0") reads as the number it is.
  const numberBefore = b.cols.find((x) => x.name === column)?.kind === 'numeric'
  const numberAfter = numberBefore || b.layers[1]?.retyped === true
  const plain = (s: string, on: boolean): string => (on ? s.replace(/^(-?\d+)\.0$/, '$1') : s)
  const rows = await run(
    `${withClause(b)} SELECT b, a, x FROM (SELECT CAST(p.${c} AS VARCHAR) b, CAST(q.${c} AS VARCHAR) a, count(*)::DOUBLE x ${changedCells(b, 1)} GROUP BY 1, 2)
     ORDER BY a IS NULL DESC, x DESC, b LIMIT ${MAX_CHANGE_EXAMPLES}`
  )
  return rows.map((r) => ({ before: plain(shown(r.b), numberBefore), after: plain(shown(r.a), numberAfter), rows: Number(r.x) }))
}

/** Rows the step removes (identical rows once, with how many copies go). `first` is shown first in the label. */
async function removedExamples(b: Built, first?: string): Promise<{ before: string; after: string; rows: number }[]> {
  const cols = first ? [...b.cols.filter((c) => c.name === first), ...b.cols.filter((c) => c.name !== first)] : b.cols
  const parts = cols.slice(0, 4).map((c) => `${lit(`${c.name} = `)} || COALESCE(CAST(${ident(c.name)} AS VARCHAR), 'empty')`)
  const label = `concat_ws(', ', ${parts.join(', ')})${cols.length > 4 ? ` || ', …'` : ''}`
  const k = ident(b.key)
  const rows = await run(
    `${withClause(b)} SELECT ${label} b, count(*)::DOUBLE x FROM ${cte(0)} p WHERE NOT EXISTS (SELECT 1 FROM ${cte(1)} q WHERE q.${k} = p.${k})
     GROUP BY ${b.cols.map((c) => ident(c.name)).join(', ')} ORDER BY x DESC, b LIMIT ${MAX_ROW_EXAMPLES}`
  )
  return rows.map((r) => ({ before: String(r.b), after: '(removed)', rows: Number(r.x) }))
}

async function stepWarnings(b: Built, step: CleaningStep): Promise<string[]> {
  const out: string[] = []
  if (step.kind === 'convertType') {
    const c = ident(step.column)
    const [r] = await run(
      `${withClause(b)} SELECT count(*) FILTER (WHERE p.${c} IS NOT NULL AND q.${c} IS NULL)::DOUBLE lost,
              count(*) FILTER (WHERE contains(CAST(p.${c} AS VARCHAR), '%'))::DOUBLE pct
       FROM ${cte(0)} p JOIN ${cte(1)} q USING (${ident(b.key)})`
    )
    const lost = Number(r.lost)
    if (lost > 0) out.push(`${fmt(lost)} ${lost === 1 ? 'value does' : 'values do'} not read as ${noun(step.to)} and will become empty.`)
    if (step.to === 'number' && Number(r.pct) > 0) out.push('Percentages such as “45%” become 45, not 0.45.')
  } else if (step.kind === 'fillMissing' && step.with !== 'value') {
    const col = b.cols.find((x) => x.name === step.column)!
    const c = ident(col.name)
    const agg = `${statSql[step.with]}(${c})`
    const [r] = await run(
      `${withClause(b)} SELECT CAST(CAST(${agg} AS ${col.type}) AS VARCHAR) v${step.with === 'mostCommon' ? '' : `, CAST(${agg} AS DOUBLE) exact, CAST(CAST(${agg} AS ${col.type}) AS DOUBLE) used`} FROM ${cte(0)}`
    )
    if (r.v === null || r.v === undefined) out.push(`${col.name} has no values to take the ${statLabel[step.with]} from, so nothing is filled.`)
    else if (step.with !== 'mostCommon' && Number(r.exact) !== Number(r.used)) {
      out.push(`The ${statLabel[step.with]} (${fmt(Number(r.exact))}) is rounded to ${r.v} to fit the column's type (${col.type}).`)
    }
  }
  return out
}

/**
 * What one candidate step would do on top of the dataset's current cleaning: only that step runs, over the current
 * cleaned copy (or the imported table when there is none), and nothing in DuckDB changes. Run it on a query channel
 * (`db.cancellable`) so a newer preview replaces an older one; a superseded preview rejects with SupersededError.
 */
export async function previewCleaningStep(id: string, draft: CleaningStepDraft): Promise<CleaningPreview> {
  try {
    const ds = get(id)
    const candidate = typeof draft === 'object' && draft !== null ? { ...draft, id: 'preview', enabled: true } : null
    const [step] = sanitizeCleaningSteps([candidate]).steps
    if (!step) return { ok: false, error: 'Invalid cleaning step' }
    const raw = rawOf(ds)
    const from = cleanings.get(ds)?.clean ? `${raw}_clean` : raw
    const b = await plan(from, await describe(from), [step])
    const { status } = b.steps[0]
    if (status.state === 'failed' || status.state === 'unsupported') return { ok: false, error: status.error ?? 'This step cannot be applied' }
    await measure(b)
    const { rowsBefore, rowsAfter, cellsChanged } = status
    if (status.state === 'noop') return { ok: true, rowsBefore, rowsAfter, cellsChanged: 0, examples: [], warnings: [`Nothing to do: ${status.error}.`] }
    const column = b.layers[1].column
    const examples = column ? await changedExamples(b, column) : await removedExamples(b, step.kind === 'dropMissing' ? step.column : undefined)
    const warnings = await stepWarnings(b, step)
    if (rowsAfter === 0 && rowsBefore > 0) warnings.push('This removes every row.')
    else if (rowsAfter === rowsBefore && cellsChanged === 0) warnings.push('Nothing would change.')
    return { ok: true, rowsBefore, rowsAfter, cellsChanged, examples, warnings }
  } catch (e) {
    if (isSuperseded(e)) throw e
    return { ok: false, error: reason(e) }
  }
}
