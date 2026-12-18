// @vitest-environment happy-dom
// The Explore tab: the field list, the chart-type picker, the shelves, the options, drill-down, exports and the calculated field dialog.
// The chart itself and the Drivers panel are stand-ins (they have their own tests); what is checked here is what Explore asks of them.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHART_DEFS } from '../../../shared/charts/index'
import type { CalcField, ChartResult, ChartSpec, DatasetInfo } from '../../../shared/types'
import { column, dataset, spec as makeSpec } from '../testing/fixtures'
import { installSightline, type MockSightline } from '../testing/sightline'
import { ExploreView } from './ExploreView'

type Props = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const seen = vi.hoisted(() => ({ chart: null as null | Record<string, any>, drivers: null as null | Record<string, any> })) // eslint-disable-line @typescript-eslint/no-explicit-any

vi.mock('./ChartView', () => ({
  ChartView: (p: Props) => {
    seen.chart = p
    return (
      <div data-testid="chart" data-view={p.view} data-height={String(p.height)}>
        {JSON.stringify({ chart: p.spec.chart, x: p.spec.x, y: p.spec.y, color: p.spec.color, filters: p.spec.filters.length })}
      </div>
    )
  }
}))
vi.mock('./DriversPanel', () => ({
  DriversPanel: (p: Props) => {
    seen.drivers = p
    return <div data-testid="drivers">drivers</div>
  }
}))

const calendarDs = dataset({
  columns: [
    column('order_date', 'temporal'),
    column('ship_date', 'temporal'),
    column('region'),
    column('category'),
    column('revenue', 'numeric'),
    column('quantity', 'numeric'),
    column('region #', 'numeric', { coded: { labels: ['East', 'West'] } as never })
  ]
})

let api: MockSightline
function setup(extra: { spec?: Partial<ChartSpec>; dataset?: DatasetInfo; removed?: string[]; calcs?: CalcField[]; onCalcs?: (f: CalcField[], r?: [string, string]) => Promise<never | null> } = {}) {
  const ds = extra.dataset ?? calendarDs
  const props = {
    dataset: ds,
    spec: makeSpec({ chart: 'bar', x: 'region', y: 'revenue', ...extra.spec }),
    removed: extra.removed,
    setSpec: vi.fn(),
    onPin: vi.fn(),
    calcs: extra.calcs ?? [],
    onCalcs: vi.fn().mockResolvedValue(null)
  }
  if (extra.onCalcs) props.onCalcs = extra.onCalcs as never
  const view = render(<ExploreView {...props} />)
  return { props, ...view }
}
const lastSpec = (props: { setSpec: ReturnType<typeof vi.fn> }): ChartSpec => props.setSpec.mock.lastCall![0]
const shelf = (label: string | RegExp): HTMLSelectElement => screen.getByRole('combobox', { name: label }) as HTMLSelectElement
const result = (extra: Partial<ChartResult> = {}): ChartResult => ({ rows: [{ x: 'East', y: 5 }] as never, truncated: false, matched: 1200, ...extra })
const feed = (r: ChartResult | null): void => void act(() => seen.chart!.onResult(r))

beforeEach(() => {
  localStorage.clear()
  api = installSightline({ distinctValues: vi.fn().mockResolvedValue(['East', 'West']) })
  seen.chart = null
  seen.drivers = null
  Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true })
  window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never
})
afterEach(() => vi.restoreAllMocks())

