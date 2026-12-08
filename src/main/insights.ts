import type { CleaningFix, CleaningStepDraft } from '../shared/cleaning'
import type { ColumnProfile, DatasetProfile, Insight, InsightFact, InsightReport } from '../shared/types'
import { calculatedInputs } from './calcFields.ts'
import { dateFromText, numberFromText, variantKey } from './cleanSql.ts'
import { get, ident, lit, num, profile, run, type Dataset } from './db.ts'
import { anova, corrPValue, formatP, idLikeName, isNumericIdentifier, isYearLike, linearFit, PLACEHOLDERS, type Group } from './insightStats.ts'

// Automatic findings about a dataset. Every check is independent: one that fails (or runs out of time) is
// reported in the notes and the others still deliver. Each finding carries the numbers behind it, examples where
// there are any, and what to do about it, so the reader does not need to open a chart to judge whether it matters.

const BUDGET_MS = 30_000
const MIN_ROWS = 20
const MAX_RELATIONSHIP_COLUMNS = 40
const MAX_SEGMENT_DIMENSIONS = 15
const MAX_SEGMENT_MEASURES = 6

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const pct = (n: number): string => `${(n * 100).toFixed(Math.abs(n) < 0.1 ? 1 : 0)}%`
const fmt = (n: number): string => {
  if (!Number.isFinite(n)) return '–'
  const a = Math.abs(n)
  if (a >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (a !== 0 && a < 0.01) return n.toPrecision(2)
  return String(+n.toFixed(2))
}
const signed = (n: number): string => `${n > 0 ? '+' : ''}${fmt(n)}`
const signedPct = (n: number): string => `${n > 0 ? '+' : ''}${pct(n)}`
const quote = (s: string): string => `"${s.length > 40 ? `${s.slice(0, 37)}…` : s}"`
const plural = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`
const fact = (label: string, value: string): InsightFact => ({ label, value })
const sentence = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** First line of an error, without the SQL DuckDB echoes. */
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 160)

// ---------------------------------------------------------------------------
// Shared context
// ---------------------------------------------------------------------------

interface Ctx {
  ds: Dataset
  p: DatasetProfile
  /** Table or view to query. */
  t: string
  notes: string[]
  start: number
  /** Numeric fields that measure something: not identifiers, not calendar years. */
  measures: ColumnProfile[]
  /** Measures with enough spread to correlate and trend. */
  analytic: ColumnProfile[]
  /** Text and boolean fields with few enough values to group by. */
  dimensions: ColumnProfile[]
  /** Numeric fields that label rows. */
  numericIds: Set<string>
  /** Text fields whose values (nearly) never repeat. */
  textIds: Set<string>
  /** Text fields that are really numbers (filled in by the text format check, which runs before the identifier check). */
  numericText: Set<string>
  derived: Map<string, string[]>
}

const cast = (name: string): string => `CAST(${ident(name)} AS DOUBLE)`
const asText = (name: string): string => `CAST(${ident(name)} AS VARCHAR)`

/**
 * Whether a column can take a cleaning step. Steps run on the imported table, below the calculated fields and the
 * automatic "<col> #" codes, so only columns that exist in the imported data qualify.
 */
function cleanable(ds: Dataset, name: string): boolean {
  const col = ds.columns.find((x) => x.name === name)
  return !!col && !col.calculated && !col.coded
}

/** The fixes to offer on a finding about `name`; none when the column is not part of the imported data. */
const fixesFor = (c: Ctx, name: string, fixes: CleaningFix[]): CleaningFix[] | undefined => (cleanable(c.ds, name) ? fixes : undefined)

/**
 * The suggested fill for empty cells: the median for numbers, the most common value for booleans, "Unknown" for text.
 * A date has no sensible default, so its fill carries no value and the dialog asks for one.
 */
export function fillSuggestion(kind: ColumnProfile['kind'], column: string): CleaningStepDraft {
  if (kind === 'numeric') return { kind: 'fillMissing', column, with: 'median' }
  if (kind === 'boolean') return { kind: 'fillMissing', column, with: 'mostCommon' }
  if (kind === 'temporal') return { kind: 'fillMissing', column, with: 'value' }
  return { kind: 'fillMissing', column, with: 'value', value: 'Unknown' }
}

const shape = (c: ColumnProfile) => ({ name: c.name, type: c.type, count: c.count, distinct: c.distinct, min: c.min, max: c.max })

function context(ds: Dataset, p: DatasetProfile): Ctx {
  const numericIds = new Set(p.columns.filter((c) => c.kind === 'numeric' && isNumericIdentifier(shape(c))).map((c) => c.name))
  const textIds = new Set(p.columns.filter((c) => c.kind === 'text' && c.count > MIN_ROWS && c.distinct / c.count >= 0.98).map((c) => c.name))
  const measures = p.columns.filter((c) => c.kind === 'numeric' && !numericIds.has(c.name) && !isYearLike(shape(c)))
  return {
    ds,
    p,
    t: ds.table,
    notes: [],
    start: Date.now(),
    measures,
    analytic: measures.filter((c) => c.distinct > 2 && (c.stddev ?? 0) > 0),
    dimensions: p.columns.filter((c) => (c.kind === 'text' || c.kind === 'boolean') && c.distinct >= 2 && c.distinct <= 30 && !textIds.has(c.name)),
    numericIds,
    textIds,
    numericText: new Set(),
    derived: calculatedInputs(ds)
  }
}

/** True when `field` is calculated, directly or through other calculated fields, from `source`. */
function derivedFrom(c: Ctx, field: string, source: string): boolean {
  const seen = new Set<string>()
  const queue = [field]
  while (queue.length) {
    const next = queue.pop()!
    if (seen.has(next)) continue
    seen.add(next)
    for (const input of c.derived.get(next) ?? []) {
      if (input === source) return true
      queue.push(input)
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// Data quality
// ---------------------------------------------------------------------------

async function duplicates(c: Ctx): Promise<Insight[]> {
  const { p } = c
  if (p.duplicateRows <= 0) return []
  const list = c.ds.columns.filter((x) => !x.coded).map((x) => ident(x.name)).join(', ')
  const [g] = await run(`SELECT count(*)::DOUBLE repeated, max(n)::DOUBLE worst FROM (SELECT count(*) n FROM ${c.t} GROUP BY ${list} HAVING count(*) > 1)`)
  const [example] = await run(`SELECT ${list} FROM ${c.t} GROUP BY ${list} HAVING count(*) > 1 ORDER BY count(*) DESC LIMIT 1`)
  const share = p.duplicateRows / p.rowCount
  const cells = Object.entries(example ?? {})
  const shown = cells.slice(0, 4).map(([k, v]) => `${k} = ${v === null ? 'empty' : String(v)}`).join(', ')
  const hasId = c.numericIds.size > 0 || c.textIds.size > 0
  return [
    {
      id: 'dupes',
      severity: share > 0.05 ? 'warning' : share > 0.01 ? 'notable' : 'info',
      category: 'quality',
      title: `${plural(p.duplicateRows, 'duplicate row')}`,
      detail: `${pct(share)} of rows are exact copies of another row. Aggregates like sums and counts will be inflated unless that is intended.`,
      facts: [
        fact('Extra copies', fmt(p.duplicateRows)),
        fact('Share of rows', pct(share)),
        fact('Distinct rows that repeat', fmt(num(g?.repeated) ?? 0)),
        fact('Most repeated row', `${fmt(num(g?.worst) ?? 0)} copies`),
        fact('Unique rows', fmt(p.rowCount - p.duplicateRows))
      ],
      examples: shown ? [`${shown}${cells.length > 4 ? ', …' : ''}`] : undefined,
      advice: hasId
        ? 'Remove the extra copies at the source before totalling, or confirm that repeated rows are really separate events.'
        : 'No column is unique per row, so identical rows may be separate real events (two identical sales, say). If they are not, remove the extra copies before totalling.',
      score: Math.min(1, share * 5),
      fixes: [{ label: 'Remove duplicate rows', step: { kind: 'removeDuplicates' } }]
    }
  ]
}

async function missing(c: Ctx): Promise<Insight[]> {
  const found = c.p.columns
    .map((col) => ({ col, total: col.count + col.nulls }))
    .filter((x) => x.total > 0 && x.col.nulls / x.total >= 0.05)
    .map((x) => ({ ...x, share: x.col.nulls / x.total }))
    .sort((a, b) => b.share - a.share)
  if (!found.length) return []
  const tracked = found.filter((x) => x.col.count > 0).slice(0, 8)
  const overall = new Map(tracked.map((x) => [x.col.name, x.share]))

  // Where the gaps cluster: a group of another field with a much higher empty rate
  const hot = new Map<string, { dim: string; value: string; rate: number; rows: number }>()
  const minGroup = Math.max(MIN_ROWS, c.p.rowCount * 0.01)
  for (const dim of [...c.dimensions].sort((a, b) => a.distinct - b.distinct).slice(0, 6)) {
    const others = tracked.filter((x) => x.col.name !== dim.name)
    if (!others.length) continue
    const counts = others.map((x, i) => `count(*) FILTER (WHERE ${ident(x.col.name)} IS NULL)::DOUBLE m${i}`).join(', ')
    const rows = await run(`SELECT COALESCE(${asText(dim.name)}, '(empty)') v, count(*)::DOUBLE n, ${counts} FROM ${c.t} GROUP BY 1`)
    for (const r of rows) {
      const n = Number(r.n)
      if (n < minGroup) continue
      others.forEach((x, i) => {
        const rate = Number(r[`m${i}`]) / n
        const base = overall.get(x.col.name) ?? 0
        const best = hot.get(x.col.name)
        if (rate >= Math.max(2 * base, base + 0.2) && (!best || rate > best.rate)) hot.set(x.col.name, { dim: dim.name, value: String(r.v), rate, rows: n })
      })
    }
  }

  // Fields that are empty on the same rows
  const together = new Map<string, string[]>()
  if (tracked.length > 1) {
    const pairs: [number, number][] = []
    for (let i = 0; i < tracked.length; i++) for (let j = i + 1; j < tracked.length; j++) pairs.push([i, j])
    const exprs = pairs.map(([i, j], k) => `count(*) FILTER (WHERE ${ident(tracked[i].col.name)} IS NULL AND ${ident(tracked[j].col.name)} IS NULL)::DOUBLE b${k}`)
    const [r] = await run(`SELECT ${exprs.join(', ')} FROM ${c.t}`)
    pairs.forEach(([i, j], k) => {
      const both = Number(r[`b${k}`])
      if (both / Math.min(tracked[i].col.nulls, tracked[j].col.nulls) >= 0.9) {
        const a = tracked[i].col.name
        const b = tracked[j].col.name
        together.set(a, [...(together.get(a) ?? []), b])
        together.set(b, [...(together.get(b) ?? []), a])
      }
    })
  }

  return found.map(({ col, total, share }): Insight => {
    if (col.count === 0) {
      return {
        id: `missing-${col.name}`,
        severity: 'notable',
        category: 'quality',
        title: `${col.name} is completely empty`,
        detail: `None of the ${fmt(total)} rows has a value, so the field cannot be charted or used to explain anything.`,
        facts: [fact('Rows', fmt(total)), fact('Values present', '0')],
        columns: [col.name],
        advice: 'Ignore the field, or check why the export left it blank.',
        score: 1
      }
    }
    const spot = hot.get(col.name)
    const partners = together.get(col.name)
    const facts = [fact('Empty rows', `${fmt(col.nulls)} (${pct(share)})`), fact('Filled rows', fmt(col.count))]
    if (spot) facts.push(fact('Concentrated in', `${spot.dim} = ${quote(spot.value)}: ${pct(spot.rate)} empty across ${fmt(spot.rows)} rows`))
    if (partners?.length) facts.push(fact('Usually empty together with', partners.slice(0, 4).join(', ')))
    const notes = [spot && `The gaps are not random: they cluster in ${spot.dim} = ${quote(spot.value)}.`, partners?.length && `They tend to be missing on the same rows as ${partners.slice(0, 2).join(' and ')}.`]
    return {
      id: `missing-${col.name}`,
      severity: share >= 0.3 ? 'warning' : 'notable',
      category: 'quality',
      title: `${col.name} is ${pct(share)} empty`,
      detail: sentence(`${fmt(col.nulls)} of ${fmt(total)} rows have no value. Charts that use this field skip those rows. ${notes.filter(Boolean).join(' ')}`),
      facts,
      columns: [col.name],
      advice: spot
        ? `Totals and averages for ${col.name} describe only the rows that have a value, and those are not a fair sample while the gaps cluster in one group. Find out why ${quote(spot.value)} is missing it before comparing groups.`
        : col.kind === 'numeric'
          ? 'Sums and averages use only the filled rows. If a blank really means zero, fill it in the source; otherwise treat comparisons with caution.'
          : 'Blank labels show up as their own "(null)" group in breakdowns. Fill them in at the source if you can.',
      score: share,
      fixes: fixesFor(c, col.name, [
        {
          label: 'Fill empty values…',
          step: fillSuggestion(col.kind, col.name)
        },
        { label: 'Drop rows without a value', step: { kind: 'dropMissing', column: col.name } }
      ])
    }
  })
}

function constantsAndIdentifiers(c: Ctx): Insight[] {
  const out: Insight[] = []
  for (const col of c.p.columns) {
    if (col.count > 0 && col.distinct === 1) {
      const value = col.kind === 'text' || col.kind === 'boolean' ? (col.top?.[0]?.value ?? '') : String(col.min)
      out.push({
        id: `constant-${col.name}`,
        severity: 'info',
        category: 'quality',
        title: `${col.name} never changes`,
        detail: `Every non-empty row has the value ${quote(value)}, so it cannot explain differences in anything else.`,
        facts: [fact('Value', quote(value)), fact('Rows with a value', fmt(col.count)), ...(col.nulls ? [fact('Empty rows', fmt(col.nulls))] : [])],
        columns: [col.name],
        advice: 'Leave it out of charts and breakdowns. It is only useful if more data with other values will be added later.'
      })
    } else if ((c.textIds.has(col.name) && !c.numericText.has(col.name)) || c.numericIds.has(col.name)) {
      const numeric = col.kind === 'numeric'
      const repeats = col.count - col.distinct
      const every = repeats === 0 ? 'Every value is' : 'Nearly every value is'
      out.push({
        id: `unique-${col.name}`,
        severity: 'info',
        category: 'quality',
        title: `${col.name} looks like an identifier`,
        detail: numeric
          ? `${every} a different whole number, so it labels rows rather than measuring anything. Summing or averaging it has no meaning.`
          : `${every} unique, so it is better used to count rows than to group or color a chart.`,
        facts: [
          fact('Values', fmt(col.count)),
          fact('Distinct values', repeats === 0 ? `${fmt(col.distinct)} (all unique)` : `${fmt(col.distinct)} (${plural(repeats, 'repeat')})`),
          ...(numeric ? [fact('Range', `${fmt(Number(col.min))} to ${fmt(Number(col.max))}`)] : [])
        ],
        examples: numeric ? undefined : col.top?.slice(0, 3).map((t) => t.value),
        columns: [col.name],
        advice: 'Use Count of rows or Count distinct when you need it in a chart. Grouping by it would draw one bar per row.'
      })
    }
  }
  return out
}

async function textProblems(c: Ctx): Promise<Insight[]> {
  const cols = c.p.columns.filter((col) => col.kind === 'text' && col.count > 0).slice(0, 40)
  if (!cols.length) return []
  const holders = PLACEHOLDERS.map(lit).join(', ')
  const numberOf = (name: string): string => numberFromText(ident(name))
  const dateOf = (name: string): string => dateFromText(ident(name))
  const exprs = cols.flatMap((col, i) => [
    `count(${numberOf(col.name)})::DOUBLE n${i}`,
    `count(${dateOf(col.name)})::DOUBLE d${i}`,
    `count(*) FILTER (WHERE lower(trim(${asText(col.name)})) IN (${holders}))::DOUBLE p${i}`,
    `count(*) FILTER (WHERE regexp_matches(trim(${asText(col.name)}), '^0[0-9]'))::DOUBLE z${i}`
  ])
  const [r] = await run(`SELECT ${exprs.join(', ')} FROM ${c.t}`)
  const out: Insight[] = []

  for (const [i, col] of cols.entries()) {
    const parsed = Number(r[`n${i}`])
    const dated = Number(r[`d${i}`])
    const holding = Number(r[`p${i}`])
    const leadingZeros = Number(r[`z${i}`])
    // Codes made of digits (invoice numbers, zip codes) label things; amounts and quantities are measures that happen to be text.
    const label = idLikeName(col.name) || (c.textIds.has(col.name) && (col.top ?? []).every((t) => /^\d+$/.test(t.value.trim())))
    const kind = !label && leadingZeros / col.count < 0.01 && parsed / col.count >= 0.8 ? 'numbers' : !label && dated / col.count >= 0.8 && parsed / col.count < 0.5 ? 'dates' : null

    if (kind) {
      if (kind === 'numbers') c.numericText.add(col.name)
      const good = kind === 'numbers' ? parsed : dated
      const test = kind === 'numbers' ? numberOf(col.name) : dateOf(col.name)
      const bad = col.count - good
      const examples = bad
        ? await run(
            `SELECT ${asText(col.name)} v, count(*)::DOUBLE n FROM ${c.t} WHERE ${ident(col.name)} IS NOT NULL AND ${test} IS NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`
          )
        : []
      const noun = kind === 'numbers' ? 'numbers' : 'dates'
      out.push({
        id: `textparse-${col.name}`,
        severity: bad === 0 || bad / col.count >= 0.05 ? 'notable' : 'info',
        category: 'quality',
        title: bad === 0 ? `${col.name} holds ${noun} stored as text` : `${col.name} is mostly ${noun}, but ${plural(bad, 'entry', 'entries')} are not`,
        detail:
          bad === 0
            ? `Every value reads as ${kind === 'numbers' ? 'a number' : 'a date'}, but the field is imported as text, so it cannot be ${kind === 'numbers' ? 'summed, averaged or put on a numeric axis' : 'binned by month or plotted over time'}.`
            : `${pct(good / col.count)} of values read as ${noun}; the rest (such as ${examples.slice(0, 2).map((e) => quote(String(e.v))).join(' and ')}) stop the field from being imported as ${kind === 'numbers' ? 'a number' : 'a date'}.`,
        facts: [
          fact(`Values that read as ${noun}`, `${fmt(good)} (${pct(good / col.count)})`),
          fact('Values that do not', fmt(bad)),
          fact('Rows with a value', fmt(col.count))
        ],
        examples: examples.map((e) => `${quote(String(e.v))} × ${fmt(Number(e.n))}`),
        columns: [col.name],
        advice:
          bad === 0
            ? `Convert it (for example with ${kind === 'numbers' ? 'NUMBER()' : 'DATE()'} in a calculated field) so it behaves as ${kind === 'numbers' ? 'a measure' : 'a date'}, or fix the format in the source file.`
            : `Blank out or correct the entries that are not ${noun} in the source file. Until then the field is treated as text and cannot be used as ${kind === 'numbers' ? 'a measure' : 'a date axis'}.`,
        score: bad === 0 ? 0.8 : 1 - good / col.count,
        fixes: fixesFor(c, col.name, [
          kind === 'numbers'
            ? { label: 'Convert to numbers', step: { kind: 'convertType', column: col.name, to: 'number' } }
            : { label: 'Convert to dates', step: { kind: 'convertType', column: col.name, to: 'date' } }
        ])
      })
    } else if (holding > 0) {
      const examples = await run(
        `SELECT ${asText(col.name)} v, count(*)::DOUBLE n FROM ${c.t} WHERE lower(trim(${asText(col.name)})) IN (${holders}) GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`
      )
      const share = holding / col.count
      out.push({
        id: `placeholder-${col.name}`,
        severity: share >= 0.05 ? 'notable' : 'info',
        category: 'quality',
        title: `${col.name} uses placeholder text such as ${quote(String(examples[0]?.v ?? ''))}`,
        detail: `${fmt(holding)} entries (${pct(share)}) look like stand-ins for "no value". They read as real categories, so they are not counted as missing.`,
        facts: [fact('Placeholder rows', `${fmt(holding)} (${pct(share)})`), fact('Genuine values', fmt(col.count - holding))],
        examples: examples.map((e) => `${quote(String(e.v))} × ${fmt(Number(e.n))}`),
        columns: [col.name],
        advice: 'If these mean "unknown", replace them with blanks in the source so charts and the missing-data check treat them as gaps. If they are real categories, ignore this.',
        chart: { chart: 'bar', x: col.name, agg: 'count' },
        score: share
      })
    }
  }
  return out
}

async function labelVariants(c: Ctx): Promise<Insight[]> {
  const out: Insight[] = []
  for (const col of c.p.columns.filter((x) => x.kind === 'text' && x.distinct >= 2 && x.distinct <= 5000 && !c.textIds.has(x.name)).slice(0, 40)) {
    const rows = await run(
      `WITH v AS (SELECT ${asText(col.name)} v, count(*)::DOUBLE n FROM ${c.t} WHERE ${ident(col.name)} IS NOT NULL GROUP BY 1),
            norm AS (SELECT v, n, ${variantKey('v')} key FROM v),
            g AS (SELECT key, sum(n) total, count(*) OVER () groups FROM norm GROUP BY key HAVING count(*) > 1)
       SELECT g.key, g.groups::DOUBLE groups, g.total::DOUBLE total, norm.v, norm.n FROM g JOIN norm USING (key) ORDER BY g.total DESC, g.key, norm.n DESC LIMIT 40`
    )
    if (!rows.length) continue
    const byKey = new Map<string, { total: number; variants: { v: string; n: number }[] }>()
    for (const r of rows) {
      const key = String(r.key)
      const group = byKey.get(key) ?? { total: Number(r.total), variants: [] }
      group.variants.push({ v: String(r.v), n: Number(r.n) })
      byKey.set(key, group)
    }
    const groups = [...byKey.values()]
    const affected = num(rows[0].groups) ?? groups.length
    const touched = groups.reduce((s, x) => s + x.total, 0)
    out.push({
      id: `variants-${col.name}`,
      severity: 'notable',
      category: 'quality',
      title: `${col.name} spells the same value more than one way`,
      detail: `${plural(affected, 'value')} appear${affected === 1 ? 's' : ''} with different capitalisation or stray spaces, so charts split one category into several.`,
      facts: [fact('Values affected', fmt(affected)), fact('Rows in the affected values', fmt(touched)), fact('Distinct values in field', fmt(col.distinct))],
      examples: groups.slice(0, 4).map((g) => g.variants.slice(0, 4).map((x) => `${quote(x.v)} (${fmt(x.n)})`).join(' / ')),
      columns: [col.name],
      advice: 'Totals for this field are split across the spellings, so each looks smaller than it is. Standardise them in the source, or recode them in a calculated field before comparing groups.',
      chart: { chart: 'bar', x: col.name, agg: 'count' },
      score: Math.min(1, touched / c.p.rowCount),
      fixes: fixesFor(c, col.name, [{ label: 'Merge spellings', step: { kind: 'mergeVariants', column: col.name } }])
    })
  }
  return out
}

const SENTINELS = new Set([-1, -99, -999, -9999, -99999, -9999999, 999, 9999, 99999, 999999, 9999999])

async function sentinels(c: Ctx): Promise<Insight[]> {
  const out: Insight[] = []
  for (const col of c.measures) {
    if (col.count <= MIN_ROWS) continue
    const d = cast(col.name)
    const candidates = [col.min, col.max].map(Number).filter((v, i, all) => SENTINELS.has(v) && all.indexOf(v) === i)
    for (const v of candidates) {
      const [r] = await run(
        `SELECT count(*) FILTER (WHERE ${d} = ${v})::DOUBLE n, avg(${d}) mean_all, avg(${d}) FILTER (WHERE ${d} <> ${v}) mean_rest,
                min(${d}) FILTER (WHERE ${d} <> ${v}) lo, max(${d}) FILTER (WHERE ${d} <> ${v}) hi FROM ${c.t}`
      )
      const n = Number(r.n)
      const lo = num(r.lo)
      const hi = num(r.hi)
      const rest = num(r.mean_rest)
      const all = num(r.mean_all)
      if (n < 3 || n / col.count < 0.002 || lo === null || hi === null || rest === null || all === null) continue
      const stands = v === -1 ? lo >= 0 : v > 0 ? hi < v / 2 && v === Number(col.max) : lo > v / 2 && v === Number(col.min)
      if (!stands) continue
      const shift = rest !== 0 ? Math.abs(all - rest) / Math.abs(rest) : 0
      out.push({
        id: `sentinel-${col.name}-${v}`,
        severity: n / col.count >= 0.01 || shift >= 0.1 ? 'notable' : 'info',
        category: 'quality',
        title: `${col.name} may use ${fmt(v)} to mean "no value"`,
        detail: `${fmt(n)} rows (${pct(n / col.count)}) hold exactly ${fmt(v)}, far from every other value (which run from ${fmt(lo)} to ${fmt(hi)}). That pattern usually marks missing data rather than a real measurement.`,
        facts: [
          fact('Rows with this value', `${fmt(n)} (${pct(n / col.count)})`),
          fact('Other values range', `${fmt(lo)} to ${fmt(hi)}`),
          fact('Mean with it', fmt(all)),
          fact('Mean without it', `${fmt(rest)} (${signedPct((rest - all) / Math.abs(all || 1))})`)
        ],
        columns: [col.name],
        advice: `Averages and totals include ${fmt(v)} as if it were real. If it means "unknown", blank it in the source or exclude it with a filter.`,
        chart: { chart: 'histogram', x: col.name },
        score: Math.min(1, shift + n / col.count)
      })
    }
  }
  return out
}

async function oddDates(c: Ctx): Promise<Insight[]> {
  const out: Insight[] = []
  for (const col of c.p.columns.filter((x) => x.kind === 'temporal' && x.count > 0)) {
    const v = ident(col.name)
    const [r] = await run(
      `SELECT count(*) FILTER (WHERE ${v} > current_date + INTERVAL 1 YEAR)::DOUBLE future, count(*) FILTER (WHERE ${v} < DATE '1900-01-01')::DOUBLE ancient FROM ${c.t}`
    )
    const future = Number(r.future)
    const ancient = Number(r.ancient)
    if (!future && !ancient) continue
    const examples: string[] = []
    if (future) for (const e of await run(`SELECT DISTINCT CAST(${v} AS VARCHAR) v FROM ${c.t} WHERE ${v} > current_date + INTERVAL 1 YEAR ORDER BY 1 DESC LIMIT 3`)) examples.push(`${String(e.v).slice(0, 10)} (future)`)
    if (ancient) for (const e of await run(`SELECT DISTINCT CAST(${v} AS VARCHAR) v FROM ${c.t} WHERE ${v} < DATE '1900-01-01' ORDER BY 1 LIMIT 3`)) examples.push(`${String(e.v).slice(0, 10)} (before 1900)`)
    const share = (future + ancient) / col.count
    out.push({
      id: `dates-${col.name}`,
      severity: share >= 0.01 ? 'notable' : 'info',
      category: 'quality',
      title: `${col.name} has dates that may be mistakes`,
      detail: `${[future && `${fmt(future)} are more than a year in the future`, ancient && `${fmt(ancient)} are before 1900`].filter(Boolean).join(' and ')}. These are often typos in the year or placeholders such as 9999-12-31, and they stretch every time axis.`,
      facts: [fact('Earliest', String(col.min).slice(0, 10)), fact('Latest', String(col.max).slice(0, 10)), ...(future ? [fact('More than a year ahead', fmt(future))] : []), ...(ancient ? [fact('Before 1900', fmt(ancient))] : [])],
      examples,
      columns: [col.name],
      advice: 'Check them against the source. If the data legitimately includes forecasts or due dates, ignore this; otherwise filter or correct them before looking at trends.',
      score: Math.min(1, share * 10)
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Distributions: outliers, concentration, dominant categories
// ---------------------------------------------------------------------------

async function distributions(c: Ctx): Promise<Insight[]> {
  const out: Insight[] = []
  for (const col of c.measures) {
    if (col.count <= MIN_ROWS || col.q1 == null || col.q3 == null || col.median == null) continue
    const d = cast(col.name)
    const iqr = col.q3 - col.q1
    const median = col.median
    const outliers = col.outliers ?? 0
    // How far the farthest value sits from the median, in IQRs: a few wild values matter even when they are under 1% of rows.
    const reachOfRange = iqr > 0 ? Math.max(Number(col.max) - median, median - Number(col.min)) / iqr : 0

    // Most rows hold one value (often zero): the quartiles collapse, so the outlier rule would flag everything else.
    if (iqr === 0) {
      const [r] = await run(
        `SELECT count(*) FILTER (WHERE ${d} = ${median})::DOUBLE same, avg(${d}) FILTER (WHERE ${d} <> ${median}) mean_o, min(${d}) FILTER (WHERE ${d} <> ${median}) lo,
                max(${d}) FILTER (WHERE ${d} <> ${median}) hi, quantile_cont(${d}, 0.5) FILTER (WHERE ${d} <> ${median}) med_o FROM ${c.t}`
      )
      const same = Number(r.same)
      if (same / col.count < 0.5 || same === col.count) continue
      const other = col.count - same
      out.push({
        id: `mostly-${col.name}`,
        severity: 'info',
        category: 'distribution',
        title: `${col.name} is mostly ${fmt(median)}`,
        detail: `${pct(same / col.count)} of rows hold exactly ${fmt(median)}, so ordinary averages and outlier rules describe the pile of identical values, not the rest.`,
        facts: [
          fact(`Rows equal to ${fmt(median)}`, `${fmt(same)} (${pct(same / col.count)})`),
          fact('Rows with another value', fmt(other)),
          fact('Mean of the others', fmt(num(r.mean_o) ?? NaN)),
          fact('Median of the others', fmt(num(r.med_o) ?? NaN)),
          fact('Range of the others', `${fmt(num(r.lo) ?? NaN)} to ${fmt(num(r.hi) ?? NaN)}`),
          fact('Mean across all rows', fmt(col.mean ?? NaN))
        ],
        columns: [col.name],
        advice: `The average across all rows (${fmt(col.mean ?? NaN)}) blends many ${fmt(median)}s with a few real values. To see the typical size of the others, filter ${fmt(median)} out first.`,
        chart: { chart: 'histogram', x: col.name },
        score: same / col.count
      })
      continue
    }

    const lo = col.q1 - 1.5 * iqr
    const hi = col.q3 + 1.5 * iqr
    const share = outliers / col.count
    if (outliers >= 1 && (share >= 0.01 || reachOfRange >= 10) && Number.isFinite(lo) && Number.isFinite(hi)) {
      const [r] = await run(
        `SELECT count(*) FILTER (WHERE ${d} > ${hi})::DOUBLE above, count(*) FILTER (WHERE ${d} < ${lo})::DOUBLE below, avg(${d}) FILTER (WHERE ${d} BETWEEN ${lo} AND ${hi}) trimmed FROM ${c.t}`
      )
      const extremes = await run(`SELECT ${d} v FROM ${c.t} WHERE ${d} < ${lo} OR ${d} > ${hi} ORDER BY abs(${d} - (${median})) DESC LIMIT 3`)
      const above = Number(r.above)
      const below = Number(r.below)
      const trimmed = num(r.trimmed)
      const furthest = num(extremes[0]?.v)
      const reach = furthest === null ? 0 : Math.abs(furthest - median) / iqr
      const skewed = share >= 0.15
      const mean = col.mean ?? NaN
      const pull = trimmed !== null && trimmed !== 0 ? (mean - trimmed) / Math.abs(trimmed) : 0
      out.push({
        id: `outliers-${col.name}`,
        severity: skewed ? 'info' : share >= 0.05 || reach >= 10 ? 'notable' : 'info',
        category: 'outlier',
        title: skewed ? `${col.name} is heavily skewed: ${pct(share)} of values sit outside the usual range` : `${col.name} has ${plural(outliers, 'outlier')}`,
        detail: sentence(
          `${pct(share)} of values fall more than 1.5×IQR outside the middle half of the data (${fmt(col.q1)} to ${fmt(col.q3)})${reach >= 10 ? `, and the furthest sits ${fmt(reach)} IQRs from the median` : ''}. ${
            skewed ? 'With this many, the distribution simply has a long tail rather than containing errors.' : `Averages are likely pulled by them; the median is ${fmt(median)}.`
          }`
        ),
        facts: [
          fact('Outliers', `${fmt(outliers)} (${pct(share)})`),
          fact(`Above ${fmt(hi)}`, fmt(above)),
          fact(`Below ${fmt(lo)}`, fmt(below)),
          fact('Usual range (middle half)', `${fmt(col.q1)} to ${fmt(col.q3)}`),
          fact('Median', fmt(median)),
          fact('Mean, all rows', fmt(mean)),
          ...(trimmed !== null ? [fact('Mean, outliers removed', `${fmt(trimmed)} (${Math.abs(pull) < 0.005 ? 'no change' : `${signedPct(pull)} with them`})`)] : []),
          ...(furthest !== null ? [fact('Furthest value', `${fmt(furthest)} (${fmt(reach)} IQRs from the median)`)] : [])
        ],
        examples: extremes.map((e) => fmt(Number(e.v))),
        columns: [col.name],
        advice: skewed
          ? `Prefer the median (${fmt(median)}) to the mean for typical values, and consider a log scale or a histogram when charting it.`
          : 'Check the largest values against the source: they may be typos or unit mix-ups. If they are real, report medians next to averages, since a few rows move the mean.',
        chart: { chart: 'histogram', x: col.name },
        score: Math.min(1, share * 4 + reach / 100)
      })
      continue
    }

    if (col.stddev && col.mean != null) {
      const skew = (col.mean - median) / col.stddev
      if (Math.abs(skew) > 0.5) {
        let concentration: number | null = null
        if (Number(col.min) >= 0) {
          const [r] = await run(`SELECT sum(${d}) FILTER (WHERE ${d} >= __p) / nullif(sum(${d}), 0) share FROM ${c.t}, (SELECT quantile_cont(${d}, 0.9) __p FROM ${c.t})`)
          concentration = num(r.share)
        }
        const side = skew > 0
        out.push({
          id: `skew-${col.name}`,
          severity: 'info',
          category: 'distribution',
          title: `${col.name} is skewed ${side ? 'right' : 'left'}`,
          detail: `The mean (${fmt(col.mean)}) sits well ${side ? 'above' : 'below'} the median (${fmt(median)}), so a few ${side ? 'large' : 'small'} values dominate the average.${
            concentration !== null && concentration > 0.3 ? ` The top 10% of rows hold ${pct(concentration)} of the total.` : ''
          }`,
          facts: [
            fact('Mean', fmt(col.mean)),
            fact('Median', fmt(median)),
            fact('Skew ((mean − median) / std dev)', fmt(skew)),
            fact('Range', `${fmt(Number(col.min))} to ${fmt(Number(col.max))}`),
            ...(concentration !== null ? [fact('Share of total in the top 10% of rows', pct(concentration))] : [])
          ],
          columns: [col.name],
          advice: `Use the median (${fmt(median)}) for a typical row. Totals are driven by the ${side ? 'largest' : 'smallest'} rows, so look at what they have in common.`,
          chart: { chart: 'histogram', x: col.name },
          score: Math.min(1, Math.abs(skew) / 2)
        })
      }
    }
  }

  for (const col of c.p.columns) {
    if (!(col.kind === 'text' || col.kind === 'boolean') || !col.top?.length || col.count <= 0 || col.distinct <= 1 || c.textIds.has(col.name)) continue
    const share = col.top[0].count / col.count
    if (share < 0.6) continue
    const next = col.top.slice(0, 3)
    const restShare = 1 - next.reduce((s, x) => s + x.count, 0) / col.count
    out.push({
      id: `dominant-${col.name}`,
      severity: 'info',
      category: 'distribution',
      title: `${col.name} is dominated by ${quote(col.top[0].value)}`,
      detail: `${pct(share)} of rows share that value across ${fmt(col.distinct)} distinct values.`,
      facts: [
        ...next.map((x, i) => fact(i === 0 ? 'Most common' : `#${i + 1}`, `${quote(x.value)}: ${fmt(x.count)} rows (${pct(x.count / col.count)})`)),
        fact('Distinct values', fmt(col.distinct)),
        ...(col.distinct > 3 ? [fact('Everything else', pct(Math.max(0, restShare)))] : [])
      ],
      columns: [col.name],
      advice: `Totals and averages broken down by ${col.name} will mostly describe ${quote(col.top[0].value)}. To learn about the rest, filter it out or compare the small groups by their averages rather than their totals.`,
      chart: { chart: 'bar', x: col.name, agg: 'count' },
      score: share
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Relationships
// ---------------------------------------------------------------------------

