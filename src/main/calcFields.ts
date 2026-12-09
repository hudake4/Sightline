import { MAX_CODES, orderLabels } from '../shared/codes.ts'
import type { CalcCheck, CalcField, CalcResult, ColumnInfo, DatasetInfo } from '../shared/types'
import { CalcError, checkName, compile } from './calc.ts'
import { get, ident, kindOf, lit, run, type Dataset } from './db.ts'

// Calculated fields are materialised as a view over the imported table:
//   CREATE VIEW t_1_calc AS SELECT * FROM (SELECT *, <expr2> AS b FROM (SELECT *, <expr1> AS a FROM t_1))
// The dataset's `table` then points at the view, so charts, filters, Profile, Insights and drivers
// read calculated fields exactly like imported columns. Each field gets its own projection layer, so
// a field can use the ones defined before it without its SQL being copied into theirs.
// DuckDB cannot add generated columns with ALTER TABLE, and copying values into a real column would
// go stale and need rewriting on every edit; a view keeps the imported table untouched.
//
// The numeric codes of text columns (encodeText) are the first layers of the same view, so calculated
// fields can use them too. They are derived from the data on every import, so workspaces do not save them.
//
// Data cleaning (#65, cleaning.ts) can put a cleaned copy between the imported table and the view:
//   TABLE t_1 (raw, never changed) -> TABLE t_1_clean -> VIEW t_1_calc
// `rebase` moves the view onto another table (the clean one, or back to the raw one). The view keeps the raw
// table's name + "_calc", and `ds.base` is the raw table whenever `ds.table` is something else, so dropping a
// dataset can always find every object by the raw name.

const MAX_FIELDS = 100
const PREVIEW_ROWS = 8

interface Compiled extends CalcField {
  sql: string
}

/** A code layer: `name` holds the position (1-based) of the row's `source` value in `labels`. */
interface Coded extends Compiled {
  source: string
  labels: string[]
}

interface State {
  /** The imported table; it names the view (`<raw>_calc`) and never changes. */
  raw: string
  /** The table the layers read: `raw`, or its cleaned copy (see `rebase`). */
  base: string
  baseColumns: ColumnInfo[]
  coded: Coded[]
  fields: Compiled[]
}

const states = new WeakMap<Dataset, State>()

function state(ds: Dataset): State {
  let st = states.get(ds)
  if (!st) {
    const raw = ds.base ?? ds.table
    st = { raw, base: raw, baseColumns: ds.columns, coded: [], fields: [] }
    states.set(ds, st)
  }
  return st
}

/** Calculated fields of a dataset with the names their expressions read, so analyses can tell derived fields from their inputs. */
export function calculatedInputs(ds: Dataset): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const f of states.get(ds)?.fields ?? []) {
    out.set(f.name, [...f.expression.matchAll(/\[([^\]]+)\]|"([^"]+)"/g)].map((m) => m[1] ?? m[2]))
  }
  return out
}

/** Names a calculated field cannot reuse and may read: imported columns and their codes. */
const fixedNames = (st: State): string[] => [...st.baseColumns.map((c) => c.name), ...st.coded.map((c) => c.name)]

function layers(base: string, fields: Compiled[]): string {
  let from = base
  for (const f of fields) from = `(SELECT *, ${f.sql} AS ${ident(f.name)} FROM ${from})`
  return from
}

/** DuckDB's message reduced to one readable line (no SQL echo or candidate lists). */
function friendly(e: unknown): string {
  if (e instanceof CalcError) return e.message
  const raw = (e instanceof Error ? e.message : String(e)).split('\n')[0]
  const m = /argument types '([^(']+)\((.*)\)'/.exec(raw)
  if (m) {
    const op = /^\W+$/.test(m[1]) ? `"${m[1]}"` : `${m[1].replace(/"/g, '').toUpperCase()}()`
    const types = m[2].replace(/_LITERAL/g, '').toLowerCase()
    const hint = m[1] === '+' && types.includes('varchar') ? 'To join text, use ||.' : 'Convert with NUMBER(), TEXT() or DATE() first.'
    return `${op} can't be used with ${types} values. ${hint}`
  }
  return raw.replace(/^[\w ]*Error: /, '').replace(/ when casting from source column .*$/, '')
}

function info(ds: Dataset): DatasetInfo {
  const { table: _t, base: _b, profile: _p, ...rest } = ds
  return rest
}

function plain(field: unknown): CalcField {
  const f = (field ?? {}) as Partial<CalcField>
  if (typeof f.expression !== 'string') throw new CalcError('The expression must be text')
  return { name: typeof f.name === 'string' ? f.name : '', expression: f.expression }
}