describe('the field list', () => {
  it('groups the fields: dimensions (text and dates), measures, and text as numbers', () => {
    setup()
    const list = (title: string): string[] => [...within(screen.getByRole('heading', { name: title }).parentElement!).getAllByRole('listitem')].map((i) => i.dataset.field!)
    expect(list('Dimensions')).toEqual(['order_date', 'ship_date', 'region', 'category'])
    expect(list('Measures')).toEqual(['revenue', 'quantity'])
    expect(list('Text as numbers')).toEqual(['region #'])
  })

  it('says None for an empty group and leaves out the "Text as numbers" group when there are no codes', () => {
    setup({ dataset: dataset({ columns: [column('region')] }) })
    expect(within(screen.getByRole('heading', { name: 'Measures' }).parentElement!).getByText('None')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Text as numbers' })).toBeNull()
  })

  it('describes a field in its tooltip: type, whether it is calculated, and the labels of a code', () => {
    setup({ dataset: dataset({ columns: [column('margin', 'numeric', { calculated: true }), column('region #', 'numeric', { coded: { labels: ['East', 'West'] } as never })] }) })
    expect(document.querySelector<HTMLElement>('[data-field="margin"]')!.title).toBe('margin · DOUBLE · calculated')
    expect(document.querySelector<HTMLElement>('[data-field="region #"]')!.title).toBe('region # · 1 = East, 2 = West')
  })

  it('is one Tab stop per group, with arrow keys between its fields', () => {
    setup()
    const stops = [...document.querySelectorAll<HTMLElement>('[data-field]')].filter((f) => f.tabIndex === 0).map((f) => f.dataset.field)
    expect(stops).toEqual(['order_date', 'revenue', 'region #'])
    const first = document.querySelector<HTMLElement>('[data-field="order_date"]')!
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(document.querySelector('[data-field="ship_date"]'))
  })

  it('Enter on a field puts it on the first free shelf that takes it, and says where', () => {
    const { props } = setup({ spec: { x: undefined, y: undefined } })
    fireEvent.keyDown(document.querySelector('[data-field="region"]')!, { key: 'Enter' })
    expect(lastSpec(props)).toMatchObject({ x: 'region' })
    expect(screen.getByText(/^region added to /)).toBeTruthy()
  })

  it('a measure goes to Y, and a second dimension to Split by', () => {
    const { props } = setup({ spec: { x: 'region', y: undefined } })
    fireEvent.keyDown(document.querySelector('[data-field="revenue"]')!, { key: ' ' })
    expect(lastSpec(props)).toMatchObject({ y: 'revenue', agg: 'sum' })
    fireEvent.keyDown(document.querySelector('[data-field="category"]')!, { key: 'Enter' })
    expect(lastSpec(props)).toMatchObject({ color: 'category' })
  })

  it('says so when no free shelf takes the field, and changes nothing', () => {
    const { props } = setup({ spec: { chart: 'pie', x: 'region', y: 'revenue' } })
    fireEvent.keyDown(document.querySelector('[data-field="category"]')!, { key: 'Enter' })
    expect(props.setSpec).not.toHaveBeenCalled()
    expect(screen.getByText(/No free shelf takes category/)).toBeTruthy()
  })

  it('Enter inside a field\'s own button does not add it', () => {
    setup({ dataset: dataset({ columns: [column('region'), column('margin', 'numeric', { calculated: true })] }) })
    const props = { stop: false }
    fireEvent.keyDown(screen.getByRole('button', { name: 'Edit calculated field margin' }), { key: 'Enter' })
    expect(props.stop).toBe(false)
    expect(screen.queryByText(/added to/)).toBeNull()
  })

  it('folds away, and the choice is remembered', () => {
    const first = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Hide the field list' }))
    expect(screen.queryByRole('heading', { name: 'Dimensions' })).toBeNull()
    expect(localStorage.getItem('sightline.exploreFieldsHidden')).toBe('1')
    expect(document.querySelector('.explore')!.className).toContain('fields-hidden')
    first.unmount()
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Show the field list' }))
    expect(screen.getByRole('heading', { name: 'Dimensions' })).toBeTruthy()
    expect(localStorage.getItem('sightline.exploreFieldsHidden')).toBe('0')
  })

  it('starts folded on a narrow window unless the person chose otherwise', () => {
    Object.defineProperty(window, 'innerWidth', { value: 700, configurable: true })
    try {
      setup()
      expect(screen.getByRole('button', { name: 'Show the field list' })).toBeTruthy()
      cleanup()
      localStorage.setItem('sightline.exploreFieldsHidden', '0')
      setup()
      expect(screen.getByRole('button', { name: 'Hide the field list' })).toBeTruthy()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true })
    }
  })
})

describe('the chart type', () => {
  it('lists the types in groups, with the current one pressed and the only Tab stop', () => {
    setup()
    const toolbar = screen.getByRole('toolbar', { name: 'Chart type' })
    const pressed = within(toolbar).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')
    expect(pressed.map((b) => b.textContent)).toEqual(['Bar'])
    expect(within(toolbar).getAllByRole('button').filter((b) => b.tabIndex === 0).map((b) => b.textContent)).toEqual(['Bar'])
    expect(within(toolbar).getAllByRole('group').length).toBeGreaterThan(1)
    for (const label of ['Line', 'Scatter', 'Pie', 'Heatmap', 'Calendar']) expect(within(toolbar).getByRole('button', { name: label })).toBeTruthy()
  })

  it('choosing a type changes only the chart in the spec', () => {
    const { props } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Line' }))
    expect(lastSpec(props)).toMatchObject({ chart: 'line', x: 'region', y: 'revenue' })
  })

  it('choosing the calendar picks the first date field when X is not a date', () => {
    const { props } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
    expect(lastSpec(props)).toMatchObject({ chart: 'calendar', x: 'order_date' })
  })

  it('choosing the calendar keeps a date X as it is', () => {
    const { props } = setup({ spec: { x: 'ship_date' } })
    fireEvent.click(screen.getByRole('button', { name: 'Calendar' }))
    expect(lastSpec(props).x).toBe('ship_date')
  })

  it('moves along the picker with the arrow keys', () => {
    setup()
    const bar = screen.getByRole('button', { name: 'Bar' })
    bar.focus()
    fireEvent.keyDown(bar, { key: 'ArrowRight' })
    expect(document.activeElement).not.toBe(bar)
  })

  it('lists the extended chart types that are ready', () => {
    setup()
    const ready = Object.values(CHART_DEFS).filter((d) => d.status === 'ready')
    expect(ready.length).toBeGreaterThan(0)
    for (const d of ready) expect(screen.getByRole('button', { name: d.label })).toBeTruthy()
  })
})

