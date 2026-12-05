// Tests the calendar heatmap: the pure year/layout helpers and the daily query against DuckDB.
// Usage: node --experimental-strip-types scripts/test-calendar.mts
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CALENDAR_MAX_YEARS, calendarSlots, dayYear, formatDay, latestYears } from '../src/shared/calendar.ts'
import * as db from '../src/main/db.ts'

// helpers
assert.equal(dayYear('2022-03-04'), 2022)
assert.equal(dayYear('2022-03'), null)
assert.equal(dayYear(null), null)
assert.equal(dayYear(20220304), null)
assert.deepEqual(latestYears([2020, 2022, 2021, 2022]), { years: [2020, 2021, 2022], truncated: false })
assert.deepEqual(latestYears([]), { years: [], truncated: false })
const many = Array.from({ length: CALENDAR_MAX_YEARS + 3 }, (_, i) => 2000 + i)
const cut = latestYears(many)
assert.equal(cut.years.length, CALENDAR_MAX_YEARS)
assert.equal(cut.years.at(-1), many.at(-1))
assert.equal(cut.truncated, true)
assert.equal(formatDay('2022-03-04'), 'Fri, Mar 4, 2022')
assert.equal(formatDay('not a day'), 'not a day')
for (const n of [1, 2, CALENDAR_MAX_YEARS]) {
  const slots = calendarSlots(n)
  assert.equal(slots.length, n)
  assert.ok(slots.every((s, i) => s.height > 0 && s.top >= 0 && s.top + s.height <= 100 && (i === 0 || s.top > slots[i - 1].top + slots[i - 1].height)), `slots for ${n} stay inside the chart and do not overlap`)
}
assert.deepEqual(calendarSlots(0), [])
console.log('helpers: ok')

// the sample data: three years of order dates
const sample = await db.importFile(fileURLToPath(new URL('../sample-data/retail-orders.csv', import.meta.url)))
const base = { datasetId: sample.id, chart: 'calendar' as const, x: 'order_date', timeBin: 'year' as const, agg: 'sum' as const, filters: [], limit: 30 }
const all = await db.chart({ ...base, y: 'sales' })
const days = all.rows.map((r) => String(r.x))
assert.ok(days.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)), 'x is always an ISO day, even when the time bin says year')
assert.deepEqual(days, [...days].sort(), 'days come back in order')
assert.equal(new Set(days).size, days.length, 'one row per day')
assert.equal(new Set(days.map((d) => d.slice(0, 4))).size, 3)
assert.equal(all.truncated, false)
const total = (await db.chart({ ...base, chart: 'bar', timeBin: 'year', y: 'sales' })).rows.reduce((s, r) => s + (r.y ?? 0), 0)
assert.ok(Math.abs(all.rows.reduce((s, r) => s + (r.y ?? 0), 0) - total) < 1e-6, 'daily values add up to the yearly totals')
const count = await db.chart({ ...base })
assert.equal(count.rows.reduce((s, r) => s + (r.y ?? 0), 0), sample.rowCount, 'without a measure each day counts its rows')
const week = await db.chart({ ...base, timeBin: 'month', y: 'sales', filters: [{ field: 'order_date', op: 'range', min: '2023-03-01', max: '2023-03-31 23:59:59' }] })
assert.ok(week.rows.length > 0 && week.rows.every((r) => String(r.x).startsWith('2023-03')), 'a range filter narrows the days')
const west = await db.chart({ ...base, y: 'sales', filters: [{ field: 'region', op: 'in', values: ['West'] }] })
assert.ok(west.matched < all.matched && west.rows.length > 0, 'filters on other fields apply')
const none = await db.chart({ ...base, y: 'sales', filters: [{ field: 'region', op: 'in', values: ['Nowhere'] }] })
assert.deepEqual(none.rows, [])
// a drill-down filter on the clicked day finds exactly that day
const [first] = all.rows
const one = await db.chart({ ...base, y: 'sales', filters: [{ field: 'order_date', op: 'in', values: [String(first.x)], bin: 'day' }] })
assert.deepEqual(one.rows, [first])
// a field that is not a date is refused with a message, not a crash
await assert.rejects(db.chart({ ...base, x: 'region', y: 'sales' }), /date X field/)
await assert.rejects(db.chart({ ...base, x: undefined, y: 'sales' }), /date X field/)
await assert.rejects(db.chart({ ...base, x: 'sales', y: 'profit' }), /date X field/)
console.log('sample data: ok')

// dates and datetimes, nulls, and more years than fit
const dir = mkdtempSync(join(tmpdir(), 'sightline-calendar-'))
try {
  const lines = ['d,ts,v']
  for (let y = 2015; y <= 2021; y++) lines.push(`${y}-06-15,${y}-06-15 23:30:00,${y - 2014}`)
  lines.push('2021-06-15,2021-06-15 01:00:00,100') // same day as another row: summed
  lines.push(',,5') // undated row
  lines.push('2020-02-29,2020-02-29 12:00:00,') // leap day, no measure
  const file = join(dir, 'years.csv')
  writeFileSync(file, lines.join('\n') + '\n')
  const ds = await db.importFile(file)
  const kinds = Object.fromEntries(ds.columns.map((c) => [c.name, c.type + '/' + c.kind]))
  assert.match(kinds.d, /DATE\/temporal/)
  assert.match(kinds.ts, /TIMESTAMP\/temporal/)
  for (const x of ['d', 'ts']) {
    const spec = { datasetId: ds.id, chart: 'calendar' as const, x, timeBin: 'month' as const, y: 'v', agg: 'sum' as const, filters: [], limit: 30 }
    const r = await db.chart(spec)
    assert.equal(r.truncated, true, `${x}: seven years exceed the cap`)
    assert.equal(r.matched, 10, `${x}: matched counts every row, dated or not`)
    assert.deepEqual(
      [...new Set(r.rows.map((row) => String(row.x).slice(0, 4)))],
      ['2017', '2018', '2019', '2020', '2021'],
      `${x}: the latest ${CALENDAR_MAX_YEARS} years are kept`
    )
    assert.equal(r.rows.find((row) => row.x === '2021-06-15')?.y, 107, `${x}: rows of one day add up, whatever the time of day`)
    assert.equal(r.rows.find((row) => row.x === '2020-02-29')?.y, null, `${x}: a day with no measure value has a null y`)
    assert.ok(r.rows.every((row) => row.x !== null), `${x}: undated rows are skipped`)
    const few = await db.chart({ ...spec, filters: [{ field: 'd', op: 'range', min: '2019-01-01', max: '2021-12-31' }] })
    assert.equal(few.truncated, false, `${x}: a filter that leaves three years shows no truncation`)
    assert.equal(new Set(few.rows.map((row) => String(row.x).slice(0, 4))).size, 3)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
console.log('years, nulls, datetimes: ok')
process.exit(0)
