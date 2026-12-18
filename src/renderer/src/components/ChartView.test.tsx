// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChartResult } from '../../../shared/types'
import { SUPERSEDED_MARKER } from '../../../shared/queryChannel'
import { CHROME, initAppearance, setAppearance } from '../lib/theme'
import { dataset, spec } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'

// ECharts draws on a canvas, which happy-dom does not have. A stand-in records how the chart is driven.
const fake = vi.hoisted(() => {
  const handlers: Record<string, (p: unknown) => void> = {}
  const inst = {
    on: vi.fn((name: string, cb: (p: unknown) => void) => void (handlers[name] = cb)),
    setOption: vi.fn(),
    resize: vi.fn(),
    clear: vi.fn(),
    dispose: vi.fn(),
    getOption: vi.fn(() => ({ xAxis: [{ data: ['a', 'b'] }], yAxis: [{ data: ['r1', 'r2'] }] })),
    getDataURL: vi.fn((o: unknown) => `data:image/png;base64,${JSON.stringify(o)}`)
  }
  return { inst, handlers, init: vi.fn(() => inst) }
})
vi.mock('echarts', () => ({ init: fake.init, getInstanceByDom: () => undefined }))

const { ChartView } = await import('./ChartView')

const rows = (n: number): ChartResult => ({ rows: Array.from({ length: n }, (_, i) => ({ x: `r${i}`, y: i + 1 })), truncated: false, matched: 100 })

beforeEach(() => {
  vi.clearAllMocks()
  for (const k of Object.keys(fake.handlers)) delete fake.handlers[k]
  initAppearance()
})
afterEach(() => vi.restoreAllMocks())

const barSpec = spec({ chart: 'bar', x: 'region', y: 'revenue' })