describe('the shelves of a classic chart', () => {
  it('shows X, Y and Split by for a bar chart, with the right fields in each', () => {
    setup()
    expect(shelf('X · category').value).toBe('region')
    expect(shelf('Y · measure').value).toBe('revenue')
    const options = (s: HTMLSelectElement): string[] => [...s.options].map((o) => o.value)
    expect(options(shelf('Y · measure'))).toEqual(['', 'revenue', 'quantity', 'region #'])
    expect(options(shelf('Split by'))).toEqual(['', 'order_date', 'ship_date', 'region', 'category', 'region #'])
    expect(shelf('Y · measure').options[0].textContent).toBe('Count of records')
  })

  it('choosing a measure on Y switches Count to Sum; clearing it goes back to Count', () => {
    const { props } = setup({ spec: { y: undefined, agg: 'count' } })
    fireEvent.change(shelf('Y · measure'), { target: { value: 'quantity' } })
    expect(lastSpec(props)).toMatchObject({ y: 'quantity', agg: 'sum' })
    cleanup()
    const second = setup({ spec: { y: 'revenue', agg: 'avg' } })
    fireEvent.change(shelf('Y · measure'), { target: { value: 'quantity' } })
    expect(lastSpec(second.props)).toMatchObject({ y: 'quantity', agg: 'avg' })
    fireEvent.change(shelf('Y · measure'), { target: { value: '' } })
    expect(lastSpec(second.props)).toMatchObject({ y: undefined, agg: 'count' })
  })

  it('sets X and the split field', () => {
    const { props } = setup()
    fireEvent.change(shelf('X · category'), { target: { value: 'category' } })
    expect(lastSpec(props).x).toBe('category')
    fireEvent.change(shelf('Split by'), { target: { value: 'category' } })
    expect(lastSpec(props).color).toBe('category')
    fireEvent.change(shelf('Split by'), { target: { value: '' } })
    expect(lastSpec(props).color).toBeUndefined()
  })

  it('a field dragged from the list onto a shelf that takes it fills the shelf; one it does not take is ignored', () => {
    const { props } = setup()
    const yShelf = shelf('Y · measure').closest('label')!
    fireEvent.drop(yShelf, { dataTransfer: { getData: () => 'quantity' } })
    expect(lastSpec(props)).toMatchObject({ y: 'quantity' })
    props.setSpec.mockClear()
    fireEvent.drop(yShelf, { dataTransfer: { getData: () => 'region' } }) // a dimension cannot be a measure
    expect(props.setSpec).not.toHaveBeenCalled()
  })

  it('lights up the shelves that can take the field being dragged, and the ones that cannot', () => {
    setup()
    const field = document.querySelector<HTMLElement>('[data-field="revenue"]')!
    fireEvent.dragStart(field, { dataTransfer: { setData: vi.fn(), effectAllowed: '' } })
    expect(shelf('Y · measure').closest('label')!.className).toContain('can-drop')
    expect(shelf('X · category').closest('label')!.className).toContain('can-drop')
    expect(shelf('Split by').closest('label')!.className).toContain('no-drop')
    fireEvent.dragOver(shelf('Y · measure').closest('label')!)
    expect(shelf('Y · measure').closest('label')!.className).toContain('over')
    fireEvent.dragLeave(shelf('Y · measure').closest('label')!)
    expect(shelf('Y · measure').closest('label')!.className).not.toContain('over')
    fireEvent.dragEnd(field)
    expect(shelf('Y · measure').closest('label')!.className).not.toMatch(/can-drop|no-drop/)
  })

  it('a scatter chart takes numbers on X and Y only, and shows Size for a bubble chart with an opacity slider', () => {
    const { props } = setup({ spec: { chart: 'bubble', x: 'revenue', y: 'quantity', size: 'revenue' } })
    expect([...shelf('X · numeric').options].map((o) => o.value)).toEqual(['', 'revenue', 'quantity', 'region #'])
    expect(shelf('Size · numeric')).toBeTruthy()
    const slider = screen.getByRole('slider') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '0.8' } })
    expect(lastSpec(props).opacity).toBe(0.8)
    expect(screen.getByText(/Bubble area grows with revenue/)).toBeTruthy()
    fireEvent.change(shelf('Size · numeric'), { target: { value: 'quantity' } })
    expect(lastSpec(props).size).toBe('quantity')
  })

  it('offers no Aggregate for scatter, bubble, histogram or density, and the hint of density', () => {
    setup({ spec: { chart: 'density', x: 'revenue', y: undefined } })
    expect(screen.queryByLabelText('Aggregate')).toBeNull()
    expect(screen.getByText(/Smoothed with a Gaussian kernel/)).toBeTruthy()
  })
})

