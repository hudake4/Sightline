// @vitest-environment happy-dom
// Renderer helpers that read or drive the page: keyboard focus (a11y.ts), jumps in Explore (jump.ts), the dashboard snapshot
// for exports (snapshotDom.ts), stored dashboard filters, query channels and the undoable document hook.
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SUPERSEDED_MARKER } from '../../../shared/queryChannel'
import { dataset, spec } from '../testing/fixtures'
import { focusables, rovingKeyDown, useDialog } from './a11y'
import { focusField, focusShelf, requestFieldList, shelfTargets, SHOW_FIELDS_EVENT, takeFieldListRequest, whenReady } from './jump'
import { isSuperseded, useQueryChannel } from './queryChannel'
import { loadSharedFilters, saveSharedFilters } from './sharedFilterStorage'
import { collectSnapshot, settleCharts } from './snapshotDom'
import { defaultSpec, pinMatches, pinSource } from './state'
import { useUndoDoc } from './useUndoDoc'

const html = (markup: string): HTMLElement => {
  const div = document.createElement('div')
  div.innerHTML = markup
  document.body.appendChild(div)
  return div
}

describe('focusables', () => {
  it('lists the controls focus can land on, in document order, skipping disabled, tabindex -1, aria-hidden and hidden inputs', () => {
    const root = html(`
      <a href="#x" id="a">link</a>
      <button id="b">ok</button>
      <button id="c" disabled>no</button>
      <button id="d" tabindex="-1">no</button>
      <button id="e" aria-hidden="true">no</button>
      <input id="f" type="hidden" />
      <input id="g" />
      <div id="h" tabindex="0">div</div>`)
    // happy-dom has no layout; give the elements a size so they count as rendered
    for (const el of root.querySelectorAll('*')) el.getClientRects = () => [{ width: 1, height: 1 }] as unknown as DOMRectList
    expect(focusables(root).map((e) => e.id)).toEqual(['a', 'b', 'g', 'h'])
  })

  it('skips elements that take no room (display: none)', () => {
    const root = html('<button id="gone">x</button>')
    root.querySelector('button')!.getClientRects = () => [] as unknown as DOMRectList
    expect(focusables(root)).toEqual([])
  })
})

