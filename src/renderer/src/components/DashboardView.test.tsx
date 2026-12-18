// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ChartSpec, DatasetInfo } from '../../../shared/types'
import { joinKey } from '../../../shared/join'
import type { DashItem, Pin } from '../lib/state'
import type { SharedFilters } from '../lib/sharedFilters'
import { dataset, spec } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'
import { DashboardView } from './DashboardView'

// The real chart draws on a canvas. The card around it is what these tests are about, so a stand-in shows what it was given.
const chart = vi.hoisted(() => ({ last: null as null | Record<string, unknown> }))
vi.mock('./ChartView', () => ({
  ChartView: (props: { spec: ChartSpec; view?: string; title?: string; onPick?: (p: { x: string }) => void; highlight?: unknown; paper?: boolean }) => {
    chart.last = props as unknown as Record<string, unknown>
    return (
      <div data-testid="chart" data-view={props.view} data-paper={String(!!props.paper)}>
        {props.title}
        {props.onPick && <button onClick={() => props.onPick?.({ x: 'West' })}>pick West</button>}
      </div>
    )
  }
}))

const pin = (id: string, title: string, extra: Partial<Pin> = {}): Pin => ({ id, title, path: 'C:\\data\\sales.csv', spec: { ...spec({ x: 'region', y: 'revenue' }), datasetId: undefined } as unknown as Pin['spec'], ...extra })

interface HostProps {
  initial?: DashItem[]
  datasets?: DatasetInfo[]
  filters?: SharedFilters
  onExplore?: () => void
  onOpenFiles?: () => void
  onOpenInExplore?: (id: string, spec: Omit<ChartSpec, 'datasetId'>) => void
  onRecreateJoin?: (def: never) => void
  onSharedFilters?: (f: SharedFilters) => void
}

/** Holds the dashboard's list the way the app does, so edits show up on the page. */
function Host({ initial = [], datasets = [dataset()], filters = {}, onExplore, onOpenFiles = () => undefined, onOpenInExplore, onRecreateJoin = () => undefined, onSharedFilters = () => undefined }: HostProps): React.JSX.Element {
  const [items, setItems] = useState<DashItem[]>(initial)
  const [shared, setShared] = useState<SharedFilters>(filters)
  return (
    <>
      <DashboardView
        pins={items}
        datasets={datasets}
        onChange={(update) => setItems((prev) => update(prev))}
        sharedFilters={shared}
        onSharedFilters={(f) => {
          setShared(f)
          onSharedFilters(f)
        }}
        onOpenFiles={onOpenFiles}
        onRecreateJoin={onRecreateJoin as never}
        onExplore={onExplore}
        onOpenInExplore={onOpenInExplore}
      />
      <output data-testid="order">{items.map((i) => i.id).join(',')}</output>
    </>
  )
}
const order = (): string => screen.getByTestId('order').textContent ?? ''