describe('the options', () => {
  it('Aggregate lists every function with a measure, and only Count (disabled) without one', () => {
    const { props } = setup()
    const agg = screen.getByLabelText('Aggregate') as HTMLSelectElement
    expect([...agg.options].map((o) => o.value)).toEqual(['sum', 'avg', 'median', 'min', 'max', 'count', 'countd'])
    fireEvent.change(agg, { target: { value: 'median' } })
    expect(lastSpec(props).agg).toBe('median')
    cleanup()
    setup({ spec: { y: undefined, agg: 'sum' } })
    const none = screen.getByLabelText('Aggregate') as HTMLSelectElement
    expect([...none.options].map((o) => o.value)).toEqual(['count'])
    expect(none.disabled).toBe(true)
  })

  it('Group dates by appears for a date on X, but not for the calendar (always daily)', () => {
    const { props } = setup({ spec: { chart: 'line', x: 'order_date', timeBin: 'month' } })
    const bin = screen.getByLabelText('Group dates by') as HTMLSelectElement
    expect(bin.value).toBe('month')
    fireEvent.change(bin, { target: { value: 'quarter' } })
    expect(lastSpec(props).timeBin).toBe('quarter')
    cleanup()
    setup({ spec: { chart: 'calendar', x: 'order_date' } })
    expect(screen.queryByLabelText('Group dates by')).toBeNull()
  })

  it('shows "month" when the time bin is none', () => {
    setup({ spec: { chart: 'line', x: 'order_date', timeBin: 'none' } })
    expect((screen.getByLabelText('Group dates by') as HTMLSelectElement).value).toBe('month')
  })

  it('Sort categories appears for a bar chart of categories; the default (top values) clears the choice', () => {
    const { props } = setup()
    const sort = screen.getByLabelText('Sort categories') as HTMLSelectElement
    expect(sort.value).toBe('value-desc')
    fireEvent.change(sort, { target: { value: 'alpha' } })
    expect(lastSpec(props).sort).toBe('alpha')
    fireEvent.change(sort, { target: { value: 'value-desc' } })
    expect(lastSpec(props).sort).toBeUndefined()
    cleanup()
    setup({ spec: { chart: 'line', x: 'order_date' } })
    expect(screen.queryByLabelText('Sort categories')).toBeNull()
  })

  it('hides what the chart type cannot use, so switching types never shows an error (the stored choice is kept)', () => {
    const { props } = setup({ spec: { chart: 'scatter', x: 'region', y: 'revenue' } })
    // region is text: the scatter shelf shows nothing for X, but the stored spec still has it
    expect(shelf('X · numeric').value).toBe('')
    expect(JSON.parse(screen.getByTestId('chart').textContent!)).toMatchObject({ chart: 'scatter', y: 'revenue' })
    expect(JSON.parse(screen.getByTestId('chart').textContent!).x).toBeUndefined()
    fireEvent.change(shelf('Y · numeric'), { target: { value: 'quantity' } })
    expect(lastSpec(props).x).toBe('region')
  })

  it('a pie has no split field, and the histogram takes numbers only', () => {
    setup({ spec: { chart: 'pie', x: 'region', y: 'revenue', color: 'category' } })
    expect(JSON.parse(screen.getByTestId('chart').textContent!).color).toBeUndefined()
    cleanup()
    setup({ spec: { chart: 'histogram', x: 'region', y: 'revenue' } })
    const shown = JSON.parse(screen.getByTestId('chart').textContent!)
    expect(shown.x).toBeUndefined()
    expect(shown.y).toBeUndefined()
  })

  it('shows what a refresh removed from the chart', () => {
    setup({ removed: ['discount'] })
    expect(screen.getByText(/discount/)).toBeTruthy()
  })
})

