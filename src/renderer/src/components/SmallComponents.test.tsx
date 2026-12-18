// @vitest-environment happy-dom
// The small presentational components: dialogs, notes, skeletons, map and overlay controls.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ImportEvent } from '../../../shared/import'
import type { SheetInfo, WorkbookInfo } from '../../../shared/types'
import { column, spec } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'
import { ChartIcon } from './ChartIcon'
import { Icon } from './Icon'
import { ImportProgress, useImportProgress } from './ImportProgress'
import { MapControls } from './MapControls'
import { OverlayControls, hasOverlayControls } from './OverlayControls'
import { RemovedNote } from './RemovedNote'
import { SheetPicker } from './SheetPicker'
import { ShortcutsDialog } from './ShortcutsDialog'
import { CardSkeletons, ChartSkeleton, TableSkeletonRows } from './Skeleton'

describe('RemovedNote', () => {
  it('names a single lost column in the singular', () => {
    render(<RemovedNote names={['region']} what="The Explore chart" />)
    const note = screen.getByRole('status')
    expect(note.textContent).toContain('Not in the data anymore')
    expect(note.textContent).toContain('The Explore chart used a column the file no longer has: "region". It is left out')
  })

  it('lists several lost columns in the plural', () => {
    render(<RemovedNote names={['a', 'b']} what='Dashboard chart "Sales"' />)
    expect(screen.getByRole('status').textContent).toContain('used columns the file no longer has: "a", "b". They are left out')
  })
})