// REQ-DSH-011 Empty state
describe('DashboardView empty state', () => {
  it('explains how to build a dashboard', () => {
    installSightline()
    render(<Host />)
    expect(screen.getByRole('heading', { name: 'Your dashboard is empty' })).toBeTruthy()
    expect(screen.getByText(/Build a chart in Explore and choose “Pin to dashboard”/)).toBeTruthy()
  })

  it('offers the Explore tab when a dataset is open', () => {
    installSightline()
    const onExplore = vi.fn()
    render(<Host onExplore={onExplore} />)
    fireEvent.click(screen.getByRole('button', { name: 'Build a chart in Explore' }))
    expect(onExplore).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Open data…' })).toBeNull()
  })

  it('asks for data first, and offers to open some, when no dataset is open', () => {
    installSightline()
    const onOpenFiles = vi.fn()
    render(<Host onOpenFiles={onOpenFiles} />)
    expect(screen.getByText('Open a dataset first, then build a chart to pin.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Build a chart in Explore' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open data…' }))
    expect(onOpenFiles).toHaveBeenCalledTimes(1)
  })
})

describe('DashboardView cards', () => {
  it('counts the charts and the text blocks', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two'), { id: 't', kind: 'text', style: 'heading', text: 'Intro' }]} />)
    expect(screen.getByText('2 charts · 1 text block')).toBeTruthy()
  })

  it('draws each chart on its dataset with the title of its card', () => {
    installSightline()
    render(<Host initial={[pin('a', 'Revenue by region')]} />)
    expect(screen.getByTestId('chart').textContent).toContain('Revenue by region')
    expect((chart.last?.spec as ChartSpec).datasetId).toBe('ds1')
  })

  it('renames a chart from its title box', () => {
    installSightline()
    render(<Host initial={[pin('a', 'Old')]} />)
    fireEvent.change(screen.getByLabelText('Chart title'), { target: { value: 'New name' } })
    expect((screen.getByLabelText('Chart title') as HTMLInputElement).value).toBe('New name')
  })

  it('adds a heading and a text block after the cards', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add heading' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add text' }))
    expect(screen.getByLabelText('Heading text')).toBeTruthy()
    expect(screen.getByLabelText('Text block')).toBeTruthy()
    expect(order().split(',').length).toBe(3)
  })

  it('edits a text block', () => {
    installSightline()
    render(<Host initial={[{ id: 't', kind: 'text', style: 'text', text: 'hello' }, pin('a', 'One')]} />)
    fireEvent.change(screen.getByLabelText('Text block'), { target: { value: 'hello world' } })
    expect((screen.getByLabelText('Text block') as HTMLTextAreaElement).value).toBe('hello world')
  })

  it('shows the filters a card carries and the dashboard filters it inherits', () => {
    installSightline()
    const own = { ...pin('a', 'One'), spec: { ...pin('a', 'One').spec, filters: [{ field: 'category', op: 'in' as const, values: ['Tools'] }] } }
    const shared: SharedFilters = { 'C:\\data\\sales.csv': [{ field: 'region', op: 'in', values: ['West'] }] }
    render(<Host initial={[own]} filters={shared} />)
    expect(screen.getByText(/Filtered: category: Tools/)).toBeTruthy()
    expect(screen.getByText('Dashboard').parentElement?.textContent).toContain('region: West')
    expect((chart.last?.spec as ChartSpec).filters.map((f) => f.field)).toEqual(['region', 'category'])
  })

  it('says when the card\'s own filter overrides a dashboard filter, and when one is ignored', () => {
    installSightline()
    const own = { ...pin('a', 'One'), spec: { ...pin('a', 'One').spec, filters: [{ field: 'region', op: 'in' as const, values: ['East'] }] } }
    const shared: SharedFilters = {
      'C:\\data\\sales.csv': [
        { field: 'region', op: 'in', values: ['West'] },
        { field: 'gone', op: 'in', values: ['x'] }
      ]
    }
    render(<Host initial={[own]} filters={shared} />)
    expect(screen.getByText('Dashboard filter on region overridden by this chart’s own filter')).toBeTruthy()
    expect(screen.getByText('Dashboard filter on gone ignored: not in this data anymore')).toBeTruthy()
  })

  it('lets a card opt out of the dashboard filters', () => {
    installSightline()
    const shared: SharedFilters = { 'C:\\data\\sales.csv': [{ field: 'region', op: 'in', values: ['West'] }] }
    render(<Host initial={[pin('a', 'One')]} filters={shared} />)
    const use = screen.getByLabelText('Use dashboard filters') as HTMLInputElement
    expect(use.checked).toBe(true)
    fireEvent.click(use)
    expect(screen.getByText('Dashboard filters are off for this chart')).toBeTruthy()
    expect((chart.last?.spec as ChartSpec).filters).toEqual([])
  })

  it('names the lost columns when the data no longer has what a chart used', () => {
    installSightline()
    const stale = { ...pin('a', 'One'), spec: { ...pin('a', 'One').spec, x: 'vanished' } }
    render(<Host initial={[stale]} />)
    expect(screen.getByText('Not in the data anymore').parentElement?.textContent).toContain('"vanished"')
  })

  it('asks for the data of a chart whose file is not open', () => {
    installSightline()
    const onOpenFiles = vi.fn()
    render(<Host initial={[pin('a', 'One', { path: 'C:\\other\\book.xlsx', sheet: 'Q1' })]} datasets={[]} onOpenFiles={onOpenFiles} />)
    expect(screen.getByText('book.xlsx / Q1').tagName).toBe('B')
    fireEvent.click(screen.getByRole('button', { name: 'Open files…' }))
    expect(onOpenFiles).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('chart')).toBeNull()
  })

  it('offers to re-create the join a chart was pinned on', () => {
    installSightline()
    const onRecreateJoin = vi.fn()
    const def = { left: 'C:\\a.csv', right: 'C:\\b.csv', keys: [{ left: 'id', right: 'id' }], type: 'inner' as const }
    render(<Host initial={[pin('a', 'One', { path: joinKey(def) })]} datasets={[]} onRecreateJoin={onRecreateJoin} />)
    fireEvent.click(screen.getByRole('button', { name: 'Re-create join' }))
    expect(onRecreateJoin).toHaveBeenCalledWith(def)
  })

})

