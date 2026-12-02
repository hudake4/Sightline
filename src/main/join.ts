import type { ColumnInfo, ColumnKind, DatasetInfo, JoinDef, JoinPreview, JoinType, PreviewRow } from '../shared/types'
import { JOIN_TYPES, joinKey, joinName, sourceKey, sourceLabel, stem } from '../shared/join'
import { ident, loadedDatasets, materialize, run, type Dataset } from './db'

const PREVIEW_ROWS = 50
const MAX_ROWS = 50_000_000

const SQL_JOIN: Record<JoinType, string> = { inner: 'INNER JOIN', left: 'LEFT JOIN', right: 'RIGHT JOIN', full: 'FULL OUTER JOIN' }
const KIND_LABEL: Record<ColumnKind, string> = { numeric: 'numbers', text: 'text', temporal: 'dates', boolean: 'true/false values' }

interface Output {
  name: string
  expr: string
  col: ColumnInfo
}

interface Plan {
  def: JoinDef
  left: Dataset
  right: Dataset
  /** Join condition over the aliases l and r. */
  on: string
  leftKeys: string[]
  rightKeys: string[]
  outputs: Output[]
  renamed: JoinPreview['renamed']
}

function source(key: unknown, side: string): Dataset {
  if (typeof key !== 'string' || !key) throw new Error(`Choose the ${side} dataset`)
  const ds = loadedDatasets().find((d) => sourceKey(d) === key)
  if (!ds) throw new Error(`${sourceLabel(key)} is not loaded; open it first`)
  return ds
}

function keyColumn(ds: Dataset, name: unknown): ColumnInfo {
  const col = ds.columns.find((c) => c.name === name && !c.coded)
  if (!col) throw new Error(`${ds.name} has no column "${String(name)}"`)
  return col
}

/** Validates a definition against the loaded datasets and works out the result's columns. */
function plan(def: JoinDef): Plan {
  if (!def || typeof def !== 'object') throw new Error('Invalid join')
  if (!JOIN_TYPES.includes(def.type)) throw new Error('Invalid join type')
  const left = source(def.left, 'left')
  const right = source(def.right, 'right')
  if (!Array.isArray(def.keys) || def.keys.length === 0) throw new Error('Choose at least one key column on each side')
  const pairs = def.keys.map((k) => {
    const l = keyColumn(left, k?.left)
    const r = keyColumn(right, k?.right)
    // DuckDB would either cast silently or match nothing; neither is what the user meant.
    if (l.kind !== r.kind) {
      throw new Error(
        `Key types don't match: "${l.name}" in ${left.name} holds ${KIND_LABEL[l.kind]} (${l.type}) but "${r.name}" in ${right.name} holds ${KIND_LABEL[r.kind]} (${r.type}). Pick key columns of the same type.`
      )
    }
    return { l, r }
  })
  const leftKeys = pairs.map((p) => p.l.name)
  const rightKeys = pairs.map((p) => p.r.name)
  if (new Set(leftKeys).size < pairs.length || new Set(rightKeys).size < pairs.length) {
    throw new Error('Each key column can only be used once')
  }
  const clean: JoinDef = { left: def.left, right: def.right, keys: pairs.map((p) => ({ left: p.l.name, right: p.r.name })), type: def.type }
  const on = pairs.map((p) => `l.${ident(p.l.name)} = r.${ident(p.r.name)}`).join(' AND ')

  // Key columns appear once, under the left name, taking the value from the side that is always present.
  // Other columns keep their names unless both sides have one (DuckDB names are case-insensitive), in which
  // case each gets "_<dataset name>" (or _left / _right when both datasets have the same name).
  const lower = (s: string): string => s.toLowerCase()
  // Numeric codes of text columns stay behind; the joined dataset derives its own from the joined text.
  const leftCols = left.columns.filter((c) => !c.coded)
  const rightRest = right.columns.filter((c) => !c.coded && !rightKeys.includes(c.name))
  const leftNames = new Set(leftCols.map((c) => lower(c.name)))
  const rightNames = new Set(rightRest.map((c) => lower(c.name)))
  const same = lower(stem(left.name)) === lower(stem(right.name))
  const suffix = { left: same ? 'left' : stem(left.name), right: same ? 'right' : stem(right.name) }

  const planned: (Output & { side: 'left' | 'right'; rename: boolean })[] = []
  for (const c of leftCols) {
    const k = leftKeys.indexOf(c.name)
    if (k >= 0) {
      const l = `l.${ident(c.name)}`
      const r = `r.${ident(rightKeys[k])}`
      const expr = def.type === 'right' ? r : def.type === 'full' ? `COALESCE(${l}, ${r})` : l
      planned.push({ name: c.name, expr, col: c, side: 'left', rename: false })
    } else {
      planned.push({ name: c.name, expr: `l.${ident(c.name)}`, col: c, side: 'left', rename: rightNames.has(lower(c.name)) })
    }
  }
  for (const c of rightRest) {
    planned.push({ name: c.name, expr: `r.${ident(c.name)}`, col: c, side: 'right', rename: leftNames.has(lower(c.name)) })
  }
  // Names that stay as they are win; suffixed names step aside with _2, _3... if still taken.
  const used = new Set(planned.filter((p) => !p.rename).map((p) => lower(p.name)))
  const renamed: JoinPreview['renamed'] = []
  for (const p of planned) {
    if (!p.rename) continue
    const base = `${p.name}_${suffix[p.side]}`
    let name = base
    for (let i = 2; used.has(lower(name)); i++) name = `${base}_${i}`
    used.add(lower(name))
    renamed.push({ side: p.side, from: p.name, to: name })
    p.name = name
  }
  const outputs = planned.map(({ name, expr, col }) => ({ name, expr, col: { ...col, name } }))
  return { def: clean, left, right, on, leftKeys, rightKeys, outputs, renamed }
}