describe('rovingKeyDown', () => {
  function Tabs({ activate = false }: { activate?: boolean }): React.JSX.Element {
    return (
      <div role="tablist" onKeyDown={(e) => rovingKeyDown(e, '[role=tab]', activate)}>
        <button role="tab">One</button>
        <button role="tab" disabled>
          Two
        </button>
        <button role="tab">Three</button>
      </div>
    )
  }

  it('moves focus with the arrow keys, wrapping at the ends and skipping disabled items', () => {
    render(<Tabs />)
    const [one, , three] = screen.getAllByRole('tab')
    one.focus()
    fireEvent.keyDown(one, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(three)
    fireEvent.keyDown(three, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(one)
    fireEvent.keyDown(one, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(three)
    fireEvent.keyDown(three, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(one)
    fireEvent.keyDown(one, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(three)
  })

  it('jumps to the first and last item with Home and End', () => {
    render(<Tabs />)
    const [one, , three] = screen.getAllByRole('tab')
    three.focus()
    fireEvent.keyDown(three, { key: 'Home' })
    expect(document.activeElement).toBe(one)
    fireEvent.keyDown(one, { key: 'End' })
    expect(document.activeElement).toBe(three)
  })

  it('also clicks the item it lands on when asked (tabs and radios)', () => {
    const clicked = vi.fn()
    render(
      <div onKeyDown={(e) => rovingKeyDown(e, 'button', true)}>
        <button onClick={() => clicked('a')}>a</button>
        <button onClick={() => clicked('b')}>b</button>
      </div>
    )
    fireEvent.keyDown(screen.getByText('a'), { key: 'ArrowRight' })
    expect(clicked).toHaveBeenCalledWith('b')
  })

  it('ignores other keys and keys from outside the items', () => {
    render(<Tabs />)
    const [one] = screen.getAllByRole('tab')
    one.focus()
    fireEvent.keyDown(one, { key: 'a' })
    expect(document.activeElement).toBe(one)
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(one)
  })
})

describe('useDialog', () => {
  function Dialog({ onClose, name }: { onClose?: () => void; name: string }): React.JSX.Element {
    const ref = useDialog(onClose)
    return (
      <div ref={ref} role="dialog" aria-label={name} tabIndex={-1}>
        <button>first {name}</button>
        <button>last {name}</button>
      </div>
    )
  }

  beforeEach(() => {
    // happy-dom has no layout, so `focusables` would find nothing: pretend every element is rendered
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(() => [{ width: 1, height: 1 }] as unknown as DOMRectList)
  })
  afterEach(() => vi.restoreAllMocks())

  it('moves focus into the dialog when it opens, and back to the opener when it closes', () => {
    render(<button>opener</button>)
    const opener = screen.getByText('opener')
    opener.focus()
    const { unmount } = render(<Dialog name="a" onClose={() => undefined} />)
    expect(document.activeElement).toBe(screen.getByText('first a'))
    unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('closes on Escape, but not when it was given no onClose', () => {
    const onClose = vi.fn()
    const { unmount } = render(<Dialog name="a" onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    unmount()
    render(<Dialog name="b" />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps Tab inside: from the last control to the first, and Shift+Tab from the first to the last', () => {
    render(<Dialog name="a" />)
    const first = screen.getByText('first a')
    const last = screen.getByText('last a')
    last.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('brings focus back in when it has strayed outside', () => {
    render(
      <>
        <button>outside</button>
        <Dialog name="a" />
      </>
    )
    screen.getByText('outside').focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByText('first a'))
    screen.getByText('outside').focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(screen.getByText('last a'))
  })

  it('lets only the newest of two stacked dialogs handle the keys', () => {
    const lower = vi.fn()
    const upper = vi.fn()
    render(
      <>
        <Dialog name="lower" onClose={lower} />
        <Dialog name="upper" onClose={upper} />
      </>
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(upper).toHaveBeenCalledTimes(1)
    expect(lower).not.toHaveBeenCalled()
  })
})

describe('jump helpers', () => {
  const explore = `
    <div class="explore">
      <div class="fields"><span data-field="revenue" tabindex="0">revenue</span><span data-field="region" tabindex="0">region</span></div>
      <div class="shelf"><div class="shelf-label">X · category <span class="well-need">required</span></div><select><option>a</option></select></div>
      <div class="shelf"><div class="shelf-label"></div><button disabled>x</button><button id="chip">chip</button></div>
      <div class="shelf"><div class="shelf-label">Empty</div><button disabled>x</button></div>
    </div>`

  it('lists the shelves of the Explore page with their labels, without the "required" hint', () => {
    html(explore)
    expect(shelfTargets(document)).toEqual([
      { index: 0, label: 'X · category' },
      { index: 1, label: 'Shelf 2' },
      { index: 2, label: 'Empty' }
    ])
  })

  it('lists no shelves when the Explore tab is not showing', () => {
    html('<div class="other"></div>')
    expect(shelfTargets(document)).toEqual([])
  })

  it('focuses a shelf\'s list or first usable button, and says false when there is none', () => {
    html(explore)
    expect(focusShelf(document, 0)).toBe(true)
    expect(document.activeElement?.tagName).toBe('SELECT')
    expect(focusShelf(document, 1)).toBe(true)
    expect(document.activeElement?.id).toBe('chip')
    expect(focusShelf(document, 2)).toBe(false)
    expect(focusShelf(document, 9)).toBe(false)
  })

  it('focuses a field of the field list by name', () => {
    html(explore)
    expect(focusField(document, 'region')).toBe(true)
    expect((document.activeElement as HTMLElement).dataset.field).toBe('region')
    expect(focusField(document, 'missing')).toBe(false)
  })

  it('remembers a request to unfold the field list until the Explore view takes it, once', () => {
    const heard = vi.fn()
    window.addEventListener(SHOW_FIELDS_EVENT, heard)
    expect(takeFieldListRequest()).toBe(false)
    requestFieldList()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(takeFieldListRequest()).toBe(true)
    expect(takeFieldListRequest()).toBe(false)
    window.removeEventListener(SHOW_FIELDS_EVENT, heard)
  })

  describe('whenReady', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => Number(setTimeout(() => cb(0), 16)))
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    it('tries again on each frame until it succeeds', () => {
      const attempt = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(true)
      whenReady(attempt)
      vi.advanceTimersByTime(16 * 10)
      expect(attempt).toHaveBeenCalledTimes(3)
    })

    it('gives up after the allowed number of tries', () => {
      const attempt = vi.fn().mockReturnValue(false)
      whenReady(attempt, 3)
      vi.advanceTimersByTime(16 * 20)
      expect(attempt).toHaveBeenCalledTimes(4)
    })
  })
})

describe('query channels', () => {
  it('gives every component instance its own channel name, kept across re-renders', () => {
    const a = renderHook(() => useQueryChannel('chart'))
    const b = renderHook(() => useQueryChannel('chart'))
    expect(a.result.current).toMatch(/^chart-\d+$/)
    expect(b.result.current).not.toBe(a.result.current)
    const before = a.result.current
    a.rerender()
    expect(a.result.current).toBe(before)
  })

  it('recognises a superseded request by the marker in the message', () => {
    expect(isSuperseded(new Error(`Error invoking remote method 'chart': ${SUPERSEDED_MARKER}`))).toBe(true)
    expect(isSuperseded(SUPERSEDED_MARKER)).toBe(true)
    expect(isSuperseded(new Error('disk full'))).toBe(false)
  })
})

describe('shared filter storage', () => {
  beforeEach(() => localStorage.clear())

  it('starts empty and round-trips what was saved', () => {
    expect(loadSharedFilters()).toEqual({})
    const filters = { 'C:\\data\\sales.csv': [{ field: 'region', op: 'in' as const, values: ['West'] }] }
    saveSharedFilters(filters)
    expect(loadSharedFilters()).toEqual(filters)
  })

  it('drops malformed saved filters instead of failing, and survives broken JSON', () => {
    localStorage.setItem('sightline.sharedFilters', JSON.stringify({ a: [{ field: 'x', op: 'bogus' }, 7], b: 'nope' }))
    const loaded = loadSharedFilters()
    expect(loaded.b ?? []).toEqual([])
    localStorage.setItem('sightline.sharedFilters', '{broken')
    expect(loadSharedFilters()).toEqual({})
  })

  it('does not throw when storage is unavailable', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadSharedFilters()).toEqual({})
    expect(() => saveSharedFilters({})).not.toThrow()
    get.mockRestore()
    set.mockRestore()
  })
})

describe('state helpers', () => {
  it('pinSource names what a pin needs opened', () => {
    expect(pinSource({ path: 'C:\\data\\sales.csv' })).toBe('sales.csv')
    expect(pinSource({ path: 'C:\\data\\book.xlsx', sheet: 'Q1' })).toBe('book.xlsx / Q1')
    expect(pinSource({ path: 'https://example.com/a/data.csv' })).toContain('data.csv')
  })

  it('pinMatches follows the file and sheet; a pin from before sheets existed means the first sheet', () => {
    const ds = { path: 'b.xlsx', sheet: 'Q1', sheetIndex: 0 }
    expect(pinMatches({ path: 'b.xlsx' }, ds)).toBe(true)
    expect(pinMatches({ path: 'b.xlsx' }, { ...ds, sheet: 'Q2', sheetIndex: 1 })).toBe(false)
    expect(pinMatches({ path: 'b.xlsx', sheet: 'Q2' }, ds)).toBe(false)
    expect(pinMatches({ path: 'other.xlsx', sheet: 'Q1' }, ds)).toBe(false)
  })

  // REQ-EXP-005 Default chart
  describe('defaultSpec', () => {
    const col = (name: string, kind: 'text' | 'numeric' | 'temporal' | 'boolean', coded = false) => ({ name, type: '', kind, ...(coded ? { coded: { source: 's', labels: [] } } : {}) })
    const ds = (columns: ReturnType<typeof col>[]) => dataset({ columns })

    it('draws a line over the first date for the preferred measure', () => {
      expect(defaultSpec(ds([col('region', 'text'), col('day', 'temporal'), col('units', 'numeric'), col('revenue', 'numeric')]))).toMatchObject({ chart: 'line', x: 'day', y: 'revenue', agg: 'sum', timeBin: 'month' })
    })

    it('prefers a measure named like sales, revenue, amount, total, price, profit, cost or value, else the first number', () => {
      for (const name of ['sales', 'Revenue', 'amount', 'total', 'price', 'profit', 'cost', 'value']) {
        expect(defaultSpec(ds([col('day', 'temporal'), col('units', 'numeric'), col(name, 'numeric')])).y, name).toBe(name)
      }
      expect(defaultSpec(ds([col('day', 'temporal'), col('units', 'numeric'), col('weight', 'numeric')])).y).toBe('units')
    })

    it('skips identifiers and codes when picking the measure', () => {
      expect(defaultSpec(ds([col('day', 'temporal'), col('id', 'numeric'), col('order_id', 'numeric'), col('Region #', 'numeric', true), col('units', 'numeric')])).y).toBe('units')
    })

    it('without a date, draws a bar chart of the measure by the first text field', () => {
      expect(defaultSpec(ds([col('region', 'text'), col('category', 'text'), col('revenue', 'numeric')]))).toMatchObject({ chart: 'bar', x: 'region', y: 'revenue', agg: 'sum' })
    })

    it('without a text field, draws a histogram of the measure', () => {
      expect(defaultSpec(ds([col('revenue', 'numeric')]))).toMatchObject({ chart: 'histogram', x: 'revenue' })
    })

    it('with no measure at all, counts rows by the first text field', () => {
      expect(defaultSpec(ds([col('region', 'text'), col('flag', 'boolean')]))).toMatchObject({ chart: 'bar', x: 'region', agg: 'count' })
      expect(defaultSpec(ds([col('flag', 'boolean')]))).toMatchObject({ chart: 'bar', x: undefined, agg: 'count' })
    })

    it('uses a date but no usable measure as a count by the first text field', () => {
      expect(defaultSpec(ds([col('day', 'temporal'), col('region', 'text')]))).toMatchObject({ chart: 'bar', x: 'region', agg: 'count' })
    })

    it('belongs to the dataset and starts unfiltered with the standard limit', () => {
      expect(defaultSpec(dataset({ id: 'd9' }))).toMatchObject({ datasetId: 'd9', filters: [], limit: 30 })
    })
  })
})

describe('collectSnapshot', () => {
  const card = (opts: { title?: string; classes?: string; notes?: string; chart?: string; cols?: number } = {}): string => `
    <div class="dash-item dash-card ${opts.classes ?? ''}" ${opts.cols ? `data-cols="${opts.cols}"` : ''}>
      <input class="title-input" value="${opts.title ?? 'Sales by region'}" />
      ${opts.notes ?? ''}
      <div class="chart-wrap">${opts.chart ?? ''}</div>
    </div>`

  it('reads chart cards and text blocks in the order they are shown', () => {
    const root = html(`
      <div class="shared-print">  Filters:   region = West </div>
      <div class="dash-grid">
        <div class="dash-item text-card heading w-full"><input class="text-input" value="Q3 review" /></div>
        ${card({ classes: 'w-full h-tall', cols: 12, chart: '<div class="chart-msg">No rows match <button>Retry</button></div>' })}
        ${card({ title: 'Second', chart: '<div class="chart-canvas" aria-label="Bar chart of revenue"></div>' })}
      </div>`)
    const snap = collectSnapshot(root)
    expect(snap.filters).toBe('Filters: region = West')
    expect(snap.items).toHaveLength(3)
    expect(snap.items[0]).toMatchObject({ kind: 'text', style: 'heading', text: 'Q3 review', width: 'full' })
    expect(snap.items[1]).toMatchObject({ kind: 'chart', title: 'Sales by region', width: 'full', cols: 12, height: 'tall', image: null, message: 'No rows match' })
    // a canvas that never drew says so instead of leaving a hole
    expect(snap.items[2]).toMatchObject({ kind: 'chart', title: 'Second', width: 'half', height: 'normal', message: 'This chart could not be drawn.', alt: 'Bar chart of revenue' })
  })

  it('has no filters line when none are shown, and leaves hidden blocks out', () => {
    const root = html(`
      <div class="dash-grid">
        <div class="dash-item text-card" style="display:none"><textarea class="text-input">hidden</textarea></div>
        <div class="dash-item text-card"><textarea class="text-input">visible</textarea></div>
      </div>`)
    const snap = collectSnapshot(root)
    expect(snap.filters).toBeNull()
    expect(snap.items).toEqual([expect.objectContaining({ kind: 'text', style: 'text', text: 'visible' })])
  })

  it('keeps a card\'s notes with their markers and a dragged height', () => {
    const root = html(`<div class="dash-grid">${card({ notes: '<p><span class="marker">Forecast</span> is an estimate</p><p>   </p>', chart: '' }).replace('class="chart-wrap"', 'class="chart-wrap" style="height: 320px"')}</div>`)
    const item = collectSnapshot(root).items[0]
    expect(item).toMatchObject({ kind: 'chart', px: 320, notes: [{ marker: 'Forecast', text: 'is an estimate' }] })
  })
})

describe('settleCharts', () => {
  afterEach(() => vi.useRealTimers())

  it('returns after one last frame when nothing is loading', async () => {
    vi.useFakeTimers()
    const root = html('<div class="dash-grid"></div>')
    const done = settleCharts(root)
    await vi.advanceTimersByTimeAsync(150)
    await done
  })

  it('waits for a chart that is still loading, up to the timeout', async () => {
    vi.useFakeTimers()
    const root = html('<div class="chart-loading"></div>')
    let finished = false
    const done = settleCharts(root, 1000).then(() => (finished = true))
    await vi.advanceTimersByTimeAsync(900)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(400)
    await done
    expect(finished).toBe(true)
  })

  it('stops waiting as soon as the loading marker goes away', async () => {
    vi.useFakeTimers()
    const root = html('<div class="chart-loading"></div>')
    let finished = false
    const done = settleCharts(root, 60_000).then(() => (finished = true))
    await vi.advanceTimersByTimeAsync(300)
    root.innerHTML = ''
    await vi.advanceTimersByTimeAsync(300)
    await done
    expect(finished).toBe(true)
  })
})

describe('useUndoDoc', () => {
  const spec1 = spec({ datasetId: 'ds1', x: 'region' })
  const spec2 = spec({ datasetId: 'ds1', x: 'category' })

  it('starts empty with nothing to undo', () => {
    const { result } = renderHook(() => useUndoDoc())
    expect(result.current.specs).toEqual({})
    expect(result.current.pins).toEqual([])
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(false)
    expect(result.current.undo()).toBeNull()
    expect(result.current.redo()).toBeNull()
  })

  it('loading data is not undoable, but an edit after it is', () => {
    const { result } = renderHook(() => useUndoDoc())
    act(() => result.current.setSpecsExternal({ ds1: spec1 }))
    expect(result.current.specs.ds1.x).toBe('region')
    expect(result.current.canUndo).toBe(false)
    act(() => result.current.editSpec(spec2))
    expect(result.current.specs.ds1.x).toBe('category')
    expect(result.current.canUndo).toBe(true)
  })

  it('undoes and redoes an edit, reporting where it was made', () => {
    const { result } = renderHook(() => useUndoDoc())
    act(() => result.current.setSpecsExternal({ ds1: spec1 }))
    act(() => result.current.editSpec(spec2))
    let applied: ReturnType<typeof result.current.undo> = null
    act(() => {
      applied = result.current.undo()
    })
    expect(applied).toMatchObject({ where: { datasetId: 'ds1' } })
    expect(result.current.specs.ds1.x).toBe('region')
    expect(result.current.canRedo).toBe(true)
    act(() => void result.current.redo())
    expect(result.current.specs.ds1.x).toBe('category')
  })

  it('starts over with a new document (a workspace was opened): nothing from before can be undone', () => {
    const { result } = renderHook(() => useUndoDoc())
    act(() => result.current.setSpecsExternal({ ds1: spec1 }))
    act(() => result.current.editSpec(spec2))
    act(() => result.current.reset({ specs: { other: spec({ datasetId: 'other' }) }, pins: [] }))
    expect(Object.keys(result.current.specs)).toEqual(['other'])
    expect(result.current.canUndo).toBe(false)
  })

  it('forgets the steps of a dataset that was refreshed or closed', () => {
    const { result } = renderHook(() => useUndoDoc())
    act(() => result.current.setSpecsExternal({ ds1: spec1 }))
    act(() => result.current.editSpec(spec2))
    act(() => result.current.forgetDataset('ds1'))
    expect(result.current.canUndo).toBe(false)
  })

  it('seals a text edit when its field loses focus, so the next change is a step of its own', () => {
    const { result } = renderHook(() => useUndoDoc())
    act(() => result.current.setSpecsExternal({ ds1: spec1 }))
    const input = html('<input />').querySelector('input')!
    act(() => result.current.editSpec({ ...spec1, x: 'a' }))
    act(() => void input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    act(() => result.current.editSpec({ ...spec1, x: 'ab' }))
    act(() => void result.current.undo())
    expect(result.current.specs.ds1.x).toBe('a')
  })

  it('restores the dashboard filters it saved', () => {
    saveSharedFilters({ k: [{ field: 'region', op: 'in', values: ['West'] }] })
    const { result } = renderHook(() => useUndoDoc())
    expect(result.current.sharedFilters).toEqual({ k: [{ field: 'region', op: 'in', values: ['West'] }] })
  })
})