describe('ChartView', () => {
  it('asks for the chart on its own channel, draws the result and describes it for screen readers', async () => {
    const api = installSightline({ chart: vi.fn().mockResolvedValue(rows(3)) })
    render(<ChartView spec={barSpec} dataset={dataset()} />)
    await waitFor(() => expect(fake.inst.setOption).toHaveBeenCalled())
    expect(api.chart).toHaveBeenCalledTimes(1)
    expect(api.chart.mock.calls[0][0]).toEqual(barSpec)
    expect(api.chart.mock.calls[0][1]).toMatch(/^chart-\d+$/)
    const img = screen.getByRole('img')
    expect(img.getAttribute('aria-label')).toBeTruthy()
    expect(img.getAttribute('aria-label')).not.toContain('Not drawn')
  })

  it('shows a skeleton and a busy indicator while the first answer is on its way', async () => {
    let answer: (r: ChartResult) => void = () => undefined
    installSightline({ chart: vi.fn(() => new Promise<ChartResult>((r) => (answer = r))) })
    const { container } = render(<ChartView spec={barSpec} dataset={dataset()} />)
    expect(container.querySelector('.chart-skeleton')).toBeTruthy()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeTruthy()
    await act(async () => answer(rows(2)))
    expect(container.querySelector('.chart-skeleton')).toBeNull()
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull()
  })

  it('reports the result to its owner', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
    const onResult = vi.fn()
    render(<ChartView spec={barSpec} dataset={dataset()} onResult={onResult} />)
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ matched: 100 })))
  })

  it('does not query, and says what to choose, while a field the chart needs is missing', () => {
    const api = installSightline()
    render(<ChartView spec={spec({ chart: 'scatter', x: 'revenue' })} dataset={dataset()} />)
    expect(api.chart).not.toHaveBeenCalled()
    expect(screen.getByText('Choose numeric fields for X and Y.')).toBeTruthy()
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Not drawn yet: Choose numeric fields for X and Y.')
  })

  it('cancels the running query when the chart goes away', async () => {
    const api = installSightline({ chart: vi.fn().mockResolvedValue(rows(1)) })
    const { unmount } = render(<ChartView spec={barSpec} dataset={dataset()} />)
    const channel = api.chart.mock.calls[0][1]
    unmount()
    expect(api.cancelQueries).toHaveBeenCalledWith(channel)
    expect(fake.inst.dispose).toHaveBeenCalled()
  })

  it('runs a new query when the spec changes, and not when only cosmetic settings do', async () => {
    const api = installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
    const ds = dataset() // the same object each time, as the app passes it: a new columns array would re-run the query
    const { rerender } = render(<ChartView spec={barSpec} dataset={ds} />)
    await waitFor(() => expect(api.chart).toHaveBeenCalledTimes(1))
    rerender(<ChartView spec={{ ...barSpec, opacity: 0.4, refLines: [{ kind: 'constant', value: 3 }] }} dataset={ds} />)
    expect(api.chart).toHaveBeenCalledTimes(1)
    rerender(<ChartView spec={{ ...barSpec, agg: 'avg' }} dataset={ds} />)
    await waitFor(() => expect(api.chart).toHaveBeenCalledTimes(2))
  })

  it('says so when no rows match, and offers to clear the filters', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(0)) })
    const onClear = vi.fn()
    const filtered = { ...barSpec, filters: [{ field: 'region', op: 'in' as const, values: ['Nowhere'] }] }
    render(<ChartView spec={filtered} dataset={dataset()} onClearFilters={onClear} />)
    expect(await screen.findByText('No rows match the current filters.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('does not offer to clear filters when there are none', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(0)) })
    render(<ChartView spec={barSpec} dataset={dataset()} onClearFilters={() => undefined} />)
    expect(await screen.findByText('The chart has no data to draw.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull()
  })

  it('shows a failed query as an alert with the IPC wrapper removed', async () => {
    installSightline({ chart: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'chart': Error: Column not found")) })
    const onResult = vi.fn()
    render(<ChartView spec={barSpec} dataset={dataset()} onResult={onResult} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Column not found')
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Not drawn: Column not found')
    expect(onResult).toHaveBeenLastCalledWith(null)
  })

  it('treats a request replaced by a newer one as out of date, not as an error', async () => {
    installSightline({ chart: vi.fn().mockRejectedValue(new Error(`Error invoking remote method 'chart': ${SUPERSEDED_MARKER}`)) })
    render(<ChartView spec={barSpec} dataset={dataset()} />)
    await act(async () => void (await Promise.resolve()))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reports a chart that cannot be drawn like a failed query, so the card stays usable', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
    fake.inst.setOption.mockImplementationOnce(() => {
      throw new Error('bad option')
    })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<ChartView spec={barSpec} dataset={dataset()} />)
    expect((await screen.findByRole('alert')).textContent).toContain('This chart couldn’t be drawn: bad option')
    expect(fake.inst.clear).toHaveBeenCalled()
  })

  it('shows the same data as a table, captioned with the chart title', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(3)) })
    render(<ChartView spec={barSpec} dataset={dataset()} view="table" title="Revenue by region" />)
    const region = await screen.findByRole('region', { name: 'Revenue by region: data table' })
    expect(region.getAttribute('tabindex')).toBe('0')
    expect(screen.getByRole('table').querySelector('caption')?.textContent).toBe('Revenue by region')
    expect(screen.getAllByRole('row').length).toBe(4) // header and three rows
    expect(fake.init).not.toHaveBeenCalled()
  })

  it('draws only the first 500 rows of a table', async () => {
    installSightline({ chart: vi.fn().mockResolvedValue(rows(600)) })
    render(<ChartView spec={barSpec} dataset={dataset()} view="table" />)
    await screen.findByRole('table')
    expect(screen.getAllByRole('row').length).toBe(501)
  })

  it('applies a height the user dragged the chart to', () => {
    installSightline()
    const { container } = render(<ChartView spec={barSpec} dataset={dataset()} height={420} />)
    const wrap = container.querySelector('.chart-wrap') as HTMLElement
    expect(wrap.style.height).toBe('420px')
    expect(wrap.style.minHeight).toBe('420px')
  })

  // REQ-OUT-016 Chart picture
  describe('chart picture (PNG)', () => {
    it('offers a PNG of the chart through its handle, at twice the pixel density on the light surface', async () => {
      installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
      const handle: React.MutableRefObject<{ png(): string | null } | null> = { current: null }
      render(<ChartView spec={barSpec} dataset={dataset()} handle={handle} />)
      await waitFor(() => expect(handle.current).not.toBeNull())
      const png = handle.current!.png()
      expect(png).toMatch(/^data:image\/png/)
      expect(fake.inst.getDataURL).toHaveBeenCalledWith({ type: 'png', pixelRatio: 2, backgroundColor: CHROME.light.surface })
    })

    it('uses the dark surface in dark mode', async () => {
      installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
      setAppearance({ mode: 'dark' })
      const handle: React.MutableRefObject<{ png(): string | null } | null> = { current: null }
      render(<ChartView spec={barSpec} dataset={dataset()} handle={handle} />)
      await waitFor(() => expect(handle.current).not.toBeNull())
      handle.current!.png()
      expect(fake.inst.getDataURL).toHaveBeenCalledWith(expect.objectContaining({ backgroundColor: CHROME.dark.surface }))
    })

    it('always draws a picture for paper on the light surface', async () => {
      installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
      setAppearance({ mode: 'dark' })
      const handle: React.MutableRefObject<{ png(): string | null } | null> = { current: null }
      render(<ChartView spec={barSpec} dataset={dataset()} handle={handle} paper />)
      await waitFor(() => expect(handle.current).not.toBeNull())
      handle.current!.png()
      expect(fake.inst.getDataURL).toHaveBeenCalledWith(expect.objectContaining({ backgroundColor: CHROME.light.surface }))
    })

    it('has no picture to give once the chart is gone', async () => {
      installSightline({ chart: vi.fn().mockResolvedValue(rows(2)) })
      const handle: React.MutableRefObject<{ png(): string | null } | null> = { current: null }
      const { unmount } = render(<ChartView spec={barSpec} dataset={dataset()} handle={handle} />)
      await waitFor(() => expect(handle.current).not.toBeNull())
      unmount()
      expect(handle.current).toBeNull()
    })

    it('has no handle in table view, which has no canvas to save', () => {
      installSightline()
      const handle: React.MutableRefObject<{ png(): string | null } | null> = { current: null }
      render(<ChartView spec={barSpec} dataset={dataset()} handle={handle} view="table" />)
      expect(handle.current).toBeNull()
    })
  })

  describe('clicking a mark', () => {
    async function drawn(s = barSpec) {
      const onPick = vi.fn()
      installSightline({ chart: vi.fn().mockResolvedValue(rows(3)) })
      render(<ChartView spec={s} dataset={dataset()} onPick={onPick} />)
      await waitFor(() => expect(fake.inst.setOption).toHaveBeenCalled())
      return { onPick, click: fake.handlers.click }
    }

    it('picks the category of a bar', async () => {
      const { onPick, click } = await drawn()
      click({ componentType: 'series', seriesType: 'bar', name: 'West', dataIndex: 1 })
      expect(onPick).toHaveBeenCalledWith({ x: 'West', series: undefined })
    })

    it('names the series when the chart is split by color', async () => {
      const { onPick, click } = await drawn({ ...barSpec, color: 'category' })
      click({ componentType: 'series', seriesType: 'bar', name: 'West', seriesName: 'Tools', dataIndex: 0 })
      expect(onPick).toHaveBeenCalledWith({ x: 'West', series: 'Tools' })
    })

    it('ignores clicks that are not on a series, and on scatter points', async () => {
      const { onPick, click } = await drawn()
      click({ componentType: 'title', name: 'x' })
      click({ componentType: 'series', seriesType: 'scatter', name: 'x' })
      expect(onPick).not.toHaveBeenCalled()
    })

    it('picks a calendar day', async () => {
      const { onPick, click } = await drawn(spec({ chart: 'calendar', x: 'order_date' }))
      click({ componentType: 'series', seriesType: 'heatmap', value: ['2024-03-05', 12] })
      expect(onPick).toHaveBeenCalledWith({ x: '2024-03-05' })
    })

    it('picks the cell of a heatmap by its column and row labels', async () => {
      const { onPick, click } = await drawn(spec({ chart: 'heatmap', x: 'region', color: 'category' }))
      click({ componentType: 'series', seriesType: 'heatmap', value: [1, 0, 5] })
      expect(onPick).toHaveBeenCalledWith({ x: 'b', series: 'r1' })
    })

    it('does not pick the folded "Other" stage of a truncated funnel', async () => {
      const onPick = vi.fn()
      installSightline({ chart: vi.fn().mockResolvedValue({ ...rows(3), truncated: true }) })
      render(<ChartView spec={spec({ chart: 'funnel', x: 'region' })} dataset={dataset()} onPick={onPick} />)
      await waitFor(() => expect(fake.inst.setOption).toHaveBeenCalled())
      fake.handlers.click({ componentType: 'series', seriesType: 'funnel', name: 'Other' })
      fake.handlers.click({ componentType: 'series', seriesType: 'funnel', name: 'West' })
      expect(onPick).toHaveBeenCalledTimes(1)
      expect(onPick).toHaveBeenCalledWith({ x: 'West', series: undefined })
    })
  })
})