async function correlations(c: Ctx): Promise<Insight[]> {
  const cols = c.analytic.slice(0, MAX_RELATIONSHIP_COLUMNS)
  if (c.analytic.length > cols.length) c.notes.push(`Relationships were checked for the first ${cols.length} of ${c.analytic.length} numeric fields.`)
  if (cols.length < 2) return []
  const pairs: [string, string][] = []
  for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) pairs.push([cols[i].name, cols[j].name])
  const usable = pairs.filter(([a, b]) => !derivedFrom(c, a, b) && !derivedFrom(c, b, a))
  if (usable.length < pairs.length) c.notes.push(`${plural(pairs.length - usable.length, 'relationship')} between a calculated field and the fields it is built from ${pairs.length - usable.length === 1 ? 'was' : 'were'} left out, since they are linked by definition.`)

  const found: { a: string; b: string; r: number; n: number; p: number }[] = []
  for (let i = 0; i < usable.length; i += 100) {
    const chunk = usable.slice(i, i + 100)
    const exprs = chunk.flatMap(([a, b], k) => [`corr(${cast(a)}, ${cast(b)}) r${k}`, `regr_count(${cast(b)}, ${cast(a)})::DOUBLE n${k}`])
    const [r] = await run(`SELECT ${exprs.join(', ')} FROM ${c.t}`)
    chunk.forEach(([a, b], k) => {
      const rr = num(r[`r${k}`])
      const n = num(r[`n${k}`]) ?? 0
      if (rr === null || n < 10 || Math.abs(rr) < 0.5) return
      // Many pairs are tested at once, so the p-value is multiplied by their number (Bonferroni).
      const p = Math.min(1, corrPValue(rr, n) * usable.length)
      if (p < 0.05) found.push({ a, b, r: rr, n, p })
    })
  }
  found.sort((x, y) => Math.abs(y.r) - Math.abs(x.r))
  if (found.length > 8) c.notes.push(`${found.length - 8} weaker relationships were found but not shown.`)

  const out: Insight[] = []
  for (const f of found.slice(0, 8)) {
    const [fit] = await run(`SELECT regr_slope(${cast(f.b)}, ${cast(f.a)}) slope FROM ${c.t}`)
    const [rank] = await run(
      `SELECT corr(ra, rb) rho FROM (SELECT rank() OVER (ORDER BY ${cast(f.a)}) ra, rank() OVER (ORDER BY ${cast(f.b)}) rb FROM ${c.t} WHERE ${ident(f.a)} IS NOT NULL AND ${ident(f.b)} IS NOT NULL)`
    )
    const slope = num(fit?.slope)
    const rho = num(rank?.rho)
    const strong = Math.abs(f.r) >= 0.8
    const driven = rho !== null && Math.abs(rho) < Math.abs(f.r) - 0.2
    const curved = rho !== null && Math.abs(rho) > Math.abs(f.r) + 0.2
    const up = f.r > 0
    out.push({
      id: `corr-${f.a}-${f.b}`,
      severity: strong && !driven ? 'notable' : 'info',
      category: 'correlation',
      title: `${f.a} and ${f.b} move ${up ? 'together' : 'in opposite directions'}`,
      detail: sentence(
        `As ${f.a} rises, ${f.b} tends to ${up ? 'rise' : 'fall'} (correlation ${f.r.toFixed(2)}, ${strong ? 'strong' : 'moderate'}, ${up ? 'positive' : 'negative'}). ${
          driven
            ? `The rank correlation is only ${rho!.toFixed(2)}, so a few extreme values are probably doing much of the work.`
            : curved
              ? `The rank correlation is stronger (${rho!.toFixed(2)}): the link is consistent but not a straight line.`
              : ''
        }`
      ),
      facts: [
        fact('Correlation (Pearson r)', f.r.toFixed(2)),
        ...(rho !== null ? [fact('Rank correlation (Spearman)', rho.toFixed(2))] : []),
        fact('Variation in common (r²)', pct(f.r ** 2)),
        fact('Rows compared', fmt(f.n)),
        fact('Confidence', `${formatP(f.p)} (adjusted for ${fmt(usable.length)} pairs tested)`),
        ...(slope !== null ? [fact('Typical change', `Each +1 in ${f.a} goes with ${signed(slope)} in ${f.b}`)] : [])
      ],
      columns: [f.a, f.b],
      advice: driven
        ? 'Open the scatter plot and look for a handful of far-out points. Without them the relationship is much weaker. A correlation alone does not show that one causes the other.'
        : 'Open the scatter plot to check it holds across the whole range and is not produced by a third factor, such as a category that raises both. A correlation alone does not show that one causes the other.',
      chart: { chart: 'scatter', x: f.a, y: f.b },
      score: Math.abs(f.r)
    })
  }
  return out
}