describe('the chart card', () => {
  it('titles the chart, counts the rows once the chart reports, and notes what was cut', () => {
    setup()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBeTruthy()
    feed(result())
    expect(screen.getByText(/1,200 of 1,200 rows/)).toBeTruthy()
    feed(result({ truncated: true }))
    expect(screen.getByText(/top 30 shown/)).toBeTruthy()
    cleanup()
    setup({ spec: { sort: 'value-asc' } })
    feed(result({ truncated: true }))
    expect(screen.getByText(/lowest 30 shown/)).toBeTruthy()
  })

  it('says how a sampled or cut chart was cut, by chart type', () => {
    setup({ spec: { chart: 'scatter', x: 'revenue', y: 'quantity' } })
    feed(result({ truncated: true }))
    expect(screen.getByText(/sampled 5,000 points/)).toBeTruthy()
    cleanup()
    setup({ spec: { chart: 'calendar', x: 'order_date', y: 'revenue' } })
    feed(result({ truncated: true }))
    expect(screen.getByText(/latest \d+ years shown/)).toBeTruthy()
    cleanup()
    setup({ spec: { chart: 'waterfall', x: 'region', y: 'revenue', limit: 10 } })
    feed(result({ truncated: true }))
    expect(screen.getByText(/top 10 shown, the rest grouped as Other/)).toBeTruthy()
    cleanup()
    setup({ spec: { chart: 'funnel', x: 'order_date', y: 'revenue' } })
    feed(result({ truncated: true }))
    expect(screen.getByText(/first 500 shown/)).toBeTruthy()
  })

  it('switches between the chart and its table, and Save PNG needs the chart', () => {
    setup()
    expect(screen.getByTestId('chart').dataset.view).toBe('chart')
    expect(screen.getByRole('button', { name: 'Chart' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Table' }))
    expect(screen.getByTestId('chart').dataset.view).toBe('table')
    expect(screen.getByRole('button', { name: 'Save PNG' })).toHaveProperty('disabled', true)
  })

  it('Save PNG downloads the picture the chart gives, named after the chart', () => {
    setup()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const anchors: HTMLAnchorElement[] = []
    const create = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = create(tag)
      if (tag === 'a') anchors.push(el as HTMLAnchorElement)
      return el
    }) as never)
    seen.chart!.handle.current = { png: () => 'data:image/png;base64,AAAA' }
    fireEvent.click(screen.getByRole('button', { name: 'Save PNG' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(anchors[0].href).toBe('data:image/png;base64,AAAA')
    expect(anchors[0].download).toMatch(/\.png$/)
    expect(anchors[0].download).not.toMatch(/[^\w\- .]/)
  })

  it('Save PNG does nothing when the chart cannot give a picture', () => {
    setup()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    seen.chart!.handle.current = { png: () => null }
    fireEvent.click(screen.getByRole('button', { name: 'Save PNG' }))
    expect(click).not.toHaveBeenCalled()
  })

  it('pins the chart with its title and spec', () => {
    const { props } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Pin to dashboard' }))
    expect(props.onPin).toHaveBeenCalledWith(screen.getByRole('heading', { level: 2 }).textContent, expect.objectContaining({ chart: 'bar', x: 'region' }))
  })

  it('shows how to drill in, except where a click does not drill', () => {
    setup()
    expect(screen.getByText('Click a mark to drill into it as a filter.')).toBeTruthy()
    cleanup()
    setup({ spec: { chart: 'heatmap', x: 'region', y: 'revenue', color: 'category' } })
    expect(screen.getByText('Click a cell to drill into it as a filter.')).toBeTruthy()
    cleanup()
    setup({ spec: { chart: 'scatter', x: 'revenue', y: 'quantity' } })
    expect(screen.queryByText(/to drill into it/)).toBeNull()
  })
})

describe('drilling into the chart (a click on a mark)', () => {
  it('adds a filter on the clicked category, replacing an earlier one on the same field', () => {
    const { props } = setup({ spec: { filters: [{ field: 'region', op: 'in', values: ['West'] }, { field: 'category', op: 'in', values: ['A'] }] } })
    act(() => seen.chart!.onPick({ x: 'East' }))
    expect(lastSpec(props).filters).toEqual([{ field: 'category', op: 'in', values: ['A'] }, { field: 'region', op: 'in', values: ['East'], bin: undefined }])
  })

  it('also filters the series that was clicked, but not "Other"', () => {
    const { props } = setup({ spec: { color: 'category' } })
    act(() => seen.chart!.onPick({ x: 'East', series: 'Books' }))
    expect(lastSpec(props).filters).toEqual(expect.arrayContaining([{ field: 'category', op: 'in', values: ['Books'] }]))
    act(() => seen.chart!.onPick({ x: 'East', series: 'Other' }))
    expect(lastSpec(props).filters.some((f: { field: string }) => f.field === 'category')).toBe(false)
  })

  it('a histogram bar filters a range of the field', () => {
    const { props } = setup({ spec: { chart: 'histogram', x: 'revenue', y: undefined } })
    act(() => seen.chart!.onPick({ x: 100, x2: 200 }))
    expect(lastSpec(props).filters).toEqual([{ field: 'revenue', op: 'range', min: 100, max: 200 }])
  })

  it('a date is filtered by the time bin of the chart, and a calendar cell by the day', () => {
    const { props } = setup({ spec: { chart: 'line', x: 'order_date', timeBin: 'quarter' } })
    act(() => seen.chart!.onPick({ x: '2024-Q1' }))
    expect(lastSpec(props).filters[0]).toMatchObject({ field: 'order_date', values: ['2024-Q1'], bin: 'quarter' })
    cleanup()
    const cal = setup({ spec: { chart: 'calendar', x: 'order_date', timeBin: 'year' } })
    act(() => seen.chart!.onPick({ x: '2024-03-05' }))
    expect(lastSpec(cal.props).filters[0]).toMatchObject({ bin: 'day' })
    cleanup()
    const none = setup({ spec: { chart: 'line', x: 'order_date', timeBin: 'none' } })
    act(() => seen.chart!.onPick({ x: '2024-03' }))
    expect(lastSpec(none.props).filters[0]).toMatchObject({ bin: 'month' })
  })

  it('a code column is filtered by its code, found from the label that was clicked', () => {
    const { props } = setup({ spec: { x: 'region #' } })
    act(() => seen.chart!.onPick({ x: 'West' }))
    expect(lastSpec(props).filters[0]).toMatchObject({ field: 'region #', values: ['2'] })
  })

  it('a click on a chart that works out its own filters uses them', () => {
    const { props } = setup({ spec: { filters: [{ field: 'region', op: 'in', values: ['West'] }] } })
    act(() => seen.chart!.onPick({ filters: [{ field: 'region', op: 'in', values: ['East'] }] }))
    expect(lastSpec(props).filters).toEqual([{ field: 'region', op: 'in', values: ['East'] }])
  })

  it('scatter and bubble clicks, and a click that names nothing, do not filter', () => {
    const { props } = setup({ spec: { chart: 'scatter', x: 'revenue', y: 'quantity' } })
    act(() => seen.chart!.onPick({ x: 5 }))
    cleanup()
    const bar = setup()
    act(() => seen.chart!.onPick({}))
    expect(props.setSpec).not.toHaveBeenCalled()
    expect(bar.props.setSpec).not.toHaveBeenCalled()
  })

  it('"Clear filters" on the chart empties the filters', () => {
    const { props } = setup({ spec: { filters: [{ field: 'region', op: 'in', values: ['East'] }] } })
    act(() => seen.chart!.onClearFilters())
    expect(lastSpec(props).filters).toEqual([])
  })

  it('has a filter bar that changes the filters', async () => {
    const { props } = setup({ spec: { filters: [{ field: 'region', op: 'in', values: ['East'] }] } })
    fireEvent.click(screen.getByRole('button', { name: /Remove filter on region/ }))
    expect(lastSpec(props).filters).toEqual([])
  })
})

describe('exporting', () => {
  const open = (): void => void fireEvent.click(screen.getByRole('button', { name: /Export/ }))
  const item = (name: RegExp): HTMLButtonElement => screen.getByRole('menuitem', { name }) as HTMLButtonElement

  it('the chart result can only be exported once the chart has one', () => {
    setup()
    open()
    expect(item(/Chart result as CSV/).disabled).toBe(true)
    expect(item(/Data rows as CSV/).disabled).toBe(false)
  })

  it('exports the table of the chart, named after it', async () => {
    setup()
    feed(result())
    open()
    fireEvent.click(item(/Chart result as CSV/))
    await waitFor(() => expect(api.exportTable).toHaveBeenCalledTimes(1))
    const [table, format, name] = api.exportTable.mock.calls[0]
    expect(format).toBe('csv')
    expect(name).toBe(screen.getByRole('heading', { level: 2 }).textContent)
    expect(table).toMatchObject({ columns: expect.any(Array), rows: expect.any(Array) })
    open()
    fireEvent.click(item(/Chart result as Excel/))
    await waitFor(() => expect(api.exportTable).toHaveBeenLastCalledWith(expect.anything(), 'xlsx', expect.any(String)))
  })

  it('exports the data rows that pass the filters, and says so in the name and hint', async () => {
    setup({ spec: { filters: [{ field: 'region', op: 'in', values: ['East'] }] } })
    feed(result({ matched: 300 }))
    open()
    expect(item(/Data rows as CSV/).textContent).toContain('300 of 1,200 rows, chart filters applied')
    fireEvent.click(item(/Data rows as CSV/))
    await waitFor(() => expect(api.exportDataset).toHaveBeenCalledWith('ds1', [{ field: 'region', op: 'in', values: ['East'] }], 'csv', 'sales (filtered)'))
  })

  it('names an unfiltered export after the dataset, without its extension', async () => {
    setup()
    open()
    fireEvent.click(item(/Data rows as Excel/))
    await waitFor(() => expect(api.exportDataset).toHaveBeenCalledWith('ds1', [], 'xlsx', 'sales'))
  })

  it('shows the outcome of an export', async () => {
    api.exportDataset.mockResolvedValue({ status: 'saved', file: 'C:\\out\\sales.csv', rows: 1200, notes: [] })
    setup()
    open()
    fireEvent.click(item(/Data rows as CSV/))
    expect(await screen.findByText(/sales\.csv/)).toBeTruthy()
  })
})

describe('the Drivers panel', () => {
  it('is open on a wide window and stays open or closed as chosen', () => {
    const first = setup()
    expect(screen.getByTestId('drivers')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hide drivers' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Hide drivers' }))
    expect(screen.queryByTestId('drivers')).toBeNull()
    expect(localStorage.getItem('sightline.exploreDriversOpen')).toBe('0')
    first.unmount()
    setup()
    expect(screen.queryByTestId('drivers')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show drivers' }))
    expect(screen.getByTestId('drivers')).toBeTruthy()
  })

  it('starts closed on a narrow window', () => {
    Object.defineProperty(window, 'innerWidth', { value: 600, configurable: true })
    try {
      setup()
      expect(screen.queryByTestId('drivers')).toBeNull()
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: 1400, configurable: true })
    }
  })

  it('a split from the panel colors the chart by that field; for a chart without a color well it becomes a bar chart', () => {
    const { props } = setup({ spec: { chart: 'line', x: 'order_date', y: 'revenue' } })
    act(() => seen.drivers!.onSplit('category'))
    expect(lastSpec(props)).toMatchObject({ color: 'category', chart: 'line' })
    cleanup()
    const pie = setup({ spec: { chart: 'pie', x: 'region', y: 'revenue' } })
    act(() => seen.drivers!.onSplit('category'))
    expect(lastSpec(pie.props)).toMatchObject({ color: 'category', chart: 'bar' })
  })

  it('a drill from the panel adds a filter on that value', () => {
    const { props } = setup()
    act(() => seen.drivers!.onDrill('category', 'Books'))
    expect(lastSpec(props).filters).toEqual([{ field: 'category', op: 'in', values: ['Books'] }])
  })
})