/** Runs the expression over every row so type and conversion errors surface now, not in a chart. */
async function evaluate(sql: string, from: string): Promise<{ total: number; nonNull: number; type: string }> {
  // hash() needs every value, so the optimizer cannot skip evaluation the way it may for count().
  const [r] = await run(`SELECT count(*)::DOUBLE total, count(${sql})::DOUBLE n, bit_xor(hash(${sql})) h FROM ${from}`)
  const [d] = await run(`DESCRIBE SELECT ${sql} AS v FROM ${from}`)
  return { total: Number(r.total), nonNull: Number(r.n), type: String(d.column_type) }
}

export async function checkCalculatedField(id: string, field: CalcField, editing?: string): Promise<CalcCheck> {
  const ds = get(id)
  const st = state(ds)
  const at = typeof editing === 'string' ? st.fields.findIndex((f) => f.name === editing) : -1
  const before = at >= 0 ? st.fields.slice(0, at) : st.fields
  let f: CalcField
  try {
    f = plain(field)
    if (f.name.trim()) checkName(f.name, [...fixedNames(st), ...st.fields.filter((_, i) => i !== at).map((c) => c.name)])
  } catch (e) {
    return { ok: false, target: 'name', error: friendly(e) }
  }
  try {
    const { sql, refs } = compile(f.expression, [...fixedNames(st), ...before.map((c) => c.name)])
    const from = layers(st.base, [...st.coded, ...before])
    const { total, nonNull, type } = await evaluate(sql, from)
    const select = [...refs.map((r, i) => `${ident(r)} c${i}`), `${sql} v`].join(', ')
    const rows = await run(`SELECT ${select} FROM ${from} LIMIT ${PREVIEW_ROWS}`)
    return {
      ok: true,
      type,
      kind: kindOf(type),
      columns: [...refs, f.name.trim() || 'Result'],
      rows: rows.map((r) => [...refs.map((_, i) => r[`c${i}`]), r.v] as (string | number | boolean | null)[]),
      nonNull,
      total
    }
  } catch (e) {
    return { ok: false, target: 'expression', error: friendly(e), at: e instanceof CalcError ? e.at : undefined }
  }
}

export async function setCalculatedFields(id: string, fields: CalcField[]): Promise<CalcResult> {
  const ds = get(id)
  const st = state(ds)
  if (!Array.isArray(fields)) return { ok: false, field: '', error: 'Invalid calculated fields' }
  if (fields.length > MAX_FIELDS) return { ok: false, field: '', error: `A dataset can have at most ${MAX_FIELDS} calculated fields` }

  // Validate everything first so a bad definition never replaces a working view.
  const compiled: Compiled[] = []
  for (const raw of fields) {
    const label = typeof raw?.name === 'string' ? raw.name : ''
    try {
      const f = plain(raw)
      const available = [...fixedNames(st), ...compiled.map((c) => c.name)]
      const name = checkName(f.name, available)
      const { sql } = compile(f.expression, available)
      await evaluate(sql, layers(st.base, [...st.coded, ...compiled]))
      compiled.push({ name, expression: f.expression, sql })
    } catch (e) {
      return { ok: false, field: label, error: friendly(e) }
    }
  }

  await rebuild(ds, st, compiled)
  return { ok: true, dataset: info(ds) }
}

/** The definitions of a dataset's calculated fields in dependency order, as last applied (the code columns are not included). */
export function calculatedFieldsOf(ds: Dataset): CalcField[] {
  return (states.get(ds)?.fields ?? []).map(({ name, expression }) => ({ name, expression }))
}

/**
 * Applies calculated fields to a dataset whose data was just replaced (Refresh), the forgiving way: a field that no longer
 * works on the new data (an input column is gone, a conversion fails, its name is now taken by a column of the file) is
 * skipped and reported, and the others still apply. Later fields that read a skipped one fail with it. Unlike
 * setCalculatedFields, which refuses the whole list on the first bad definition.
 */
export async function restoreCalculatedFields(ds: Dataset, fields: CalcField[]): Promise<{ applied: CalcField[]; failures: { name: string; error: string }[] }> {
  const st = state(ds)
  const compiled: Compiled[] = []
  const failures: { name: string; error: string }[] = []
  for (const raw of fields.slice(0, MAX_FIELDS)) {
    const label = typeof raw?.name === 'string' ? raw.name : ''
    try {
      const f = plain(raw)
      const available = [...fixedNames(st), ...compiled.map((c) => c.name)]
      const name = checkName(f.name, available)
      const { sql } = compile(f.expression, available)
      await evaluate(sql, layers(st.base, [...st.coded, ...compiled]))
      compiled.push({ name, expression: f.expression, sql })
    } catch (e) {
      failures.push({ name: label, error: friendly(e) })
    }
  }
  if (compiled.length > 0) await rebuild(ds, st, compiled)
  return { applied: compiled.map(({ name, expression }) => ({ name, expression })), failures }
}