describe('DashboardView shared filters', () => {
  it('shows a filter bar for each file with charts, and a card click filters the others when switched on', () => {
    installSightline()
    const onSharedFilters = vi.fn()
    render(<Host initial={[pin('a', 'One')]} onSharedFilters={onSharedFilters} />)
    expect(screen.getByText('Dashboard filters apply to every chart from the same file.')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Click a mark to filter other charts'))
    fireEvent.click(screen.getByRole('button', { name: 'pick West' }))
    expect(onSharedFilters).toHaveBeenCalledWith({ 'C:\\data\\sales.csv': [expect.objectContaining({ field: 'region', op: 'in', values: ['West'] })] })
  })

  it('does nothing on a click by default: the chart is given no pick handler until the switch or the card says otherwise', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    expect(screen.queryByRole('button', { name: 'pick West' })).toBeNull()
  })

  it('highlights the matching marks instead when the card is set to, and clears the highlight', () => {
    installSightline()
    render(<Host initial={[{ ...pin('a', 'One'), click: 'highlight' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'pick West' }))
    expect(screen.getByText('Highlight').parentElement?.textContent).toContain('region: West')
    expect(chart.last?.highlight).toEqual([expect.objectContaining({ field: 'region' })])
    fireEvent.click(screen.getByRole('button', { name: 'Clear highlight' }))
    expect(screen.queryByText('Highlight')).toBeNull()
  })

  it('gives a card that does nothing on click no pick handler', () => {
    installSightline()
    render(<Host initial={[{ ...pin('a', 'One'), click: 'off' }]} />)
    expect(screen.queryByRole('button', { name: 'pick West' })).toBeNull()
  })
})

describe('DashboardView card options', () => {
  const open = (name: string): HTMLElement => {
    fireEvent.click(screen.getByRole('button', { name: `Options for ${name}` }))
    return screen.getByRole('group', { name: `Options for ${name}` })
  }

  it('moves a card earlier and later, and announces it', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two'), pin('c', 'Three')]} />)
    const options = open('Two')
    fireEvent.click(within(options).getByRole('button', { name: 'Move Two earlier' }))
    expect(order()).toBe('b,a,c')
    expect(screen.getByText('Two moved to position 1 of 3')).toBeTruthy()
  })

  it('cannot move the first card earlier or the last later', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two')]} />)
    expect((within(open('One')).getByRole('button', { name: 'Move One earlier' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Options for One' }))
    expect((within(open('Two')).getByRole('button', { name: 'Move Two later' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('moves a card with the arrow keys on its handle', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two')]} />)
    fireEvent.keyDown(screen.getByRole('button', { name: /^Reorder One/ }), { key: 'ArrowRight' })
    expect(order()).toBe('b,a')
  })

  it('changes a card\'s width and height', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    const options = open('One')
    fireEvent.change(within(options).getByLabelText('Width of One'), { target: { value: '12' } })
    expect(document.querySelector('.dash-item')?.getAttribute('data-cols')).toBe('12')
    fireEvent.click(within(screen.getByRole('group', { name: 'Options for One' })).getByRole('button', { name: 'Tall' }))
    expect(document.querySelector('.dash-item')?.className).toContain('h-tall')
  })

  it('shows a card as a table instead of a chart', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    expect(screen.getByTestId('chart').getAttribute('data-view')).toBe('chart')
    const options = open('One')
    fireEvent.click(within(options).getByRole('button', { name: 'Table' }))
    expect(screen.getByTestId('chart').getAttribute('data-view')).toBe('table')
    fireEvent.click(within(screen.getByRole('group', { name: 'Options for One' })).getByRole('button', { name: 'Chart' }))
    expect(screen.getByTestId('chart').getAttribute('data-view')).toBe('chart')
  })

  it('sets what clicking a mark does', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    fireEvent.change(within(open('One')).getByLabelText('What clicking a mark on One does'), { target: { value: 'highlight' } })
    fireEvent.click(screen.getByRole('button', { name: 'pick West' }))
    expect(screen.getByText('Highlight')).toBeTruthy()
  })

  it('opens the chart in Explore with the filters it is drawn with', () => {
    installSightline()
    const onOpenInExplore = vi.fn()
    const shared: SharedFilters = { 'C:\\data\\sales.csv': [{ field: 'region', op: 'in', values: ['West'] }] }
    render(<Host initial={[pin('a', 'One')]} filters={shared} onOpenInExplore={onOpenInExplore} />)
    fireEvent.click(within(open('One')).getByRole('button', { name: 'Open One in Explore' }))
    expect(onOpenInExplore).toHaveBeenCalledWith('ds1', expect.objectContaining({ x: 'region', filters: [expect.objectContaining({ field: 'region' })] }))
    expect(screen.queryByRole('group', { name: 'Options for One' })).toBeNull()
  })

  it('cannot open in Explore a chart whose data is not open', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} datasets={[]} onOpenInExplore={() => undefined} />)
    expect((within(open('One')).getByRole('button', { name: 'Open One in Explore' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('changes a text block\'s style', () => {
    installSightline()
    render(<Host initial={[{ id: 't', kind: 'text', style: 'text', text: 'hi' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Options for text block' }))
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }))
    expect(screen.getByLabelText('Heading text')).toBeTruthy()
  })

  it('removes a card', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two')]} />)
    fireEvent.click(within(open('One')).getByRole('button', { name: 'Remove One' }))
    expect(order()).toBe('b')
  })

  it('closes the options with Escape (focus back on the button) and with a click outside', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One')]} />)
    open('One')
    fireEvent.keyDown(screen.getByRole('group', { name: 'Options for One' }), { key: 'Escape' })
    expect(screen.queryByRole('group', { name: 'Options for One' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Options for One' }))
    open('One')
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('group', { name: 'Options for One' })).toBeNull()
  })

  it('reorders by dragging one card next to another', () => {
    installSightline()
    render(<Host initial={[pin('a', 'One'), pin('b', 'Two')]} />)
    const items = document.querySelectorAll('.dash-item')
    const data = new Map<string, string>()
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: (t: string, v: string) => data.set(t, v), setDragImage: () => undefined }
    fireEvent.dragStart(screen.getByRole('button', { name: /^Reorder One/ }), { dataTransfer })
    fireEvent.dragOver(items[1], { dataTransfer, clientX: 99999, clientY: 99999 })
    fireEvent.drop(items[1], { dataTransfer })
    expect(order()).toBe('b,a')
    expect(screen.getByText('One moved next to Two')).toBeTruthy()
  })
})

describe('DashboardView exports', () => {
  const menu = (item: RegExp): void => {
    fireEvent.click(screen.getByRole('button', { name: /Export/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: item }))
  }

  it('saves a PDF and says where', async () => {
    const api = installSightline({ exportPdf: vi.fn().mockResolvedValue('C:\\out\\dash.pdf') })
    render(<Host initial={[pin('a', 'One')]} />)
    menu(/PDF/)
    await screen.findByText('Saved C:\\out\\dash.pdf')
    expect(api.exportPdf).toHaveBeenCalledWith(expect.stringMatching(/\.pdf$/))
  })

  it('says nothing when the save dialog was closed', async () => {
    const api = installSightline({ exportPdf: vi.fn().mockResolvedValue(null) })
    render(<Host initial={[pin('a', 'One')]} />)
    menu(/PDF/)
    await waitFor(() => expect(api.exportPdf).toHaveBeenCalled())
    expect(screen.queryByText(/^Saved/)).toBeNull()
  })

  it('saves a PNG or an HTML page, reporting notes, failures and thrown errors', async () => {
    const api = installSightline({
      exportDashboard: vi
        .fn()
        .mockResolvedValueOnce({ status: 'saved', file: 'C:\\out\\d.png', bytes: 10, notes: ['2 charts were skipped.'] })
        .mockResolvedValueOnce({ status: 'failed', error: 'disk full' })
        .mockRejectedValueOnce(new Error("Error invoking remote method 'export-dashboard': Error: boom"))
    })
    render(<Host initial={[pin('a', 'One')]} />)
    menu(/PNG/)
    await screen.findByText('Saved C:\\out\\d.png (2 charts were skipped.)')
    expect(api.exportDashboard).toHaveBeenLastCalledWith('png', expect.any(String))
    menu(/HTML/)
    await screen.findByText('Export failed: disk full')
    expect(api.exportDashboard).toHaveBeenLastCalledWith('html', expect.any(String))
    menu(/HTML/)
    await screen.findByText('Export failed: boom')
  })

  it('prepares the page for paper on request of the main process, and puts it back', async () => {
    vi.useFakeTimers()
    try {
      installSightline()
      render(<Host initial={[pin('a', 'One')]} />)
      const host = window as unknown as { __sightlinePrepare: (on: boolean) => Promise<void> }
      let done = false
      act(() => void host.__sightlinePrepare(true).then(() => (done = true)))
      await act(async () => void (await vi.advanceTimersByTimeAsync(1200)))
      expect(done).toBe(true)
      expect(document.querySelector('.dashboard')?.className).toContain('paper')
      expect(screen.getByTestId('chart').getAttribute('data-paper')).toBe('true')
      await act(async () => {
        const back = host.__sightlinePrepare(false)
        await vi.advanceTimersByTimeAsync(1)
        await back
      })
      expect(document.querySelector('.dashboard')?.className).not.toContain('paper')
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers its layout to the PNG and HTML exports, and withdraws it when it goes away', async () => {
    installSightline()
    const { unmount } = render(<Host initial={[pin('a', 'One')]} />)
    const host = window as unknown as { __sightlineSnapshot?: () => Promise<{ items: unknown[] }>; __sightlinePrepare?: unknown }
    expect(typeof host.__sightlineSnapshot).toBe('function')
    unmount()
    expect(host.__sightlineSnapshot).toBeUndefined()
    expect(host.__sightlinePrepare).toBeUndefined()
  })
})
