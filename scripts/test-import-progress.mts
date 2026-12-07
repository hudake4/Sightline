// The renderer's import-progress helper (percent / label / indeterminate), plus the shared cancel error. Pure, no DuckDB.
// node --experimental-strip-types scripts/test-import-progress.mts
import assert from 'node:assert/strict'
import { ImportCanceledError, isImportCanceled, type ImportEvent } from '../src/shared/import.ts'
import { describeImport, foldImportEvent, formatElapsed } from '../src/renderer/src/lib/importProgress.ts'

const test = (name: string, fn: () => void): void => {
  fn()
  console.log('ok', name)
}

const ev = (over: Partial<ImportEvent> = {}): ImportEvent => ({ op: 'op1', file: 'orders.csv', index: 1, count: 1, phase: 'reading', fraction: null, rows: null, elapsedMs: 0, ...over })

test('elapsed time reads naturally', () => {
  assert.equal(formatElapsed(0), '0 s')
  assert.equal(formatElapsed(999), '0 s')
  assert.equal(formatElapsed(8_400), '8 s')
  assert.equal(formatElapsed(65_000), '1 min 5 s')
  assert.equal(formatElapsed(-5), '0 s')
})

test('nothing to show without an event', () => {
  assert.equal(describeImport(null, false), null)
  assert.equal(describeImport(null, true), null)
})

test('no percentage from DuckDB means an indeterminate bar with elapsed time', () => {
  const v = describeImport(ev({ elapsedMs: 12_000 }), false)!
  assert.equal(v.indeterminate, true)
  assert.equal(v.percent, null)
  assert.match(v.detail, /detecting column types/)
  assert.match(v.detail, /12 s/)
  assert.doesNotMatch(v.detail, /%/)
  assert.equal(v.title, 'orders.csv')
})

test('a fraction becomes a whole percent, clamped to 0..100', () => {
  assert.equal(describeImport(ev({ fraction: 0.426 }), false)!.percent, 42)
  assert.equal(describeImport(ev({ fraction: 0 }), false)!.percent, 0)
  assert.equal(describeImport(ev({ fraction: 1 }), false)!.percent, 100)
  assert.equal(describeImport(ev({ fraction: 1.2 }), false)!.percent, 100)
  assert.equal(describeImport(ev({ fraction: -0.5 }), false)!.percent, 0)
  const v = describeImport(ev({ fraction: 0.5, rows: 12_345_678, elapsedMs: 3000 }), false)!
  assert.equal(v.indeterminate, false)
  assert.match(v.detail, /50%/)
  assert.match(v.detail, /12\.3M rows/)
  assert.match(v.detail, /3 s/)
})

test('phases are named', () => {
  assert.match(describeImport(ev({ phase: 'preparing' }), false)!.detail, /workbook/)
  assert.match(describeImport(ev({ phase: 'reading', fraction: 0.1 }), false)!.detail, /Loading/)
  assert.match(describeImport(ev({ phase: 'finishing', fraction: 1 }), false)!.detail, /Finishing/)
})

test('several files: the title says which one', () => {
  assert.equal(describeImport(ev({ index: 2, count: 5 }), false)!.title, 'orders.csv (2 of 5)')
  assert.equal(describeImport(ev({ index: 1, count: 1 }), false)!.title, 'orders.csv')
})

test('canceling is indeterminate whatever was known, and says so', () => {
  const v = describeImport(ev({ fraction: 0.6 }), true)!
  assert.equal(v.indeterminate, true)
  assert.equal(v.percent, null)
  assert.match(v.detail, /Canceling/)
  assert.match(v.spoken, /Canceling/)
})

test('spoken text does not change with the clock or the percentage', () => {
  // It feeds a live region: it must only change when the file or phase does, or screen readers would chatter.
  assert.equal(describeImport(ev({ fraction: 0.1, elapsedMs: 1000 }), false)!.spoken, describeImport(ev({ fraction: 0.9, elapsedMs: 9000 }), false)!.spoken)
  assert.notEqual(describeImport(ev({ phase: 'reading' }), false)!.spoken, describeImport(ev({ phase: 'finishing' }), false)!.spoken)
})

test('folding events: newer replaces, the fraction never moves back within a file, a new file or operation starts over', () => {
  const a = ev({ fraction: 0.5 })
  assert.equal(foldImportEvent(null, a), a)
  const back = foldImportEvent(a, ev({ fraction: 0.2 }))
  assert.equal(back.fraction, 0.5)
  const forward = foldImportEvent(a, ev({ fraction: 0.7 }))
  assert.equal(forward.fraction, 0.7)
  // The next file of the same operation starts again from nothing: that is not "going back".
  const nextFile = foldImportEvent(a, ev({ index: 2, count: 2, fraction: null }))
  assert.equal(nextFile.fraction, null)
  const nextOp = foldImportEvent(a, ev({ op: 'op2', fraction: 0.1 }))
  assert.equal(nextOp.op, 'op2')
  assert.equal(nextOp.fraction, 0.1)
  // The main process never goes from a known fraction back to unknown; the helper simply shows what it is given.
  assert.equal(foldImportEvent(a, ev({ fraction: null })).fraction, null)
})

test('the cancel error is recognisable', () => {
  const e = new ImportCanceledError()
  assert.equal(isImportCanceled(e), true)
  assert.equal(isImportCanceled(new Error('Import canceled')), false)
  assert.equal(isImportCanceled('x'), false)
  assert.equal(e.message, 'Import canceled')
})

console.log('all import progress checks passed')