describe('Skeletons', () => {
  it('are decoration only (hidden from assistive technology)', () => {
    const { container } = render(
      <>
        <ChartSkeleton />
        <CardSkeletons count={3} className="cards" />
        <table>
          <tbody>
            <TableSkeletonRows rows={2} columns={3} />
          </tbody>
        </table>
      </>
    )
    expect(container.querySelectorAll('.skel-bar').length).toBe(8)
    expect(container.querySelectorAll('.skel-card').length).toBe(3)
    expect(container.querySelectorAll('tr.skel-row').length).toBe(2)
    // one cell for the row-number column plus one per data column
    expect(container.querySelectorAll('tr.skel-row')[0].querySelectorAll('td').length).toBe(4)
    expect(container.querySelector('.chart-skeleton')?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('.cards')?.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('Icon and ChartIcon', () => {
  it('draw a decorative svg', () => {
    const { container } = render(<Icon name="plus" />)
    const svg = container.querySelector('svg')
    expect(svg).toBeTruthy()
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
  })

  it('draw an icon for every chart type', () => {
    const types = ['bar', 'line', 'area', 'scatter', 'bubble', 'histogram', 'density', 'pie', 'heatmap', 'waterfall', 'funnel', 'calendar', 'sankey', 'sunburst', 'radar', 'candlestick', 'parallel', 'scatterMatrix', 'kpi', 'map'] as const
    for (const t of types) {
      const { container, unmount } = render(<ChartIcon type={t} />)
      expect(container.querySelector('svg'), t).toBeTruthy()
      unmount()
    }
  })
})

describe('ShortcutsDialog', () => {
  it('lists every shortcut group, with the tab range matching the number of tabs', () => {
    render(<ShortcutsDialog tabCount={6} onClose={() => undefined} />)
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy()
    for (const g of ['Go to', 'Data and workspace', 'Edit']) expect(screen.getByRole('region', { name: g })).toBeTruthy()
    expect(screen.getByText('Ctrl+1 … Ctrl+6')).toBeTruthy()
    expect(screen.getByText('Ctrl+S')).toBeTruthy()
  })

  it('closes with its button, with Escape and with a click on the backdrop, but not a click inside', () => {
    const onClose = vi.fn()
    render(<ShortcutsDialog tabCount={6} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.mouseDown(screen.getByRole('presentation'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })
})

const sheet = (name: string, extra: Partial<SheetInfo> = {}): SheetInfo => ({
  name,
  index: 0,
  rowCount: 10,
  columnCount: 3,
  hidden: false,
  headerRow: 1,
  preview: [
    { row: 1, cells: ['a', 'b'] },
    { row: 2, cells: ['1', '2'] }
  ],
  warnings: [],
  ...extra
})
const book = (sheets: SheetInfo[]): WorkbookInfo => ({ path: 'C:\\b.xlsx', name: 'b.xlsx', sheets }) as WorkbookInfo

describe('SheetPicker', () => {
  it('starts with the non-empty visible sheets ticked, and opens exactly those', () => {
    const onImport = vi.fn()
    render(<SheetPicker workbook={book([sheet('Q1'), sheet('Scratch', { hidden: true }), sheet('Blank', { rowCount: 0 })])} onImport={onImport} onCancel={() => undefined} />)
    expect((screen.getByLabelText(/Q1/) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText(/Scratch/) as HTMLInputElement).checked).toBe(false)
    const blank = screen.getByLabelText(/Blank/) as HTMLInputElement
    expect(blank.checked).toBe(false)
    expect(blank.disabled).toBe(true)
    expect(screen.getByText('hidden')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open 1 sheet' }))
    expect(onImport).toHaveBeenCalledWith([{ name: 'Q1' }])
  })

  it('opens several sheets, and Open is disabled with none ticked', () => {
    const onImport = vi.fn()
    render(<SheetPicker workbook={book([sheet('A'), sheet('B')])} onImport={onImport} onCancel={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open 2 sheets' }))
    expect(onImport).toHaveBeenCalledWith([{ name: 'A' }, { name: 'B' }])
    fireEvent.click(screen.getByLabelText(/^A/))
    fireEvent.click(screen.getByLabelText(/^B/))
    expect((screen.getByRole('button', { name: 'Open 0 sheets' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('sends a header row the user picked (typed, or by clicking a preview row)', () => {
    const onImport = vi.fn()
    render(<SheetPicker workbook={book([sheet('A')])} onImport={onImport} onCancel={() => undefined} />)
    fireEvent.click(screen.getAllByRole('row')[1])
    expect((screen.getByLabelText(/Header row/) as HTMLInputElement).value).toBe('2')
    fireEvent.change(screen.getByLabelText(/Header row/), { target: { value: '0' } }) // not a row: ignored
    expect((screen.getByLabelText(/Header row/) as HTMLInputElement).value).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: 'Open 1 sheet' }))
    expect(onImport).toHaveBeenCalledWith([{ name: 'A', headerRow: 2 }])
  })

  it('shows a sheet\'s layout warnings', () => {
    render(<SheetPicker workbook={book([sheet('A', { warnings: ['Merged cells in row 1'] })])} onImport={() => undefined} onCancel={() => undefined} />)
    expect(screen.getByText('Merged cells in row 1')).toBeTruthy()
  })

  it('holds the import back, with the reason, while another one runs', () => {
    render(<SheetPicker workbook={book([sheet('A')])} busy onImport={() => undefined} onCancel={() => undefined} />)
    const open = screen.getByRole('button', { name: 'Open 1 sheet' }) as HTMLButtonElement
    expect(open.disabled).toBe(true)
    expect(open.getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
  })

  it('cancels with its button and with Escape', () => {
    const onCancel = vi.fn()
    render(<SheetPicker workbook={book([sheet('A')])} onImport={() => undefined} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(2)
  })
})

describe('MapControls', () => {
  const geo = [column('lat', 'numeric'), column('lon', 'numeric')]
  void geo

  it('offers marks or a heatmap for latitude and longitude points', () => {
    const onChange = vi.fn()
    render(<MapControls spec={spec({ chart: 'map' })} onChange={onChange} />)
    const select = screen.getByLabelText('Draw locations as') as HTMLSelectElement
    expect(select.value).toBe('points')
    fireEvent.change(select, { target: { value: 'heat' } })
    expect(onChange).toHaveBeenCalledWith({ mapStyle: 'heat' })
  })

  it('offers a color scale and reversing for a region map, and drops settings that return to default', () => {
    const onChange = vi.fn()
    render(<MapControls spec={spec({ chart: 'map', x: 'state', options: { mapScale: 'log' } })} onChange={onChange} />)
    const select = screen.getByLabelText('Color scale') as HTMLSelectElement
    expect(select.value).toBe('log')
    fireEvent.change(select, { target: { value: 'linear' } })
    expect(onChange).toHaveBeenLastCalledWith(undefined)
    fireEvent.click(screen.getByLabelText('Reverse colors'))
    expect(onChange).toHaveBeenLastCalledWith({ mapScale: 'log', mapReverse: true })
    expect(screen.queryByLabelText('Draw locations as')).toBeNull()
  })
})

describe('OverlayControls', () => {
  const date = column('order_date', 'temporal')

  it('has nothing to offer a pie chart', () => {
    expect(hasOverlayControls(spec({ chart: 'pie' }), undefined)).toBe(false)
    expect(hasOverlayControls(spec({ chart: 'bar' }), undefined)).toBe(true)
  })

  it('offers a trend line and a forecast on a line chart over dates', () => {
    const onChange = vi.fn()
    render(<OverlayControls spec={spec({ chart: 'line', x: 'order_date' })} xCol={date} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Trend line'))
    expect(onChange).toHaveBeenLastCalledWith({ trend: true })
    fireEvent.click(screen.getByLabelText('Forecast'))
    expect(onChange).toHaveBeenLastCalledWith({ forecast: true })
  })

  it('offers neither on a bar chart, only reference lines', () => {
    render(<OverlayControls spec={spec({ chart: 'bar' })} xCol={undefined} onChange={() => undefined} />)
    expect(screen.queryByLabelText('Trend line')).toBeNull()
    expect(screen.queryByLabelText('Forecast')).toBeNull()
    expect(screen.getByLabelText('Average')).toBeTruthy()
  })

  it('adds and removes average and median lines, keeping the others', () => {
    const onChange = vi.fn()
    const { rerender } = render(<OverlayControls spec={spec({ chart: 'bar' })} xCol={undefined} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Average'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: [{ kind: 'average' }] })
    rerender(<OverlayControls spec={spec({ chart: 'bar', refLines: [{ kind: 'average' }, { kind: 'median' }] })} xCol={undefined} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Average'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: [{ kind: 'median' }] })
    fireEvent.click(screen.getByLabelText('Median'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: [{ kind: 'average' }] })
  })

  it('clears the lines when the last one is switched off', () => {
    const onChange = vi.fn()
    render(<OverlayControls spec={spec({ chart: 'bar', refLines: [{ kind: 'median' }] })} xCol={undefined} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Median'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: undefined })
  })

  it('takes a constant level typed as text, ignoring half-typed numbers', () => {
    const onChange = vi.fn()
    render(<OverlayControls spec={spec({ chart: 'bar' })} xCol={undefined} onChange={onChange} />)
    const box = screen.getByLabelText('Constant line value')
    fireEvent.change(box, { target: { value: '-' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: '12.5' } })
    expect(onChange).toHaveBeenLastCalledWith({ refLines: [{ kind: 'constant', value: 12.5 }] })
  })

  it('ticking Constant with nothing typed starts at zero, and unticking removes it', () => {
    const onChange = vi.fn()
    const { rerender } = render(<OverlayControls spec={spec({ chart: 'bar' })} xCol={undefined} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Constant'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: [{ kind: 'constant', value: 0 }] })
    rerender(<OverlayControls spec={spec({ chart: 'bar', refLines: [{ kind: 'constant', value: 0 }] })} xCol={undefined} onChange={onChange} />)
    fireEvent.click(screen.getByLabelText('Constant'))
    expect(onChange).toHaveBeenLastCalledWith({ refLines: undefined })
  })
})

const event = (extra: Partial<ImportEvent> = {}): ImportEvent => ({ op: 'op1', file: 'big.csv', index: 1, count: 1, phase: 'reading', fraction: 0.5, rows: 2000, elapsedMs: 3000, ...extra })

/** Renders the sidebar panel the way App does, with the hook feeding it. */
function Harness({ busy }: { busy: boolean }): React.JSX.Element {
  const state = useImportProgress(busy)
  return (
    <>
      <button id="open-data">Open data…</button>
      <ImportProgress state={state} />
    </>
  )
}

describe('ImportProgress', () => {
  function setup() {
    let push: (e: ImportEvent) => void = () => undefined
    const api = installSightline({
      onImportProgress: vi.fn((cb: (e: ImportEvent) => void) => {
        push = cb
        return () => undefined
      })
    })
    return { api, push: (e: ImportEvent) => act(() => push(e)) }
  }

  it('shows nothing for a file that opens at once', () => {
    vi.useFakeTimers()
    try {
      const { push } = setup()
      const { container } = render(<Harness busy />)
      push(event())
      act(() => void vi.advanceTimersByTime(300))
      expect(container.querySelector('.import-progress')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a progress bar with a percentage once loading takes a while, and can cancel', () => {
    vi.useFakeTimers()
    try {
      const { api, push } = setup()
      render(<Harness busy />)
      push(event())
      act(() => void vi.advanceTimersByTime(450))
      const bar = screen.getByRole('progressbar')
      expect(bar.getAttribute('aria-valuenow')).toBe('50')
      expect(screen.getByText('big.csv')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(api.cancelImport).toHaveBeenCalledWith('op1')
      expect(screen.getByRole('button', { name: 'Canceling…' }).hasAttribute('disabled')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows an indeterminate bar while DuckDB cannot say how far it is, and the position among several files', () => {
    vi.useFakeTimers()
    try {
      const { push } = setup()
      render(<Harness busy />)
      push(event({ fraction: null, index: 2, count: 5 }))
      act(() => void vi.advanceTimersByTime(450))
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBeNull()
      expect(screen.getByText('big.csv (2 of 5)')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never moves the bar backwards within one file', () => {
    vi.useFakeTimers()
    try {
      const { push } = setup()
      render(<Harness busy />)
      push(event({ fraction: 0.6 }))
      push(event({ fraction: 0.4 }))
      act(() => void vi.advanceTimersByTime(450))
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('60')
    } finally {
      vi.useRealTimers()
    }
  })

  it('removes the panel when loading ends', () => {
    vi.useFakeTimers()
    try {
      const { push } = setup()
      const { rerender, container } = render(<Harness busy />)
      push(event())
      act(() => void vi.advanceTimersByTime(450))
      expect(container.querySelector('.import-progress')).toBeTruthy()
      rerender(<Harness busy={false} />)
      expect(container.querySelector('.import-progress')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
