// @vitest-environment happy-dom
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColumnProfile, DatasetProfile, DriverResult } from '../../../shared/types'
import { dataset, spec } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'
import { DriversPanel } from './DriversPanel'
import { ProfileView } from './ProfileView'

const numeric: ColumnProfile = {
  name: 'revenue',
  kind: 'numeric',
  type: 'DOUBLE',
  count: 90,
  nulls: 10,
  distinct: 80,
  min: 1,
  max: 1000,
  mean: 120.5,
  stddev: 30,
  median: 100,
  outliers: 3,
  histogram: { start: 0, end: 1000, counts: [1, 5, 9, 2] }
}
const text: ColumnProfile = { name: 'region', kind: 'text', type: 'VARCHAR', count: 100, nulls: 0, distinct: 3, min: null, max: null, top: [{ value: 'West', count: 60 }, { value: 'East', count: 40 }] }
const date: ColumnProfile = { name: 'order_date', kind: 'temporal', type: 'DATE', count: 100, nulls: 0, distinct: 100, min: '2024-01-01', max: '2024-12-31' }
const profile: DatasetProfile = { rowCount: 100, duplicateRows: 2, columns: [numeric, text, date] }

describe('ProfileView', () => {
  it('shows a busy placeholder that names the dataset while it profiles', () => {
    installSightline({ profile: vi.fn(() => new Promise<DatasetProfile>(() => undefined)) })
    render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
    expect(screen.getByRole('status').textContent).toBe('Profiling sales.csv…')
  })

  it('summarises the data and shows a card per column', async () => {
    installSightline({ profile: vi.fn().mockResolvedValue(profile) })
    render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
    expect(await screen.findByText('Duplicate rows')).toBeTruthy()
    expect(screen.getByText('Rows').previousSibling?.textContent).toBe('100')
    expect(screen.getByText('Columns').previousSibling?.textContent).toBe('3')
    expect(screen.getByText('Duplicate rows').previousSibling?.textContent).toBe('2')
    expect(screen.getAllByRole('article').length).toBe(3)
    expect(screen.getByRole('heading', { name: 'revenue' })).toBeTruthy()
  })

  it('says how complete a column is, and how many are missing', async () => {
    installSightline({ profile: vi.fn().mockResolvedValue(profile) })
    render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
    await screen.findByText('Duplicate rows')
    expect(screen.getByText(/10(\.0)?% missing · 80 distinct/)).toBeTruthy()
    expect(screen.getByText(/Complete · 3 distinct/)).toBeTruthy()
  })

  it('gives a numeric column its statistics and distribution, a text column its top values, a date its range', async () => {
    installSightline({ profile: vi.fn().mockResolvedValue(profile) })
    render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
    await screen.findByText('Duplicate rows')
    for (const k of ['Min', 'Median', 'Mean', 'Max', 'Std dev', 'Outliers', 'From', 'To']) expect(screen.getAllByText(k).length, k).toBeGreaterThan(0)
    expect(screen.getByRole('img', { name: 'Distribution of revenue' })).toBeTruthy()
    expect(screen.getByText('West')).toBeTruthy()
    expect(screen.getByText('East')).toBeTruthy()
  })

  it('offers to explore each column', async () => {
    installSightline({ profile: vi.fn().mockResolvedValue(profile) })
    const onExplore = vi.fn()
    render(<ProfileView dataset={dataset()} onExplore={onExplore} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Explore region' }))
    expect(onExplore).toHaveBeenCalledWith(text)
  })

  describe('rearranging the cards', () => {
    const titles = (): string[] => screen.getAllByRole('article').map((a) => a.querySelector('h3')?.textContent ?? '')
    const dragTransfer = () => ({ effectAllowed: '', dropEffect: '', setData: () => undefined, setDragImage: () => undefined })
    const handle = (name: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^Reorder ${name},`) })
    const open = async (): Promise<void> => {
      installSightline({ profile: vi.fn().mockResolvedValue(profile) })
      render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
      await screen.findByText('Duplicate rows')
    }
    // happy-dom lays nothing out, so each card is given a box 100 px wide: a pointer at 90 is on its right half, at 10 on its left.
    const RIGHT = 90
    const LEFT = 10
    const card = (name: string): HTMLElement => {
      const el = screen.getByRole('heading', { name }).closest('article') as HTMLElement
      el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) })
      return el
    }
    // happy-dom's drag events ignore clientX, so it is set on the event itself.
    const dragOver = (el: HTMLElement, dataTransfer: object, clientX: number): void => {
      const event = createEvent.dragOver(el, { dataTransfer })
      Object.defineProperty(event, 'clientX', { value: clientX })
      fireEvent(el, event)
    }
    const dragOnto = (from: string, to: string, clientX: number): void => {
      const dataTransfer = dragTransfer()
      const target = card(to)
      fireEvent.dragStart(handle(from), { dataTransfer })
      dragOver(target, dataTransfer, clientX)
      fireEvent.drop(target, { dataTransfer })
    }

    beforeEach(() => localStorage.clear())

    it('starts in the order of the columns, with a handle on every card and no reset button', async () => {
      await open()
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
      expect(screen.getAllByRole('button', { name: /^Reorder / }).length).toBe(3)
      expect(screen.queryByRole('button', { name: 'Reset card order' })).toBeNull()
    })

    it('moves a card next to the one it is dropped on, and says so', async () => {
      await open()
      dragOnto('revenue', 'order_date', RIGHT)
      expect(titles()).toEqual(['region', 'order_date', 'revenue'])
      expect(screen.getByRole('status').textContent).toBe('revenue moved next to order_date')
      dragOnto('revenue', 'region', LEFT)
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
    })

    it('marks where the card would land while it is dragged, and clears the marks afterwards', async () => {
      await open()
      const dataTransfer = dragTransfer()
      const target = card('region')
      fireEvent.dragStart(handle('revenue'), { dataTransfer })
      expect(screen.getByRole('heading', { name: 'revenue' }).closest('article')?.className).toContain('dragging')
      dragOver(target, dataTransfer, LEFT)
      expect(target.className).toContain('drop-before')
      dragOver(target, dataTransfer, RIGHT)
      expect(target.className).toContain('drop-after')
      fireEvent.dragEnd(handle('revenue'), { dataTransfer })
      expect(document.querySelector('.dragging, .drop-before, .drop-after')).toBeNull()
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
    })

    it('ignores a card dropped on itself, or a drop that follows no drag', async () => {
      await open()
      dragOnto('region', 'region', RIGHT)
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
      const target = screen.getByRole('heading', { name: 'order_date' }).closest('article') as HTMLElement
      fireEvent.drop(target, { dataTransfer: dragTransfer() })
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
    })

    it('moves a card with the arrow keys, stops at the ends, keeps focus on the handle and announces the position', async () => {
      await open()
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowRight' })
      expect(titles()).toEqual(['region', 'revenue', 'order_date'])
      expect(document.activeElement).toBe(handle('revenue'))
      expect(screen.getByRole('status').textContent).toBe('revenue moved to position 2 of 3')
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowDown' })
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowDown' })
      expect(titles()).toEqual(['region', 'order_date', 'revenue'])
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowUp' })
      expect(titles()).toEqual(['region', 'revenue', 'order_date'])
      fireEvent.keyDown(handle('region'), { key: 'ArrowLeft' })
      expect(titles()).toEqual(['region', 'revenue', 'order_date'])
      fireEvent.keyDown(handle('region'), { key: 'a' })
      expect(titles()).toEqual(['region', 'revenue', 'order_date'])
    })

    it('remembers the order for the file, and offers a reset', async () => {
      await open()
      fireEvent.keyDown(handle('order_date'), { key: 'ArrowLeft' })
      expect(titles()).toEqual(['revenue', 'order_date', 'region'])
      cleanup()
      await open()
      expect(titles()).toEqual(['revenue', 'order_date', 'region'])
      fireEvent.click(screen.getByRole('button', { name: 'Reset card order' }))
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
      expect(screen.queryByRole('button', { name: 'Reset card order' })).toBeNull()
      expect(screen.getByRole('status').textContent).toBe('Cards back in column order')
      cleanup()
      await open()
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
    })

    it('forgets the order once the cards are back where the columns are', async () => {
      await open()
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowRight' })
      expect(screen.getByRole('button', { name: 'Reset card order' })).toBeTruthy()
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowLeft' })
      expect(screen.queryByRole('button', { name: 'Reset card order' })).toBeNull()
      expect(localStorage.getItem('sightline.profileOrder')).toBe('{}')
    })

    it('keeps each file\'s order apart', async () => {
      installSightline({ profile: vi.fn().mockResolvedValue(profile) })
      const { rerender } = render(<ProfileView dataset={dataset({ id: 'a', path: 'a.csv' })} onExplore={() => undefined} />)
      await screen.findByText('Duplicate rows')
      fireEvent.keyDown(handle('revenue'), { key: 'ArrowRight' })
      rerender(<ProfileView dataset={dataset({ id: 'b', path: 'b.csv' })} onExplore={() => undefined} />)
      await screen.findByText('Duplicate rows')
      expect(titles()).toEqual(['revenue', 'region', 'order_date'])
      rerender(<ProfileView dataset={dataset({ id: 'a', path: 'a.csv' })} onExplore={() => undefined} />)
      await screen.findByText('Duplicate rows')
      expect(titles()).toEqual(['region', 'revenue', 'order_date'])
    })
  })

  it('shows why profiling failed', async () => {
    installSightline({ profile: vi.fn().mockRejectedValue(new Error('out of memory')) })
    render(<ProfileView dataset={dataset()} onExplore={() => undefined} />)
    expect((await screen.findByRole('alert')).textContent).toBe('out of memory')
  })

  it('profiles again for another dataset, and ignores an answer that arrives after it was left', async () => {
    let first: (p: DatasetProfile) => void = () => undefined
    const profileFn = vi.fn().mockImplementationOnce(() => new Promise<DatasetProfile>((r) => (first = r))).mockResolvedValue({ ...profile, rowCount: 7 })
    installSightline({ profile: profileFn })
    const { rerender } = render(<ProfileView dataset={dataset({ id: 'a' })} onExplore={() => undefined} />)
    rerender(<ProfileView dataset={dataset({ id: 'b' })} onExplore={() => undefined} />)
    expect(await screen.findByText('Duplicate rows')).toBeTruthy()
    first(profile)
    await Promise.resolve()
    expect(screen.getByText('Rows').previousSibling?.textContent).toBe('7')
  })
})

const driver = (dimension: string, explained: number): DriverResult => ({
  dimension,
  explained,
  distinct: 3,
  top: [
    { value: 'West', measure: 5000, share: 0.5, count: 10 },
    { value: 'East', measure: 3000, share: null, count: 6 }
  ]
})

describe('DriversPanel', () => {
  const props = { dataset: dataset(), spec: spec({ y: 'revenue', agg: 'sum' }), onSplit: () => undefined, onDrill: () => undefined }

  it('explains itself when there is no numeric field to break down', () => {
    installSightline()
    render(<DriversPanel {...props} dataset={dataset({ columns: [{ name: 'region', type: 'VARCHAR', kind: 'text' }] })} />)
    expect(screen.getByText('This dataset has no numeric field to break down.')).toBeTruthy()
  })

  it('asks for the drivers of the chart\'s measure within its filters, on its own channel', async () => {
    const filters = [{ field: 'region', op: 'in' as const, values: ['West'] }]
    const api = installSightline({ drivers: vi.fn().mockResolvedValue([driver('region', 0.4)]) })
    render(<DriversPanel {...props} spec={spec({ y: 'revenue', agg: 'avg', filters })} />)
    expect(screen.getByRole('status').textContent).toBe('Analyzing…')
    await screen.findByText('region')
    expect(api.drivers.mock.calls[0][0]).toEqual({ datasetId: 'ds1', measure: 'revenue', agg: 'avg', filters })
    expect(api.drivers.mock.calls[0][1]).toMatch(/^drivers-\d+$/)
  })

  it('ranks the category fields, opening the strongest, with its share of the measure', async () => {
    installSightline({ drivers: vi.fn().mockResolvedValue([driver('region', 0.4), driver('category', 0.05)]) })
    render(<DriversPanel {...props} />)
    const strongest = await screen.findByRole('button', { name: /^region/ })
    expect(strongest.getAttribute('aria-expanded')).toBe('true')
    expect(strongest.textContent).toContain('40%')
    expect(screen.getByRole('button', { name: /^category/ }).textContent).toContain('5.0%')
    expect(screen.getByText('50%')).toBeTruthy()
    expect(screen.getByText('3 values · share of total')).toBeTruthy()
  })

  it('splits the chart by a field and filters to one of its values', async () => {
    installSightline({ drivers: vi.fn().mockResolvedValue([driver('region', 0.4)]) })
    const onSplit = vi.fn()
    const onDrill = vi.fn()
    render(<DriversPanel {...props} onSplit={onSplit} onDrill={onDrill} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Split chart by region' }))
    expect(onSplit).toHaveBeenCalledWith('region')
    fireEvent.click(screen.getByRole('button', { name: 'West' }))
    expect(onDrill).toHaveBeenCalledWith('region', 'West')
  })

  it('collapses and expands a field', async () => {
    installSightline({ drivers: vi.fn().mockResolvedValue([driver('region', 0.4)]) })
    render(<DriversPanel {...props} />)
    const head = await screen.findByRole('button', { name: /^region/ })
    fireEvent.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Split chart by region' })).toBeNull()
  })

  it('re-asks when the measure or aggregate is changed in the panel', async () => {
    const api = installSightline({ drivers: vi.fn().mockResolvedValue([]) })
    render(<DriversPanel {...props} />)
    await screen.findByText('No category fields with 2–60 distinct values.')
    fireEvent.change(screen.getByLabelText('Aggregate'), { target: { value: 'median' } })
    await screen.findByText('No category fields with 2–60 distinct values.')
    expect(api.drivers.mock.calls.at(-1)?.[0]).toMatchObject({ agg: 'median' })
  })

  it('shows a failed analysis, but not a superseded one', async () => {
    installSightline({ drivers: vi.fn().mockRejectedValue(new Error('boom')) })
    const { unmount } = render(<DriversPanel {...props} />)
    expect((await screen.findByRole('alert')).textContent).toBe('boom')
    unmount()
    installSightline({ drivers: vi.fn().mockRejectedValue(new Error('x [superseded]')) })
    render(<DriversPanel {...props} />)
    await Promise.resolve()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('stops the analysis when the panel goes away', async () => {
    const api = installSightline({ drivers: vi.fn().mockResolvedValue([]) })
    const { unmount } = render(<DriversPanel {...props} />)
    const channel = api.drivers.mock.calls[0][1]
    unmount()
    expect(api.cancelQueries).toHaveBeenCalledWith(channel)
  })
})

