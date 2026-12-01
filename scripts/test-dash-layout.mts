// Tests for the pure dashboard layout module: node --experimental-strip-types scripts/test-dash-layout.mts
import assert from 'node:assert/strict'
import * as L from '../src/renderer/src/lib/dashLayout.ts'

const pin = (id: string, layout?: L.CardLayout) => ({ id, title: id, path: 'a.csv', spec: { chart: 'bar', filters: [] }, ...(layout ? { layout } : {}) })
const ids = (items: L.LayoutItem[]) => items.map((i) => i.id).join(',')
let n = 0
const test = (name: string, fn: () => void): void => {
  fn()
  n++
  console.log('ok', name)
}

test('defaults: old pins are half width, normal height; text is full width', () => {
  assert.deepEqual(L.resolveLayout(pin('a')), { w: 'half', h: 'normal' })
  assert.deepEqual(L.resolveLayout(L.newTextBlock('t', 'text')), { w: 'full', h: 'normal' })
  assert.equal(L.layoutClass(pin('a')), 'w-half h-normal')
})

test('resolveLayout ignores invalid stored values and fills missing fields', () => {
  assert.deepEqual(L.resolveLayout({ id: 'a', layout: { w: 'huge' as never, h: 'tall' } }), { w: 'half', h: 'tall' })
  assert.deepEqual(L.resolveLayout({ id: 'a', layout: { w: 'full' } }), { w: 'full', h: 'normal' })
})

test('moveBy moves, clamps at the ends and returns the same array for a no-op', () => {
  const items = [pin('a'), pin('b'), pin('c')]
  assert.equal(ids(L.moveBy(items, 'a', 1)), 'b,a,c')
  assert.equal(ids(L.moveBy(items, 'c', -2)), 'c,a,b')
  assert.equal(ids(L.moveBy(items, 'b', 10)), 'a,c,b')
  assert.equal(L.moveBy(items, 'a', -1), items)
  assert.equal(L.moveBy(items, 'c', 1), items)
  assert.equal(L.moveBy(items, 'zzz', 1), items)
  assert.equal(ids(items), 'a,b,c', 'input is not mutated')
})

test('moveNextTo drops before / after a target', () => {
  const items = [pin('a'), pin('b'), pin('c'), pin('d')]
  assert.equal(ids(L.moveNextTo(items, 'a', 'c', 'before')), 'b,a,c,d')
  assert.equal(ids(L.moveNextTo(items, 'a', 'c', 'after')), 'b,c,a,d')
  assert.equal(ids(L.moveNextTo(items, 'd', 'a', 'before')), 'd,a,b,c')
  assert.equal(ids(L.moveNextTo(items, 'a', 'd', 'after')), 'b,c,d,a')
  assert.equal(L.moveNextTo(items, 'b', 'c', 'before'), items, 'already there')
  assert.equal(L.moveNextTo(items, 'c', 'b', 'after'), items, 'already there')
  assert.equal(L.moveNextTo(items, 'a', 'a', 'after'), items)
  assert.equal(L.moveNextTo(items, 'a', 'nope', 'after'), items)
})

test('setLayout merges one field at a time and leaves other items alone', () => {
  const items = [pin('a'), pin('b', { w: 'full' })]
  const next = L.setLayout(items, 'b', { h: 'tall' })
  assert.deepEqual(next[1].layout, { w: 'full', h: 'tall' })
  assert.equal(next[0], items[0])
  assert.deepEqual(L.setLayout(items, 'a', { w: 'full' })[0].layout, { w: 'full' })
  assert.equal(items[0].layout, undefined, 'input is not mutated')
})

test('text blocks: insert, edit, restyle, remove, in the same list as charts', () => {
  let items: (ReturnType<typeof pin> | L.TextBlock)[] = [pin('a'), pin('b')]
  items = L.insertAfter(items, L.newTextBlock('t1', 'heading'), 'a')
  assert.equal(ids(items), 'a,t1,b')
  items = L.insertAfter(items, L.newTextBlock('t2', 'text'))
  assert.equal(ids(items), 'a,t1,b,t2')
  items = L.insertAfter(items, L.newTextBlock('t3', 'text'), 'missing')
  assert.equal(ids(items), 'a,t1,b,t2,t3', 'unknown anchor appends')
  items = L.updateText(items, 't1', 'Overview')
  items = L.setTextStyle(items, 't2', 'heading')
  assert.equal((items[1] as L.TextBlock).text, 'Overview')
  assert.equal((items[3] as L.TextBlock).style, 'heading')
  assert.equal(L.updateText(items, 'a', 'x')[0], items[0], 'charts are not text-editable')
  assert.equal(ids(L.removeItem(items, 't1')), 'a,b,t2,t3')
  assert.equal(L.isTextBlock(items[1]), true)
  assert.equal(L.isTextBlock(items[0]), false)
  assert.equal(ids(L.moveBy(items, 't1', 2)), 'a,b,t2,t1,t3')
})

test('sanitizeItems keeps old pins byte-for-byte, repairs text blocks and drops junk', () => {
  const old = pin('old')
  const raw = [
    old,
    pin('lay', { w: 'full', h: 'tall' }),
    { ...pin('bad-lay'), layout: { w: 'huge', h: 5 } },
    { id: 't', kind: 'text', style: 'heading', text: 'Hi', layout: { w: 'half' } },
    { id: 't-bad', kind: 'text', style: 'weird', text: 42 },
    { id: 'old' },
    { id: 'no-spec', path: 'a.csv' },
    { title: 'no id', path: 'a.csv', spec: {} },
    null,
    'string',
    42
  ]
  const out = L.sanitizeItems<L.LayoutItem>(raw)
  assert.equal(ids(out), 'old,lay,bad-lay,t,t-bad')
  assert.equal(JSON.stringify(out[0]), JSON.stringify(old))
  assert.deepEqual(out[1].layout, { w: 'full', h: 'tall' })
  assert.equal('layout' in out[2], false)
  assert.deepEqual(out[3], { id: 't', kind: 'text', style: 'heading', text: 'Hi', layout: { w: 'half' } })
  assert.deepEqual(out[4], { id: 't-bad', kind: 'text', style: 'text', text: '' })
  assert.deepEqual(L.sanitizeItems('nope'), [])
  assert.deepEqual(L.sanitizeItems(undefined), [])
})

test('sanitizeItems round-trips through JSON', () => {
  const items = L.setLayout(L.insertAfter([pin('a'), pin('b')], L.updateText([L.newTextBlock('t', 'text')] as never, 't', 'note')[0] as never, 'a'), 'b', { w: 'full', h: 'tall' })
  assert.deepEqual(L.sanitizeItems(JSON.parse(JSON.stringify(items))), items)
})

console.log(`${n} tests passed`)
