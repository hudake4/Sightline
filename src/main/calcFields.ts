import type { CalcCheck, CalcField, CalcResult, ColumnInfo, DatasetInfo } from '../shared/types'
import { CalcError, checkName, compile } from './calc'
import { get, ident, kindOf, run, type Dataset } from './db'

// Calculated fields are materialised as a view over the imported table:
//   CREATE VIEW t_1_calc AS SELECT * FROM (SELECT *, <expr2> AS b FROM (SELECT *, <expr1> AS a FROM t_1))
// The dataset's `table` then points at the view, so charts, filters, Profile, Insights and drivers
// read calculated fields exactly like imported columns. Each field gets its own projection layer, so
// a field can use the ones defined before it without its SQL being copied into theirs.
// DuckDB cannot add generated columns with ALTER TABLE, and copying values into a real column would
// go stale and need rewriting on every edit; a view keeps the imported table untouched.

const MAX_FIELDS = 100
const PREVIEW_ROWS = 8

interface Compiled extends CalcField {
  sql: string
}

interface State {
  base: string
  baseColumns: ColumnInfo[]
  fields: Compiled[]
}

const states = new WeakMap<Dataset, State>()

function state(ds: Dataset): State {
  let st = states.get(ds)
  if (!st) {
    st = { base: ds.table, baseColumns: ds.columns, fields: [] }
    states.set(ds, st)
  }
  return st
}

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
    if (f.name.trim()) checkName(f.name, [...st.baseColumns.map((c) => c.name), ...st.fields.filter((_, i) => i !== at).map((c) => c.name)])
  } catch (e) {
    return { ok: false, target: 'name', error: friendly(e) }
  }
  try {
    const { sql, refs } = compile(f.expression, [...st.baseColumns.map((c) => c.name), ...before.map((c) => c.name)])
    const from = layers(st.base, before)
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
      const available = [...st.baseColumns.map((c) => c.name), ...compiled.map((c) => c.name)]
      const name = checkName(f.name, available)
      const { sql } = compile(f.expression, available)
      await evaluate(sql, layers(st.base, compiled))
      compiled.push({ name, expression: f.expression, sql })
    } catch (e) {
      return { ok: false, field: label, error: friendly(e) }
    }
  }

  const view = `${st.base}_calc`
  if (compiled.length) {
    await run(`CREATE OR REPLACE VIEW ${view} AS SELECT * FROM ${layers(st.base, compiled)}`)
    ds.table = view
    ds.base = st.base
  } else {
    ds.table = st.base
    ds.base = undefined
    await run(`DROP VIEW IF EXISTS ${view}`)
  }
  const types = new Map((await run(`DESCRIBE ${ds.table}`)).map((r) => [String(r.column_name), String(r.column_type)]))
  ds.columns = [
    ...st.baseColumns,
    ...compiled.map((c) => {
      const type = types.get(c.name) ?? 'VARCHAR'
      return { name: c.name, type, kind: kindOf(type), calculated: true }
    })
  ]
  ds.profile = undefined
  st.fields = compiled
  return { ok: true, dataset: info(ds) }
}