function selectSql(p: Plan): string {
  const cols = p.outputs.map((o) => `${o.expr} AS ${ident(o.name)}`).join(', ')
  return `SELECT ${cols} FROM ${p.left.table} l ${SQL_JOIN[p.def.type]} ${p.right.table} r ON ${p.on}`
}

type Counts = Omit<JoinPreview, 'columns' | 'rows' | 'renamed' | 'warnings'>

async function counts(p: Plan): Promise<Counts & { leftDupKeys: number; rightDupKeys: number }> {
  const { left: L, right: R, on } = p
  const dupKeys = (table: string, keys: string[]): string => {
    const cols = keys.map(ident).join(', ')
    return `(SELECT count(*) FROM (SELECT 1 FROM ${table} WHERE ${keys.map((k) => `${ident(k)} IS NOT NULL`).join(' AND ')} GROUP BY ${cols} HAVING count(*) > 1))::DOUBLE`
  }
  const [r] = await run(
    `SELECT (SELECT count(*) FROM ${L.table})::DOUBLE lr,
            (SELECT count(*) FROM ${R.table})::DOUBLE rr,
            (SELECT count(*) FROM ${L.table} l JOIN ${R.table} r ON ${on})::DOUBLE matched,
            (SELECT count(*) FROM ${L.table} l WHERE NOT EXISTS (SELECT 1 FROM ${R.table} r WHERE ${on}))::DOUBLE lo,
            (SELECT count(*) FROM ${R.table} r WHERE NOT EXISTS (SELECT 1 FROM ${L.table} l WHERE ${on}))::DOUBLE ro,
            ${dupKeys(L.table, p.leftKeys)} ld,
            ${dupKeys(R.table, p.rightKeys)} rd`
  )
  const leftRows = Number(r.lr)
  const rightRows = Number(r.rr)
  const matched = Number(r.matched)
  const leftOnly = Number(r.lo)
  const rightOnly = Number(r.ro)
  const type = p.def.type
  return {
    leftRows,
    rightRows,
    matched,
    leftOnly,
    rightOnly,
    resultRows: matched + (type === 'left' || type === 'full' ? leftOnly : 0) + (type === 'right' || type === 'full' ? rightOnly : 0),
    leftRepeated: matched - (leftRows - leftOnly),
    rightRepeated: matched - (rightRows - rightOnly),
    leftDupKeys: Number(r.ld),
    rightDupKeys: Number(r.rd)
  }
}

const n = (v: number): string => v.toLocaleString('en-US')

function warnings(p: Plan, c: Awaited<ReturnType<typeof counts>>): string[] {
  const out: string[] = []
  const L = p.left.name
  const R = p.right.name
  if (c.matched === 0) {
    out.push(`No rows match on these keys. Check that the values really correspond (spelling, case, spaces, leading zeros).`)
  }
  // Fan-out matters for the side whose rows the result is meant to keep; for a lookup (many-to-one) the
  // lookup side repeating is expected.
  const type = p.def.type
  if (c.leftRepeated > 0 && type !== 'right') {
    out.push(
      `${n(c.rightDupKeys)} key value${c.rightDupKeys === 1 ? '' : 's'} appear more than once in ${R}, so ${n(c.leftRepeated)} extra copies of ${L} rows are created (result: ${n(c.resultRows)} rows from ${n(c.leftRows)}). Sums and counts of ${L} fields will be inflated.`
    )
  }
  if (c.rightRepeated > 0 && (type === 'right' || type === 'full')) {
    out.push(
      `${n(c.leftDupKeys)} key value${c.leftDupKeys === 1 ? '' : 's'} appear more than once in ${L}, so ${n(c.rightRepeated)} extra copies of ${R} rows are created (result: ${n(c.resultRows)} rows from ${n(c.rightRows)}). Sums and counts of ${R} fields will be inflated.`
    )
  }
  if (c.resultRows > MAX_ROWS) out.push(`The result would have ${n(c.resultRows)} rows, more than the ${n(MAX_ROWS)} Sightline can join.`)
  return out
}

export async function joinPreview(def: JoinDef): Promise<JoinPreview> {
  const p = plan(def)
  const c = await counts(p)
  const rows = (await run(`${selectSql(p)} LIMIT ${PREVIEW_ROWS}`)) as PreviewRow[]
  const { leftDupKeys: _l, rightDupKeys: _r, ...stats } = c
  return { ...stats, columns: p.outputs.map((o) => o.col), rows, renamed: p.renamed, warnings: warnings(p, c) }
}

/** Materialises the join as a new dataset, or returns the loaded one with the same definition. */
export async function createJoin(def: JoinDef): Promise<DatasetInfo> {
  const p = plan(def)
  const key = joinKey(p.def)
  const existing = loadedDatasets().find((d) => sourceKey(d) === key)
  if (existing) {
    const { table: _t, profile: _p, ...info } = existing
    return info
  }
  const c = await counts(p)
  if (c.resultRows === 0) throw new Error('The join has no rows: no key values match')
  if (c.resultRows > MAX_ROWS) throw new Error(`The join would have ${n(c.resultRows)} rows; pick keys that are unique on at least one side`)
  return materialize(selectSql(p), joinName(p.def, p.left.name, p.right.name), key, p.def)
}