describe('the chart size', () => {
  it('is automatic until the handle is used, then remembered', () => {
    const first = setup()
    expect(screen.getByTestId('chart').dataset.height).toBe('undefined')
    const handle = screen.getByRole('separator', { name: 'Resize the chart height' })
    const area = document.createElement('div')
    area.className = 'chart-wrap'
    handle.parentElement!.appendChild(area)
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    const stored = Number(localStorage.getItem('sightline.exploreChartHeight'))
    expect(stored).toBeGreaterThanOrEqual(240)
    expect(screen.getByTestId('chart').dataset.height).toBe(String(stored))
    first.unmount()
    setup()
    expect(screen.getByTestId('chart').dataset.height).toBe(String(stored))
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize the chart height' }), { key: 'Home' })
    expect(localStorage.getItem('sightline.exploreChartHeight')).toBeNull()
  })

  it('ignores a stored size outside the allowed range', () => {
    localStorage.setItem('sightline.exploreChartHeight', '5')
    localStorage.setItem('sightline.exploreChartWidth', 'wide')
    setup()
    expect(screen.getByTestId('chart').dataset.height).toBe('undefined')
    expect(document.querySelector('.chart-scroll')!.className).toBe('chart-scroll')
  })

  it('a width the person chose is remembered and scrolls sideways', () => {
    localStorage.setItem('sightline.exploreChartWidth', '1800')
    setup()
    expect(document.querySelector('.chart-scroll')!.className).toContain('sized')
    expect((document.querySelector('.chart-card') as HTMLElement).style.width).toBe('1800px')
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize the chart width' }), { key: 'Home' })
    expect(localStorage.getItem('sightline.exploreChartWidth')).toBeNull()
    expect(document.querySelector('.chart-scroll')!.className).toBe('chart-scroll')
  })
})

