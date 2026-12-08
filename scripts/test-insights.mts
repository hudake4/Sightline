// Insights: statistics helpers, planted problems in a synthetic dataset, and hostile inputs.
// Usage: node --experimental-strip-types scripts/test-insights.mts
import { registerHooks } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The app's sources use extensionless imports (bundler style); let Node resolve them to .ts.
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx)
    } catch (e) {
      if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(`${spec}.ts`, ctx)
      throw e
    }
  }
})
const db = await import('../src/main/db.ts')
const calc = await import('../src/main/calcFields.ts')
const { insights } = await import('../src/main/insights.ts')
const stats = await import('../src/main/insightStats.ts')

let failures = 0
const check = (ok: unknown, label: string, detail?: unknown): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`)
  if (!ok) failures++
}

// ---------------------------------------------------------------------------
// Statistics helpers
// ---------------------------------------------------------------------------

check(Math.abs(stats.erfc(0) - 1) < 1e-6 && Math.abs(stats.erfc(1) - 0.157299) < 1e-5 && Math.abs(stats.erfc(-1) - 1.842701) < 1e-5, 'erfc matches known values')
const p30 = stats.corrPValue(0.5, 30)
check(p30 > 0.003 && p30 < 0.006, 'r = 0.5 on 30 pairs is significant at about 0.005', p30)
check(stats.corrPValue(0.5, 6) > 0.1, 'the same r on 6 pairs is not significant', stats.corrPValue(0.5, 6))
check(stats.corrPValue(0.9, 3) === 1 && stats.corrPValue(NaN, 100) === 1, 'too few pairs or no correlation gives p = 1')
check(stats.corrPValue(1, 50) < 1e-12 && Number.isFinite(stats.corrPValue(-1, 50)), 'a perfect correlation does not blow up')
const fit = stats.linearFit([0, 1, 2, 3, 4], [1, 3, 5, 7, 9])
check(fit && Math.abs(fit.slope - 2) < 1e-9 && Math.abs(fit.intercept - 1) < 1e-9 && Math.abs(fit.r - 1) < 1e-9, 'linearFit recovers y = 2x + 1')
check(stats.linearFit([1, 1, 1], [1, 2, 3]) === null && stats.linearFit([1, 2], [1, 2]) === null, 'linearFit refuses a flat x or fewer than 3 points')
const split = stats.anova([{ n: 20, mean: 10, variance: 1 }, { n: 20, mean: 50, variance: 1 }])
check(split && split.adjusted > 0.95, 'anova: groups far apart explain nearly everything', split)
const same = stats.anova([{ n: 20, mean: 10, variance: 4 }, { n: 20, mean: 10, variance: 4 }])
check(same && same.adjusted === 0, 'anova: identical groups explain nothing', same)
check(stats.anova([{ n: 5, mean: 1, variance: 0 }]) === null && stats.anova([{ n: 1, mean: 1, variance: 0 }, { n: 1, mean: 2, variance: 0 }]) === null, 'anova: one group, or one row per group, gives no answer')
const tiny = stats.anova(Array.from({ length: 10 }, (_, i) => ({ n: 2, mean: i % 2 ? 1.1 : 0.9, variance: 4 })))
check(tiny && tiny.adjusted < tiny.eta2 && tiny.adjusted < 0.1, 'anova: many small noisy groups are not overrated', tiny)
const shape = (name: string, type: string, count: number, distinct: number, min: number, max: number) => ({ name, type, count, distinct, min, max })
check(stats.isNumericIdentifier(shape('order_id', 'BIGINT', 100, 100, 7, 9000)), 'a unique integer named *_id is an identifier')
check(stats.isNumericIdentifier(shape('order_id', 'BIGINT', 100, 96, 7, 9000)), 'an ID column with a few repeated rows is still an identifier')
check(!stats.isNumericIdentifier(shape('customer_id', 'BIGINT', 100, 12, 7, 9000)), 'an ID that repeats a lot is a key, not a row label')
check(stats.isNumericIdentifier(shape('row', 'BIGINT', 100, 100, 1, 100)), 'a unique integer counting 1..n is an identifier')
check(!stats.isNumericIdentifier(shape('amount', 'DOUBLE', 100, 100, 1, 9000)), 'a unique decimal is not an identifier')
check(!stats.isNumericIdentifier(shape('units', 'BIGINT', 100, 12, 1, 12)), 'a repeating integer is not an identifier')
check(stats.isYearLike(shape('year', 'INTEGER', 50, 5, 2020, 2024)) && stats.isYearLike(shape('fiscal_year', 'BIGINT', 50, 5, 2020, 2024)) && !stats.isYearLike(shape('years_employed', 'BIGINT', 50, 5, 2, 30)) && !stats.isYearLike(shape('yearly_sales', 'BIGINT', 50, 5, 2020, 2024)), 'year columns are recognised by name and range')

// ---------------------------------------------------------------------------
// A dataset with known problems
// ---------------------------------------------------------------------------

let seed = 7
const rnd = (): number => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]

const dir = mkdtempSync(join(tmpdir(), 'sightline-insights-'))
try {
  const regions = ['North', 'South', 'East', 'West']
  const factor: Record<string, number> = { North: 1, South: 2.2, East: 1, West: 1.1 }
  const header = 'id,order_id,order_date,ship_date,region,country,units,price,revenue,discount,score,amount_text,mixed_text,status,notes,refunds,weight'
  const lines: string[] = []
  const start = Date.UTC(2022, 0, 1)
  let n = 0
  for (let day = 0; day < 1000; day++) {
    if (day >= 400 && day < 490) continue // three months without any rows
    for (let k = 0; k < 2; k++) {
      n++
      const date = new Date(start + day * 86400000).toISOString().slice(0, 10)
      const region = pick(regions)
      const label = rnd() < 0.04 ? (rnd() < 0.5 ? region.toLowerCase() : `${region} `) : region
      const units = 1 + Math.floor(rnd() * 20)
      const price = 50 + day * 0.05 + (rnd() - 0.5) * 10
      const revenue = units * price * factor[region]
      const ship = n % 700 === 0 ? '2999-01-01' : date
      const notes = region === 'South' && rnd() < 0.85 ? '' : rnd() < 0.05 ? '' : 'ok'
      const weight = n % 200 === 0 ? 1000000 : 50 + rnd() * 10
      lines.push(
        [
          n,
          `A-${String(n).padStart(5, '0')}`,
          date,
          ship,
          label,
          'US',
          units,
          price.toFixed(2),
          revenue.toFixed(2),
          rnd().toFixed(3),
          rnd() < 0.03 ? -999 : Math.floor(rnd() * 100),
          `"$${(1000 + rnd() * 9000).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}"`,
          n % 50 === 0 ? 'N/A' : String(Math.floor(rnd() * 500)),
          rnd() < 0.06 ? 'N/A' : pick(['open', 'closed', 'pending']),
          notes,
          rnd() < 0.8 ? 0 : Math.floor(rnd() * 100),
          weight.toFixed(2)
        ].join(',')
      )
    }
  }
  for (let i = 0; i < 5; i++) lines.push(lines[i * 3]) // exact copies
  const csv = join(dir, 'sales.csv')
  writeFileSync(csv, `${header}\n${lines.join('\n')}\n`)
  // Set INSIGHTS_SAMPLE_OUT to keep a copy of this dataset, e.g. to look at the Insights tab with it.
  if (process.env.INSIGHTS_SAMPLE_OUT) writeFileSync(process.env.INSIGHTS_SAMPLE_OUT, `${header}\n${lines.join('\n')}\n`)
  const ds = await db.importFile(csv)

  const report = await insights(ds.id)
  const byId = new Map(report.insights.map((i) => [i.id, i]))
  const has = (id: string, label: string): void => check(byId.has(id), label, byId.has(id) ? undefined : [...byId.keys()])
  const fact = (id: string, label: string): string => byId.get(id)?.facts?.find((f) => f.label.startsWith(label))?.value ?? ''

  console.log(`\n${report.insights.length} findings in ${report.ms} ms; notes: ${JSON.stringify(report.notes)}\n`)
  has('dupes', 'finds the exact copies')
  check(fact('dupes', 'Extra copies') === '5', 'counts them', fact('dupes', 'Extra copies'))
  has('constant-country', 'finds a field that never changes')
  has('unique-order_id', 'finds a text identifier')
  has('unique-id', 'finds a numeric identifier')
  has('missing-notes', 'finds the empty field')
  check(fact('missing-notes', 'Concentrated in').includes('South'), 'and that the gaps cluster in South', fact('missing-notes', 'Concentrated in'))
  has('textparse-amount_text', 'finds numbers stored as text ("$1,234.50")')
  has('textparse-mixed_text', 'finds a number field spoiled by N/A')
  check(byId.get('textparse-mixed_text')?.examples?.some((e) => e.includes('N/A')), 'and shows the entries that fail', byId.get('textparse-mixed_text')?.examples)
  has('placeholder-status', 'finds placeholder text in a category field')
  has('variants-region', 'finds inconsistent spellings')
  check(byId.get('variants-region')?.examples?.some((e) => /"West"/.test(e) && /"west"|"West "/.test(e)), 'and shows them side by side', byId.get('variants-region')?.examples)
  has('sentinel-score--999', 'finds -999 standing in for missing')
  has('dates-ship_date', 'finds a date in the year 2999')
  has('mostly-refunds', 'finds a field that is mostly zero')
  has('outliers-weight', 'finds the extreme weights')
  check((byId.get('outliers-weight')?.examples ?? []).includes('1,000,000'), 'and names the extreme value', byId.get('outliers-weight')?.examples)
  has('corr-units-revenue', 'finds revenue follows units')
  check(!report.insights.some((i) => i.category === 'correlation' && i.columns?.includes('id')), 'never correlates an identifier')
  has('segment-region-revenue', 'finds revenue differs by region')
  check(/South/.test(fact('segment-region-revenue', 'Highest')), 'and that South is highest', fact('segment-region-revenue', 'Highest'))
  has('trend-price', 'finds price rising over time')
  has('gaps-order_date', 'finds the silent months')
  check(fact('gaps-order_date', 'Periods without rows').startsWith('2 of'), 'and counts the two that are empty from end to end', fact('gaps-order_date', 'Periods without rows'))
  check(!byId.has('trend-id') && !byId.has('trend-score'), 'does not invent trends in identifiers or noise')

  // One-click fixes (#65): the four fixable findings carry the step that would resolve them
  const fixes = (id: string) => byId.get(id)?.fixes
  check(JSON.stringify(fixes('dupes')) === JSON.stringify([{ label: 'Remove duplicate rows', step: { kind: 'removeDuplicates' } }]), 'duplicates offer "Remove duplicate rows"', fixes('dupes'))
  check(
    JSON.stringify(fixes('textparse-amount_text')) === JSON.stringify([{ label: 'Convert to numbers', step: { kind: 'convertType', column: 'amount_text', to: 'number' } }]),
    'numbers stored as text offer a conversion to numbers',
    fixes('textparse-amount_text')
  )
  check(
    JSON.stringify(fixes('textparse-mixed_text')) === JSON.stringify([{ label: 'Convert to numbers', step: { kind: 'convertType', column: 'mixed_text', to: 'number' } }]),
    'a number field spoiled by N/A offers the same conversion',
    fixes('textparse-mixed_text')
  )
  check(JSON.stringify(fixes('variants-region')) === JSON.stringify([{ label: 'Merge spellings', step: { kind: 'mergeVariants', column: 'region' } }]), 'spelling variants offer "Merge spellings"', fixes('variants-region'))
  check(
    JSON.stringify(fixes('missing-notes')) ===
      JSON.stringify([
        { label: 'Fill empty values…', step: { kind: 'fillMissing', column: 'notes', with: 'value', value: 'Unknown' } },
        { label: 'Drop rows without a value', step: { kind: 'dropMissing', column: 'notes' } }
      ]),
    'a partly empty text field offers fill with "Unknown" or drop rows',
    fixes('missing-notes')
  )
  check(!byId.has('textparse-region') && !byId.has('variants-units'), 'no fix is attached to a field the check does not report')
  check(
    report.insights.filter((i) => i.fixes).every((i) => /^(dupes|missing-|textparse-|variants-)/.test(i.id)),
    'only the four fixable kinds of finding carry fixes',
    report.insights.filter((i) => i.fixes).map((i) => i.id)
  )

  check(new Set(report.insights.map((i) => i.id)).size === report.insights.length, 'every finding has its own id')
  check(report.insights.every((i) => i.facts?.length && i.advice && i.detail && i.title), 'every finding carries facts, detail and advice')
  check(!/NaN|undefined|Infinity|\[object/.test(JSON.stringify(report.insights)), 'no finding prints NaN, undefined or Infinity')
  const rank = { warning: 0, notable: 1, info: 2 }
  check(report.insights.every((i, k) => k === 0 || rank[report.insights[k - 1].severity] <= rank[i.severity]), 'findings are ordered by severity')
  check((await insights(ds.id)) === report, 'a second request reuses the result')
  check(report.ms < 15000, 'finishes quickly', `${report.ms} ms`)

  // Calculated fields rebuild the profile, and their link to their inputs is not reported as a finding
  const res = await calc.setCalculatedFields(ds.id, [{ name: 'revenue x2', expression: '[revenue] * 2' }])
  check(res.ok, 'adds a calculated field', res.ok ? undefined : res)
  const again = await insights(ds.id)
  check(again !== report, 'a calculated field refreshes the findings')
  check(!again.insights.some((i) => i.category === 'correlation' && i.columns?.includes('revenue x2') && i.columns?.includes('revenue')), 'a field and its own copy are not reported as related')
  check(again.notes.some((x) => /calculated field/.test(x)), 'and says it left that out', again.notes)
  await calc.setCalculatedFields(ds.id, [])

  // A calculated field is not part of the imported data, so findings about it offer no fix
  const mirror = await calc.setCalculatedFields(ds.id, [
    { name: 'notes copy', expression: '[notes]' },
    { name: 'region copy', expression: '[region]' }
  ])
  check(mirror.ok, 'adds calculated copies of a gappy and a misspelled field', mirror.ok ? undefined : mirror)
  const mirrored = await insights(ds.id)
  const copyIds = ['missing-notes copy', 'variants-region copy']
  check(copyIds.every((id) => mirrored.insights.some((i) => i.id === id)), 'findings about the copies are still reported', mirrored.insights.map((i) => i.id).filter((id) => /copy/.test(id)))
  check(copyIds.every((id) => !mirrored.insights.find((i) => i.id === id)?.fixes), 'but they carry no fixes')
  check(!!mirrored.insights.find((i) => i.id === 'missing-notes')?.fixes && !!mirrored.insights.find((i) => i.id === 'variants-region')?.fixes, 'while the source fields keep theirs')
  check(mirrored.insights.filter((i) => i.columns?.some((name) => / #$/.test(name))).every((i) => !i.fixes), 'and no finding about a coded column carries fixes')
  await calc.setCalculatedFields(ds.id, [])

  // One broken check must not take the others down
  const broken = await db.importFile(csv)
  await db.profile(broken.id)
  const gone = db.get(broken.id)
  await db.run(gone.base ? `DROP VIEW ${gone.table}` : `DROP TABLE ${gone.table}`)
  let threw = false
  let after
  try {
    after = await insights(broken.id)
  } catch {
    threw = true
  }
  check(!threw && after && after.notes.length > 3, 'when queries fail the report still arrives, with a note per failed check', after?.notes.slice(0, 2))
  check(after?.insights.some((i) => i.id === 'constant-country'), 'checks that only need the profile still deliver')

  // -------------------------------------------------------------------------
  // Hostile inputs
  // -------------------------------------------------------------------------
  const tryCsv = async (name: string, text: string): Promise<Awaited<ReturnType<typeof insights>> | null> => {
    const path = join(dir, name)
    writeFileSync(path, text)
    try {
      const d = await db.importFile(path)
      return await insights(d.id)
    } catch (e) {
      check(false, `${name}: analysis threw`, (e as Error).message.split('\n')[0])
      return null
    }
  }
  const lots = (f: (i: number) => string, rows = 60): string => Array.from({ length: rows }, (_, i) => f(i)).join('\n')

  let r = await tryCsv('one-row.csv', 'a,b,c\n1,x,2024-01-01\n')
  check(r !== null && r.insights.length >= 0, 'a single row is handled')
  r = await tryCsv('empty.csv', 'a,b\n')
  check(r === null || (r.insights.length === 0 && r.notes.some((x) => /no rows/.test(x))), 'a file with only a header is handled')
  r = await tryCsv('all-null.csv', `a,b\n${lots((i) => `${i},`)}\n`)
  check(r?.insights.some((i) => i.id === 'missing-b' && /completely empty/.test(i.title)), 'a column with no values is called empty, not 100% empty')
  check(r?.insights.find((i) => i.id === 'missing-b')?.fixes === undefined, 'and offers no fix, since dropping rows without a value would remove every row')
  r = await tryCsv('gappy-num.csv', `a,b\n${lots((i) => `${i},${i % 4 === 0 ? '' : i * 3}`)}\n`)
  check(
    JSON.stringify(r?.insights.find((i) => i.id === 'missing-b')?.fixes) ===
      JSON.stringify([
        { label: 'Fill empty values…', step: { kind: 'fillMissing', column: 'b', with: 'median' } },
        { label: 'Drop rows without a value', step: { kind: 'dropMissing', column: 'b' } }
      ]),
    'a partly empty numeric column offers fill with the median',
    r?.insights.find((i) => i.id === 'missing-b')?.fixes
  )
  r = await tryCsv('gappy-types.csv', `a,when,flag,note\n${lots((i) => `${i},${i % 4 === 0 ? '' : `2024-01-${String(1 + (i % 28)).padStart(2, '0')}`},${i % 4 === 1 ? '' : i % 3 === 0 ? 'true' : 'false'},${i % 4 === 2 ? '' : `n${i % 5}`}`)}\n`)
  const fillOf = (id: string): unknown => r?.insights.find((i) => i.id === id)?.fixes?.[0]?.step
  check(JSON.stringify(fillOf('missing-flag')) === JSON.stringify({ kind: 'fillMissing', column: 'flag', with: 'mostCommon' }), 'a partly empty boolean column offers fill with the most common value', fillOf('missing-flag'))
  check(JSON.stringify(fillOf('missing-when')) === JSON.stringify({ kind: 'fillMissing', column: 'when', with: 'value' }), 'a partly empty date column offers a fill that still needs a value', fillOf('missing-when'))
  check(JSON.stringify(fillOf('missing-note')) === JSON.stringify({ kind: 'fillMissing', column: 'note', with: 'value', value: 'Unknown' }), 'a partly empty text column offers "Unknown"', fillOf('missing-note'))
  r = await tryCsv('text-dates.csv', `d,n\n${lots((i) => `${i % 20 === 19 ? 'unknown' : `2024-01-${String(1 + (i % 28)).padStart(2, '0')}`},${i}`)}\n`)
  const dateFix = r?.insights.find((i) => i.id === 'textparse-d')?.fixes
  check(
    JSON.stringify(dateFix) === JSON.stringify([{ label: 'Convert to dates', step: { kind: 'convertType', column: 'd', to: 'date' } }]),
    'dates stored as text (one entry spoils the import) offer a conversion to dates',
    dateFix ?? r?.insights.map((i) => i.id)
  )
  r = await tryCsv('constant-num.csv', `a,b\n${lots((i) => `${i},5`)}\n`)
  check(r !== null && !r.insights.some((i) => i.category === 'correlation'), 'a numeric column that never changes is not correlated')
  r = await tryCsv('odd-names.csv', `"we""ird","[brackets]","semi;colon",'quote\n${lots((i) => `${(i * 7) % 59},${((i * 7) % 59) * 2 + (i % 3)},${i % 4},x${i % 3}`)}\n`)
  check(r?.insights.some((i) => i.category === 'correlation') ?? false, 'column names with quotes and brackets are escaped properly', r?.notes)
  r = await tryCsv('huge.csv', `a,b\n${lots((i) => `${i * 1e15},${i}`)}\n`)
  check(r !== null, 'very large numbers do not break formatting')
  r = await tryCsv('one-time.csv', `d,v\n${lots((i) => `2024-01-0${1 + (i % 3)},${i}`)}\n`)
  check(r !== null && !r.insights.some((i) => i.category === 'trend'), 'three days of data produce no trend', r?.notes)
  r = await tryCsv('text-only.csv', `a,b\n${lots((i) => `${'xyz'[i % 3]},${'pq'[i % 2]}`)}\n`)
  check(r !== null, 'a dataset with no numbers is handled')
  r = await tryCsv('zero-iqr.csv', `v\n${lots((i) => (i % 15 === 0 ? String(i + 7) : '0'), 90)}\n`)
  check(r?.insights.some((i) => i.id === 'mostly-v') && !r.insights.some((i) => i.id === 'outliers-v'), 'a column that is mostly zero is not drowned in "outliers"')
  r = await tryCsv('zips.csv', `zip,n\n${lots((i) => `0${1000 + (i % 20)},${i}`)}\n`)
  check(r !== null && !r.insights.some((i) => i.id === 'textparse-zip'), 'zip codes with leading zeros are not "numbers stored as text"')
  const wide = `${Array.from({ length: 60 }, (_, i) => `c${i}`).join(',')}\n${lots((r0) => Array.from({ length: 60 }, (_, c) => (r0 * (c + 1)) % 97).join(','), 80)}\n`
  r = await tryCsv('wide.csv', wide)
  check(r !== null && r.notes.some((x) => /first 40 of \d+ numeric/.test(x)), 'a very wide table is capped and says so', r?.notes)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