/** Points the dataset at a view of its table with the code layers and then `fields`, and refreshes its columns. */
async function rebuild(ds: Dataset, st: State, fields: Compiled[]): Promise<void> {
  const view = `${st.raw}_calc`
  const all = [...st.coded, ...fields]
  if (all.length) {
    await run(`CREATE OR REPLACE VIEW ${view} AS SELECT * FROM ${layers(st.base, all)}`)
    ds.table = view
  } else {
    ds.table = st.base
    await run(`DROP VIEW IF EXISTS ${view}`)
  }
  ds.base = ds.table === st.raw ? undefined : st.raw
  const types = new Map((await run(`DESCRIBE ${ds.table}`)).map((r) => [String(r.column_name), String(r.column_type)]))
  const typeOf = (name: string): string => types.get(name) ?? 'VARCHAR'
  ds.columns = [
    ...st.baseColumns,
    ...st.coded.map((c) => ({ name: c.name, type: typeOf(c.name), kind: kindOf(typeOf(c.name)), coded: { source: c.source, labels: c.labels } })),
    ...fields.map((c) => ({ name: c.name, type: typeOf(c.name), kind: kindOf(typeOf(c.name)), calculated: true }))
  ]
  ds.profile = undefined
  st.fields = fields
}

/**
 * Gives every text column with a few distinct values a numeric twin, "<column> #", whose value is the position
 * of the row's value in the column's dictionary (A to Z, or the natural order of a known scale such as
 * Low/Medium/High). That makes categories usable where a number is needed (axes, averages, correlations) while
 * charts keep showing the original labels. Runs once per dataset, right after it is loaded.
 */
export async function encodeText(ds: Dataset): Promise<void> {
  const st = state(ds)
  const coded = await codeLayers(st.base, st.baseColumns)
  if (!coded.length) return
  st.coded = coded
  await rebuild(ds, st, [])
}

/** The code layers ("<column> #") of the text columns of `table`; see encodeText. */
async function codeLayers(table: string, columns: ColumnInfo[]): Promise<Coded[]> {
  const taken = new Set(columns.map((c) => c.name.toLowerCase()))
  const coded: Coded[] = []
  for (const col of columns) {
    const name = `${col.name} #`
    if (col.kind !== 'text' || name.length > 64 || taken.has(name.toLowerCase())) continue
    const src = ident(col.name)
    const rows = await run(`SELECT CAST(${src} AS VARCHAR) v, count(*)::DOUBLE n FROM ${table} WHERE ${src} IS NOT NULL GROUP BY 1 LIMIT ${MAX_CODES + 1}`)
    const total = rows.reduce((s, r) => s + Number(r.n), 0)
    // Needs two or more values, each seen more than once on average; a column of unique values is an identifier.
    if (rows.length < 2 || rows.length > MAX_CODES || total < rows.length * 2) continue
    const labels = orderLabels(rows.map((r) => String(r.v)))
    const whens = labels.map((l, i) => `WHEN ${lit(l)} THEN ${i + 1}`).join(' ')
    coded.push({ name, expression: '', sql: `CASE CAST(${src} AS VARCHAR) ${whens} END`, source: col.name, labels })
    taken.add(name.toLowerCase())
  }
  return coded
}

/** What `rebase` found: either a refusal (strict mode) or a plan that `apply` puts in place. */
export type Rebase =
  | { ok: false; field: string; error: string }
  | {
      ok: true
      /** Calculated fields that do not work on the new table (restore mode only; they are left out). */
      failures: { name: string; error: string }[]
      /** Moves the dataset onto the table, by default the one checked; `as` names it when it was renamed since. */
      apply: (as?: string) => Promise<void>
    }

/**
 * Moves the dataset's layers onto another table with the same kind of rows (data cleaning, #65): its cleaned copy, or
 * the imported table again. The code layers are recomputed from the new table (merged spellings change the labels, a
 * converted column loses its code) and every calculated field is checked against it. `strict` refuses when any field
 * would stop working; `restore` leaves those fields out and reports them, like restoreCalculatedFields. Nothing changes
 * until `apply` is called, so a caller can check against a staging table and apply after renaming it.
 */
export async function rebase(ds: Dataset, table: string, columns: ColumnInfo[], mode: 'strict' | 'restore'): Promise<Rebase> {
  const st = state(ds)
  const next: State = { raw: st.raw, base: table, baseColumns: columns, coded: await codeLayers(table, columns), fields: [] }
  const compiled: Compiled[] = []
  const failures: { name: string; error: string }[] = []
  for (const f of st.fields) {
    try {
      const available = [...fixedNames(next), ...compiled.map((c) => c.name)]
      const name = checkName(f.name, available)
      const { sql } = compile(f.expression, available)
      await evaluate(sql, layers(table, [...next.coded, ...compiled]))
      compiled.push({ name, expression: f.expression, sql })
    } catch (e) {
      if (mode === 'strict') return { ok: false, field: f.name, error: friendly(e) }
      failures.push({ name: f.name, error: friendly(e) })
    }
  }
  return {
    ok: true,
    failures,
    apply: async (as = table) => {
      st.base = as
      st.baseColumns = columns
      st.coded = next.coded
      await rebuild(ds, st, compiled)
    }
  }
}