describe('calculated fields', () => {
  const withCalc = dataset({ columns: [column('revenue', 'numeric'), column('region'), column('margin', 'numeric', { calculated: true })] })
  const fields: CalcField[] = [{ name: 'margin', expression: 'revenue * 0.2' }]

  it('"+ New calculated field" opens the dialog with every field available', () => {
    setup({ dataset: withCalc, calcs: fields })
    fireEvent.click(screen.getByRole('button', { name: '+ New calculated field' }))
    expect(screen.getByRole('dialog', { name: 'New calculated field' })).toBeTruthy()
    const insert = screen.getByLabelText('Insert field') as HTMLSelectElement
    expect([...insert.options].map((o) => o.value)).toEqual(['', 'revenue', 'region', 'margin'])
  })

  it('saving a new field adds it to the list', async () => {
    api.checkCalculatedField.mockResolvedValue({ ok: true, type: 'DOUBLE', kind: 'numeric', columns: ['revenue', 'net'], rows: [[1, 2]], nonNull: 1, total: 1 })
    const { props } = setup({ dataset: withCalc, calcs: fields })
    fireEvent.click(screen.getByRole('button', { name: '+ New calculated field' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'net' } })
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: 'revenue - 1' } })
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))))
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    await waitFor(() => expect(props.onCalcs).toHaveBeenCalledWith([...fields, { name: 'net', expression: 'revenue - 1' }], undefined))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('editing renames a field and tells the app the old and new name; later fields are not offered', async () => {
    api.checkCalculatedField.mockResolvedValue({ ok: true, type: 'DOUBLE', kind: 'numeric', columns: ['a', 'b'], rows: [[1, 2]], nonNull: 1, total: 1 })
    const two: CalcField[] = [...fields, { name: 'tax', expression: 'revenue * 0.1' }]
    const ds = dataset({ columns: [column('revenue', 'numeric'), column('margin', 'numeric', { calculated: true }), column('tax', 'numeric', { calculated: true })] })
    const { props } = setup({ dataset: ds, calcs: two })
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculated field margin' }))
    const insert = screen.getByLabelText('Insert field') as HTMLSelectElement
    expect([...insert.options].map((o) => o.value)).toEqual(['', 'revenue']) // margin and the field defined after it are left out
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'profit' } })
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(props.onCalcs).toHaveBeenCalledWith([{ name: 'profit', expression: 'revenue * 0.2' }, two[1]], ['margin', 'profit']))
  })

  it('says which other field would break when a change is refused', async () => {
    api.checkCalculatedField.mockResolvedValue({ ok: true, type: 'DOUBLE', kind: 'numeric', columns: ['a', 'b'], rows: [[1, 2]], nonNull: 1, total: 1 })
    const onCalcs = vi.fn().mockResolvedValue({ ok: false, field: 'tax', error: 'Unknown field margin.' })
    setup({ dataset: withCalc, calcs: fields, onCalcs })
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculated field margin' }))
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('"tax" uses this field and would break: Unknown field margin.')).toBeTruthy()
  })

  it('shows the plain error when the field itself is the problem', async () => {
    api.checkCalculatedField.mockResolvedValue({ ok: true, type: 'DOUBLE', kind: 'numeric', columns: ['a', 'b'], rows: [[1, 2]], nonNull: 1, total: 1 })
    const onCalcs = vi.fn().mockResolvedValue({ ok: false, field: 'margin', error: 'Division by a text value.' })
    setup({ dataset: withCalc, calcs: fields, onCalcs })
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculated field margin' }))
    await act(async () => void (await new Promise((r) => setTimeout(r, 300))))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Division by a text value.')).toBeTruthy()
  })

  it('deletes a field after confirmation, and refuses when another field uses it', async () => {
    api.checkCalculatedField.mockResolvedValue({ ok: true, type: 'DOUBLE', kind: 'numeric', columns: ['a', 'b'], rows: [[1, 2]], nonNull: 1, total: 1 })
    const onCalcs = vi.fn().mockResolvedValueOnce({ ok: false, field: 'tax', error: 'x' }).mockResolvedValueOnce({ ok: false, field: '', error: 'Disk is full.' }).mockResolvedValue(null)
    setup({ dataset: withCalc, calcs: fields, onCalcs })
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculated field margin' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete field' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(await screen.findByText(/"tax" uses this field, so it can't be deleted/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(await screen.findByText('Disk is full.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onCalcs).toHaveBeenLastCalledWith([])
  })
})