interface SegmentGroup extends Group {
  value: string
}

async function segments(c: Ctx): Promise<Insight[]> {
  const measures = c.analytic.slice(0, MAX_SEGMENT_MEASURES)
  if (c.analytic.length > measures.length) c.notes.push(`Group differences were checked for the first ${measures.length} of ${c.analytic.length} numeric fields.`)
  const dims = c.dimensions.slice(0, MAX_SEGMENT_DIMENSIONS)
  if (c.dimensions.length > dims.length) c.notes.push(`Group differences were checked for the first ${dims.length} of ${c.dimensions.length} category fields.`)
  if (!measures.length || !dims.length) return []
  // Tiny groups (often misspellings of a real one) would top every ranking by chance.
  const minGroup = Math.min(50, Math.max(5, Math.ceil(c.p.rowCount * 0.01)))
  const found: { dim: string; measure: ColumnProfile; adjusted: number; groups: SegmentGroup[]; small: number; overall: number; n: number }[] = []

  for (const dim of dims) {
    const exprs = measures.flatMap((m, i) => [`count(${ident(m.name)})::DOUBLE n${i}`, `avg(${cast(m.name)}) a${i}`, `var_samp(${cast(m.name)}) v${i}`])
    const rows = await run(`SELECT COALESCE(${asText(dim.name)}, '(empty)') v, ${exprs.join(', ')} FROM ${c.t} GROUP BY 1`)
    measures.forEach((m, i) => {
      const all = rows.map((r) => ({ value: String(r.v), n: Number(r[`n${i}`]), mean: Number(r[`a${i}`]), variance: Number(r[`v${i}`] ?? 0) })).filter((g) => g.n > 0)
      const groups = all.filter((g) => g.n >= minGroup)
      const stat = anova(groups)
      if (!stat || stat.n < 30 || stat.adjusted < 0.1) return
      const total = groups.reduce((s, g) => s + g.n, 0)
      found.push({ dim: dim.name, measure: m, adjusted: stat.adjusted, groups, small: all.length - groups.length, overall: groups.reduce((s, g) => s + g.n * g.mean, 0) / total, n: total })
    })
  }

  const perMeasure = new Map<string, number>()
  const out: Insight[] = []
  for (const f of found.sort((a, b) => b.adjusted - a.adjusted)) {
    const used = perMeasure.get(f.measure.name) ?? 0
    if (used >= 3 || out.length >= 8) continue
    perMeasure.set(f.measure.name, used + 1)
    const ordered = [...f.groups].sort((a, b) => b.mean - a.mean)
    const top = ordered[0]
    const bottom = ordered[ordered.length - 1]
    const gap = top.mean > 0 && bottom.mean > 0 ? `${(top.mean / bottom.mean).toFixed(1)}× higher` : `${fmt(top.mean - bottom.mean)} higher`
    out.push({
      id: `segment-${f.dim}-${f.measure.name}`,
      severity: f.adjusted >= 0.3 ? 'notable' : 'info',
      category: 'segment',
      title: `${f.measure.name} varies by ${f.dim}`,
      detail: `Average ${f.measure.name} is highest for ${quote(top.value)} (${fmt(top.mean)}) and lowest for ${quote(bottom.value)} (${fmt(bottom.mean)}). ${f.dim} accounts for ${pct(f.adjusted)} of the differences between rows.`,
      facts: [
        fact('Variation explained (adjusted)', pct(f.adjusted)),
        fact('Highest average', `${quote(top.value)}: ${fmt(top.mean)} (${fmt(top.n)} rows)`),
        fact('Lowest average', `${quote(bottom.value)}: ${fmt(bottom.mean)} (${fmt(bottom.n)} rows)`),
        fact('Gap', `${quote(top.value)} is ${gap}`),
        fact('Overall average', fmt(f.overall)),
        fact('Groups compared', `${fmt(f.groups.length)}${f.small ? ` (${plural(f.small, 'group')} under ${minGroup} rows left out)` : ''}`),
        fact('Rows compared', fmt(f.n))
      ],
      columns: [f.dim, f.measure.name],
      advice: `Break ${f.measure.name} down by ${f.dim}, or filter on it, to follow this up. Gaps between groups can come from group size or mix, so look at the row counts before acting on them.`,
      chart: { chart: 'bar', x: f.dim, y: f.measure.name, agg: 'avg' },
      score: f.adjusted
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

type Period = 'month' | 'week' | 'day'

const isoDay = (s: string): string => s.slice(0, 10)

function next(iso: string, bin: Period): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  if (bin === 'month') date.setUTCMonth(date.getUTCMonth() + 1)
  else date.setUTCDate(date.getUTCDate() + (bin === 'week' ? 7 : 1))
  return date.toISOString().slice(0, 10)
}

const label = (iso: string, bin: Period): string => (bin === 'month' ? iso.slice(0, 7) : iso)

/** The date field the time-based checks use: the one with the most values, avoiding fields that are about people or deadlines. */
function pickTime(c: Ctx): ColumnProfile | null {
  const odd = /birth|dob|born|expir|due|deadline|updated|modified/i
  const times = c.p.columns.filter((col) => col.kind === 'temporal' && col.count > 0)
  times.sort((a, b) => Number(odd.test(a.name)) - Number(odd.test(b.name)) || b.count - a.count)
  if (times.length > 1) c.notes.push(`Trends use ${times[0].name} (${times.length > 2 ? 'the date field most rows have a value for' : 'the better populated date field'}); ${times.slice(1).map((x) => x.name).join(', ')} ${times.length > 2 ? 'were' : 'was'} not examined.`)
  return times[0] ?? null
}

async function trends(c: Ctx): Promise<Insight[]> {
  const time = pickTime(c)
  if (!time) return []
  const t = ident(time.name)
  const [span] = await run(`SELECT date_diff('day', CAST(min(${t}) AS DATE), CAST(max(${t}) AS DATE))::DOUBLE d FROM ${c.t}`)
  const days = num(span.d) ?? 0
  const bin: Period = days >= 730 ? 'month' : days >= 90 ? 'week' : 'day'
  const measures = c.analytic.slice(0, 8)
  const exprs = measures.flatMap((m, i) => [`avg(${cast(m.name)}) a${i}`, `count(${ident(m.name)})::DOUBLE k${i}`])
  const rows = await run(
    `SELECT CAST(date_trunc('${bin}', ${t}) AS VARCHAR) b, count(*)::DOUBLE cnt${exprs.length ? `, ${exprs.join(', ')}` : ''} FROM ${c.t} WHERE ${t} IS NOT NULL GROUP BY 1 ORDER BY 1`
  )
  let series = rows.map((r) => ({ b: isoDay(String(r.b)), cnt: Number(r.cnt), r }))
  if (series.length < 8) {
    c.notes.push(`${time.name} covers only ${plural(series.length, bin)}, which is too short to look for trends.`)
    return []
  }

  // A first or last period that is only partly covered would look like a drop or rise that never happened.
  const typical = [...series].map((s) => s.cnt).sort((a, b) => a - b)[series.length >> 1]
  const trimmedEnds: string[] = []
  if (series[series.length - 1].cnt < typical * 0.5) trimmedEnds.push(`last ${bin} (${label(series[series.length - 1].b, bin)})`)
  if (series[0].cnt < typical * 0.5) trimmedEnds.push(`first ${bin} (${label(series[0].b, bin)})`)
  if (trimmedEnds.length) {
    series = series.filter((s, i) => !(i === series.length - 1 && s.cnt < typical * 0.5) && !(i === 0 && s.cnt < typical * 0.5))
    c.notes.push(`Trends leave out the ${trimmedEnds.join(' and ')}: it has under half the usual number of rows and is probably incomplete.`)
  }

  // Every period between the first and last one, so gaps count as time passing
  const calendar: string[] = []
  for (let d = series[0].b; d <= series[series.length - 1].b && calendar.length < 5000; d = next(d, bin)) calendar.push(d)
  const index = new Map(calendar.map((d, i) => [d, i]))
  if (calendar[calendar.length - 1] !== series[series.length - 1].b) {
    c.notes.push(`${time.name} spans too many ${bin}s to examine gaps and trends.`)
    return []
  }
  const out: Insight[] = []
  const range = `${label(series[0].b, bin)} to ${label(series[series.length - 1].b, bin)}`

  const absent = calendar.length - series.length
  if (absent >= 2 && absent / calendar.length >= 0.05) {
    const present = new Set(series.map((s) => s.b))
    const holes = calendar.filter((d) => !present.has(d))
    let longest = { from: holes[0], len: 1 }
    for (let i = 0, streak = 1; i < holes.length; i++) {
      streak = i > 0 && next(holes[i - 1], bin) === holes[i] ? streak + 1 : 1
      if (streak > longest.len) longest = { from: holes[i - streak + 1], len: streak }
    }
    out.push({
      id: `gaps-${time.name}`,
      severity: absent / calendar.length >= 0.2 ? 'notable' : 'info',
      category: 'quality',
      title: `${time.name} has no records in ${plural(absent, bin)}`,
      detail: `${plural(absent, bin)} of the ${fmt(calendar.length)} between ${range} contain no rows at all, so the data has gaps in time.`,
      facts: [
        fact('Periods without rows', `${fmt(absent)} of ${fmt(calendar.length)} (${pct(absent / calendar.length)})`),
        fact('Longest gap', `${plural(longest.len, bin)} from ${label(longest.from, bin)}`),
        fact('Date range', range),
        fact('Grouped by', bin)
      ],
      examples: holes.slice(0, 5).map((h) => label(h, bin)),
      columns: [time.name],
      advice: 'Totals per period will drop to zero in the gaps and averages skip them, which can look like a collapse or a rebound. Find out whether nothing happened or the data was not collected.',
      chart: { chart: 'line', x: time.name, timeBin: bin, agg: 'count' },
      score: absent / calendar.length
    })
  }

  const describe = (points: { x: number; y: number; b: string }[], name: string | null, chart: Insight['chart']): Insight | null => {
    if (points.length < 8) return null
    const fit = linearFit(points.map((q) => q.x), points.map((q) => q.y))
    if (!fit) return null
    const p = corrPValue(fit.r, points.length)
    if (Math.abs(fit.r) < 0.5 || p >= 0.01) return null
    const m = Math.min(3, Math.floor(points.length / 3))
    const avg = (xs: { y: number }[]): number => xs.reduce((s, q) => s + q.y, 0) / xs.length
    const first = avg(points.slice(0, m))
    const last = avg(points.slice(-m))
    const change = first !== 0 ? (last - first) / Math.abs(first) : null
    const peak = points.reduce((a, q) => (q.y > a.y ? q : a))
    const low = points.reduce((a, q) => (q.y < a.y ? q : a))
    const up = fit.r > 0
    const volume = name === null
    const subject = volume ? `Rows per ${bin}` : `Average ${name}`
    return {
      id: volume ? `trend-volume-${time.name}` : `trend-${name}`,
      severity: Math.abs(fit.r) >= 0.8 && p < 0.001 ? 'notable' : 'info',
      category: 'trend',
      title: volume ? `Record volume is ${up ? 'growing' : 'shrinking'} over ${time.name}` : `Average ${name} is trending ${up ? 'up' : 'down'} over ${time.name}`,
      detail: `${subject} moved from ${fmt(first)} to ${fmt(last)}${change === null ? '' : ` (${signedPct(change)})`} across ${plural(points.length, bin)}, trend strength r = ${fit.r.toFixed(2)}.`,
      facts: [
        fact('Trend strength (r)', fit.r.toFixed(2)),
        fact('Variation in common (r²)', pct(fit.r ** 2)),
        fact('Confidence', formatP(p)),
        fact(`Start → end${m > 1 ? ` (average of ${m} ${bin}s)` : ''}`, `${fmt(first)} → ${fmt(last)}${change === null ? '' : ` (${signedPct(change)})`}`),
        fact(`Typical change per ${bin}`, signed(fit.slope)),
        fact('Peak', `${fmt(peak.y)} in ${label(peak.b, bin)}`),
        fact('Lowest', `${fmt(low.y)} in ${label(low.b, bin)}`),
        fact('Period', `${range} (${plural(points.length, bin)} with data)`),
        fact('Date field', time.name)
      ],
      columns: volume ? [time.name] : [time.name, name!],
      advice: volume
        ? 'More or fewer records can mean real activity changed, or that collection or coverage did. Check this before reading the trends of other measures, which may reflect the same shift in mix.'
        : 'Open the chart to see whether the change is steady or caused by a single jump. A trend line only describes the past; seasonal swings and one-off events can also look like trends in short histories.',
      chart,
      score: Math.abs(fit.r)
    }
  }

  const volume = describe(
    calendar.map((d, x) => ({ x, y: series.find((s) => s.b === d)?.cnt ?? 0, b: d })),
    null,
    { chart: 'line', x: time.name, timeBin: bin, agg: 'count' }
  )
  if (volume) out.push(volume)

  measures.forEach((m, i) => {
    const points = series.filter((s) => Number(s.r[`k${i}`]) > 0 && num(s.r[`a${i}`]) !== null).map((s) => ({ x: index.get(s.b) ?? 0, y: Number(s.r[`a${i}`]), b: s.b }))
    const found = describe(points, m.name, { chart: 'line', x: time.name, timeBin: bin, y: m.name, agg: 'avg' })
    if (found) out.push(found)
  })
  return out
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const severityRank = { warning: 0, notable: 1, info: 2 } as const
const reports = new WeakMap<DatasetProfile, Promise<InsightReport>>()

async function analyse(ds: Dataset, p: DatasetProfile): Promise<InsightReport> {
  const c = context(ds, p)
  const found: Insight[] = []
  const columns = ds.columns.filter((x) => !x.coded).length
  if (p.rowCount === 0) return { insights: [], notes: ['The dataset has no rows.'], rows: 0, columns, ms: 0 }

  const attempt = async (name: string, check: () => Promise<Insight[]> | Insight[]): Promise<void> => {
    if (Date.now() - c.start > BUDGET_MS) {
      c.notes.push(`The ${name} check was skipped because the analysis was taking too long.`)
      return
    }
    try {
      found.push(...(await check()))
    } catch (e) {
      c.notes.push(`The ${name} check could not run: ${reason(e)}`)
    }
  }

  await attempt('duplicate rows', () => duplicates(c))
  await attempt('missing data', () => missing(c))
  await attempt('text format', () => textProblems(c))
  await attempt('constant and identifier fields', () => constantsAndIdentifiers(c))
  await attempt('inconsistent labels', () => labelVariants(c))
  await attempt('placeholder numbers', () => sentinels(c))
  await attempt('date range', () => oddDates(c))
  await attempt('distribution', () => distributions(c))
  await attempt('relationships', () => correlations(c))
  await attempt('group differences', () => segments(c))
  await attempt('time', () => trends(c))

  const seen = new Map<string, number>()
  for (const i of found) {
    const n = (seen.get(i.id) ?? 0) + 1
    seen.set(i.id, n)
    if (n > 1) i.id = `${i.id}~${n}`
  }
  found.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || (b.score ?? 0) - (a.score ?? 0))
  return { insights: found, notes: c.notes, rows: p.rowCount, columns, ms: Date.now() - c.start }
}

/** Findings for a dataset. The result is kept until the dataset's profile is rebuilt (calculated fields changed). */
export async function insights(id: string): Promise<InsightReport> {
  const ds = get(id)
  const p = await profile(id)
  let report = reports.get(p)
  if (!report) {
    report = analyse(ds, p)
    reports.set(p, report)
    report.catch(() => reports.delete(p))
  }
  return report
}