describe('a chart type with its own wells (extended charts)', () => {
  const multi = Object.values(CHART_DEFS).find((d) => d.status === 'ready' && d.wells.some((w) => w.max > 1))!
  const well = multi.wells.find((w) => w.max > 1)!
  const wellSpec = (fields: string[]): Partial<ChartSpec> => ({ chart: multi.type, x: undefined, y: undefined, color: undefined, wells: { [well.id]: fields } as never })
  const group = (): HTMLElement => screen.getByRole('group', { name: well.label })
  const adder = (): HTMLSelectElement => within(group()).getByRole('combobox') as HTMLSelectElement

  it('shows a shelf for each well of the chart', () => {
    setup({ spec: wellSpec([]) })
    expect(group()).toBeTruthy()
    for (const w of multi.wells) expect(screen.getAllByText(w.label, { exact: false }).length).toBeGreaterThan(0)
  })

  it('says how many more fields a well needs', () => {
    setup({ spec: wellSpec([]) })
    if (well.min > 0) expect(within(group()).getByText(new RegExp(`${well.min} more needed`))).toBeTruthy()
  })

  it('adds a field from the list, and a dropped field', () => {
    const { props } = setup({ spec: wellSpec([]) })
    const names = [...adder().options].map((o) => o.value).filter(Boolean)
    expect(names.length).toBeGreaterThan(0)
    fireEvent.change(adder(), { target: { value: names[0] } })
    expect((lastSpec(props).wells as Record<string, string[]>)[well.id]).toEqual([names[0]])
    props.setSpec.mockClear()
    fireEvent.drop(group(), { dataTransfer: { getData: () => names[1] } })
    expect((lastSpec(props).wells as Record<string, string[]>)[well.id]).toEqual([names[1]])
    props.setSpec.mockClear()
    fireEvent.drop(group(), { dataTransfer: { getData: () => 'not a column' } })
    expect(props.setSpec).not.toHaveBeenCalled()
  })

  it('moves a field earlier and removes one', () => {
    const base = setup({ spec: wellSpec([]) })
    const names = [...adder().options].map((o) => o.value).filter(Boolean)
    base.unmount()
    const chosen = names.slice(0, 3)
    if (chosen.length < 2) return
    const { props } = setup({ spec: wellSpec(chosen) })
    expect(within(group()).queryByRole('button', { name: `Move ${chosen[0]} earlier` })).toBeNull()
    fireEvent.click(within(group()).getByRole('button', { name: `Move ${chosen[1]} earlier` }))
    expect((lastSpec(props).wells as Record<string, string[]>)[well.id].slice(0, 2)).toEqual([chosen[1], chosen[0]])
    fireEvent.click(within(group()).getByRole('button', { name: `Remove ${chosen[0]}` }))
    expect((lastSpec(props).wells as Record<string, string[]>)[well.id]).not.toContain(chosen[0])
  })

  it('shows the chart\'s own hint, and no aggregate unless the chart wants one', () => {
    setup({ spec: wellSpec([]) })
    if (multi.hint) expect(screen.getByText(multi.hint)).toBeTruthy()
    expect(screen.queryByLabelText('Aggregate') !== null).toBe(!!multi.agg)
  })
})

