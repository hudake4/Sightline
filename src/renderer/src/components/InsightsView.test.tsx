// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CleaningStep, StepStatus } from '../../../shared/cleaning'
import type { Filter, Insight, InsightReport } from '../../../shared/types'
import { column, dataset } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'
import { describeFilter, FilterBar } from './FilterBar'
import { InsightsView } from './InsightsView'

const finding = (id: string, extra: Partial<Insight> = {}): Insight => ({ id, severity: 'notable', category: 'outlier', title: `Finding ${id}`, detail: `Detail ${id}`, ...extra })
const report = (insights: Insight[], extra: Partial<InsightReport> = {}): InsightReport => ({ insights, notes: [], rows: 1200, columns: 5, ms: 42, ...extra })

const baseProps = { steps: [] as CleaningStep[], status: [] as StepStatus[], busy: false, onOpen: () => undefined, onCleaning: async () => null }

describe('InsightsView', () => {
  it('shows a busy placeholder that names the dataset while it looks for patterns', () => {
    installSightline({ insights: vi.fn(() => new Promise<InsightReport>(() => undefined)) })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    expect(screen.getByRole('status').textContent).toBe('Looking for patterns in sales.csv…')
  })

  it('lists the findings with how many there are and what they came from', async () => {
    installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a'), finding('b', { severity: 'warning', category: 'quality' })])) })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    expect(await screen.findByText(/2 findings from 1,200 rows and 5 fields/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Finding a' })).toBeTruthy()
    expect(screen.getByText('Analysed in 42 ms.')).toBeTruthy()
  })

  it('says what stands out and offers Explore when there is nothing', async () => {
    installSightline({ insights: vi.fn().mockResolvedValue(report([])) })
    const onExplore = vi.fn()
    render(<InsightsView dataset={dataset()} {...baseProps} onExplore={onExplore} />)
    expect(await screen.findByRole('heading', { name: 'Nothing stands out' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Explore' }))
    expect(onExplore).toHaveBeenCalledTimes(1)
  })

  it('shows why the analysis failed', async () => {
    installSightline({ insights: vi.fn().mockRejectedValue(new Error('no memory')) })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    expect((await screen.findByRole('alert')).textContent).toBe('no memory')
  })

  // REQ-INS-009 Inspect a finding
  describe('inspecting a finding', () => {
    it('opens the chart that shows it', async () => {
      const chart = { chart: 'histogram' as const, x: 'revenue' }
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a', { chart })])) })
      const onOpen = vi.fn()
      render(<InsightsView dataset={dataset()} {...baseProps} onOpen={onOpen} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Open chart' }))
      expect(onOpen).toHaveBeenCalledWith(chart)
    })

    it('offers no chart button for a finding without one', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      render(<InsightsView dataset={dataset()} {...baseProps} />)
      await screen.findByRole('heading', { name: 'Finding a' })
      expect(screen.queryByRole('button', { name: 'Open chart' })).toBeNull()
    })
  })

  it('filters by importance and by type, and can show everything again', async () => {
    const list = [finding('a', { severity: 'warning', category: 'quality' }), finding('b', { severity: 'notable', category: 'outlier' }), finding('c', { severity: 'info', category: 'trend' })]
    installSightline({ insights: vi.fn().mockResolvedValue(report(list)) })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    await screen.findByRole('heading', { name: 'Finding a' })
    fireEvent.click(screen.getByRole('button', { name: /^Notable 1/ }))
    expect(screen.queryByRole('heading', { name: 'Finding a' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'Finding b' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^All 3/ }))
    fireEvent.change(screen.getByLabelText('Filter by type'), { target: { value: 'trend' } })
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Finding c'])
    fireEvent.click(screen.getByRole('button', { name: /^Needs attention 1/ }))
    expect(screen.getByRole('heading', { name: 'No findings match these filters' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all findings' }))
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBe(3)
  })

  it('opens the details of important findings and folds the minor ones, and toggles each', async () => {
    const facts = [{ label: 'Share', value: '4%' }]
    installSightline({
      insights: vi.fn().mockResolvedValue(report([finding('a', { severity: 'warning', facts, examples: ['x1'], advice: 'Check the source' }), finding('b', { severity: 'info', facts })]))
    })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    await screen.findByRole('heading', { name: 'Finding a' })
    expect(screen.getByText('Check the source')).toBeTruthy()
    expect(screen.getByText('x1')).toBeTruthy()
    const toggles = screen.getAllByRole('button', { name: /details$/ })
    expect(toggles.map((t) => t.textContent)).toEqual(['Hide details', 'Show details'])
    fireEvent.click(toggles[1])
    expect(screen.getAllByText('Share').length).toBe(2)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('Check the source')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('Check the source')).toBeTruthy()
  })

  it('lists the limits of the analysis', async () => {
    installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')], { notes: ['Skipped 2 text fields with too many values.'] })) })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    expect((await screen.findByText(/About this analysis \(1 note\)/)).closest('details')?.textContent).toContain('Skipped 2 text fields')
  })

  it('saves the findings shown as a CSV file named after the dataset', async () => {
    const api = installSightline({
      insights: vi.fn().mockResolvedValue(report([finding('a')])),
      exportTable: vi.fn().mockResolvedValue({ status: 'saved', file: 'C:\\out\\f.csv', rows: 1, notes: [] })
    })
    render(<InsightsView dataset={dataset()} {...baseProps} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))
    await screen.findByText('Saved 1 row to C:\\out\\f.csv')
    expect(api.exportTable).toHaveBeenCalledWith(expect.objectContaining({ rows: [expect.any(Array)] }), 'csv', 'Findings - sales')
  })

  it('looks the findings up again when the data was replaced', async () => {
    const api = installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
    const ds = dataset()
    const { rerender } = render(<InsightsView dataset={ds} {...baseProps} revision={0} />)
    await screen.findByRole('heading', { name: 'Finding a' })
    rerender(<InsightsView dataset={ds} {...baseProps} revision={1} />)
    await waitFor(() => expect(api.insights).toHaveBeenCalledTimes(2))
  })

  describe('one-click fixes', () => {
    const fix = { label: 'Remove duplicate rows…', step: { kind: 'removeDuplicates' as const } }
    const preview = { ok: true as const, rowsBefore: 100, rowsAfter: 90, cellsChanged: 0, examples: [{ before: 'row 1', after: '(removed)', rows: 2 }], warnings: [] }

    it('previews what the step would do, then applies it and lists it among the cleaning steps', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const api = installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a', { fixes: [fix] })])), previewCleaning: vi.fn().mockResolvedValue(preview) })
        const onCleaning = vi.fn().mockResolvedValue(null)
        render(<InsightsView dataset={dataset()} {...baseProps} onCleaning={onCleaning} />)
        fireEvent.click(await screen.findByRole('button', { name: /Remove duplicate rows…: Finding a/ }))
        const dialog = screen.getByRole('dialog')
        expect(within(dialog).getByText('Remove duplicate rows')).toBeTruthy()
        await act(async () => void (await vi.advanceTimersByTimeAsync(300)))
        expect(api.previewCleaning).toHaveBeenCalledWith('ds1', { kind: 'removeDuplicates' }, expect.stringMatching(/^cleaning-/))
        expect(await within(dialog).findByText('Rows that would be removed')).toBeTruthy()
        fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }))
        await waitFor(() => expect(onCleaning).toHaveBeenCalledTimes(1))
        expect(onCleaning.mock.calls[0][0]).toEqual([expect.objectContaining({ kind: 'removeDuplicates', id: expect.any(String) })])
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not offer fixes while data is loading', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a', { fixes: [fix] })])) })
      render(<InsightsView dataset={dataset()} {...baseProps} busy />)
      expect((await screen.findByRole('button', { name: /Remove duplicate rows…/ }) as HTMLButtonElement).disabled).toBe(true)
    })
  })

  describe('cleaning steps', () => {
    const steps: CleaningStep[] = [
      { id: 's1', kind: 'removeDuplicates' },
      { id: 's2', kind: 'dropMissing', column: 'region', enabled: false }
    ]
    const status: StepStatus[] = [
      { id: 's1', state: 'applied', rowsBefore: 100, rowsAfter: 90, cellsChanged: 0 },
      { id: 's2', state: 'off', rowsBefore: 90, rowsAfter: 90, cellsChanged: 0 }
    ]
    const withSteps = (extra: Partial<React.ComponentProps<typeof InsightsView>> = {}): React.JSX.Element => <InsightsView dataset={dataset({ rowCount: 90 })} {...baseProps} steps={steps} status={status} {...extra} />

    it('lists each step with what it did, and says the file on disk is never changed', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      render(withSteps())
      const list = await screen.findByRole('region', { name: 'Cleaning steps (2)' })
      expect(within(list).getByText('Remove duplicate rows')).toBeTruthy()
      expect(within(list).getByText('10 rows removed')).toBeTruthy()
      expect(within(list).getAllByText('Off').length).toBeGreaterThan(0)
      expect(within(list).getByText('90 of 100 rows · the file on disk is never changed')).toBeTruthy()
    })

    it('switches a step off and on, and removes one, applying the whole list again', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      const onCleaning = vi.fn().mockResolvedValue(null)
      render(withSteps({ onCleaning }))
      await screen.findByRole('region', { name: 'Cleaning steps (2)' })
      fireEvent.click(screen.getByRole('switch', { name: 'Remove duplicate rows' }))
      await waitFor(() => expect(onCleaning).toHaveBeenCalledTimes(1))
      expect(onCleaning.mock.calls[0][0][0]).toMatchObject({ id: 's1', enabled: false })
      fireEvent.click(screen.getByRole('switch', { name: 'Drop rows where region is empty' }))
      await waitFor(() => expect(onCleaning).toHaveBeenCalledTimes(2))
      expect(onCleaning.mock.calls[1][0][1]).toMatchObject({ id: 's2', enabled: true })
      fireEvent.click(screen.getByRole('button', { name: 'Remove step: Remove duplicate rows' }))
      await waitFor(() => expect(onCleaning).toHaveBeenCalledTimes(3))
      expect(onCleaning.mock.calls[2][0].map((s: CleaningStep) => s.id)).toEqual(['s2'])
    })

    it('shows why a step could not be applied', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      const failed: StepStatus[] = [{ id: 's1', state: 'failed', error: 'column is gone', rowsBefore: 0, rowsAfter: 0, cellsChanged: 0 }]
      render(<InsightsView dataset={dataset()} {...baseProps} steps={[steps[0]]} status={failed} />)
      expect(await screen.findByText('Could not apply')).toBeTruthy()
      expect(screen.getByText(/Could not apply: column is gone/)).toBeTruthy()
    })

    it('shows the reason when a change is refused', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      render(withSteps({ onCleaning: vi.fn().mockResolvedValue('A calculated field would stop working.') }))
      fireEvent.click(await screen.findByRole('switch', { name: 'Remove duplicate rows' }))
      expect((await screen.findByRole('alert')).textContent).toBe('A calculated field would stop working.')
    })

    it('keeps the controls off while another change is running', async () => {
      installSightline({ insights: vi.fn().mockResolvedValue(report([finding('a')])) })
      render(withSteps({ busy: true }))
      expect((await screen.findByRole('switch', { name: 'Remove duplicate rows' }) as HTMLButtonElement).disabled).toBe(true)
    })
  })
})

describe('describeFilter', () => {
  it('writes a value filter in words, shortening long lists', () => {
    expect(describeFilter({ field: 'region', op: 'in', values: ['West'] })).toBe('region: West')
    expect(describeFilter({ field: 'region', op: 'in', values: ['A', 'B'] })).toBe('region: A, B')
    expect(describeFilter({ field: 'region', op: 'in', values: ['A', 'B', 'C', 'D'] })).toBe('region: A, B +2')
  })

  it('reads a filter on a numeric code as its labels', () => {
    expect(describeFilter({ field: 'Region #', op: 'in', values: ['2'] }, [column('Region #', 'numeric', { coded: { source: 'Region', labels: ['East', 'West'] } })])).toBe('Region #: West')
  })

  it('writes a range from both ends, or one', () => {
    expect(describeFilter({ field: 'revenue', op: 'range', min: 10, max: 2000 })).toBe('revenue: 10 to 2,000')
    expect(describeFilter({ field: 'revenue', op: 'range', min: 10 })).toBe('revenue ≥ 10')
    expect(describeFilter({ field: 'revenue', op: 'range', max: 5 })).toBe('revenue ≤ 5')
    expect(describeFilter({ field: 'order_date', op: 'range', min: '2024-01-01', max: '2024-06-30' })).toBe('order_date: 2024-01-01 to 2024-06-30')
  })
})

describe('FilterBar', () => {
  const ds = dataset({ columns: [column('region'), column('revenue', 'numeric'), column('order_date', 'temporal')] })

  it('shows the current filters as chips that can be removed, and cleared all at once', () => {
    installSightline()
    const onChange = vi.fn()
    const filters: Filter[] = [
      { field: 'region', op: 'in', values: ['West'] },
      { field: 'revenue', op: 'range', min: 1 }
    ]
    render(<FilterBar dataset={ds} filters={filters} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter on region' }))
    expect(onChange).toHaveBeenLastCalledWith([filters[1]])
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('has no Clear all without filters', () => {
    installSightline()
    render(<FilterBar dataset={ds} filters={[]} onChange={() => undefined} />)
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull()
  })

  it('adds a value filter by picking from the values the data has', async () => {
    const api = installSightline({ distinctValues: vi.fn().mockResolvedValue(['East', 'West']) })
    const onChange = vi.fn()
    render(<FilterBar dataset={ds} filters={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    const dialog = screen.getByRole('dialog', { name: 'Add filter' })
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox'))
    await within(dialog).findByText('West')
    expect(api.distinctValues).toHaveBeenCalledWith('ds1', 'region', 200)
    const apply = within(dialog).getByRole('button', { name: 'Apply' }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)
    fireEvent.click(within(dialog).getByLabelText('West'))
    fireEvent.click(apply)
    expect(onChange).toHaveBeenCalledWith([{ field: 'region', op: 'in', values: ['West'] }])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('searches the values', async () => {
    installSightline({ distinctValues: vi.fn().mockResolvedValue(['East', 'West']) })
    render(<FilterBar dataset={ds} filters={[]} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    await screen.findByText('West')
    fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'ea' } })
    expect(screen.queryByText('West')).toBeNull()
    expect(screen.getByText('East')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search values'), { target: { value: 'zzz' } })
    expect(screen.getByText('No values')).toBeTruthy()
  })

  it('adds a range filter for a number or a date', () => {
    installSightline()
    const onChange = vi.fn()
    render(<FilterBar dataset={ds} filters={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'revenue' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '100' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onChange).toHaveBeenLastCalledWith([{ field: 'revenue', op: 'range', min: 100, max: undefined }])
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'order_date' } })
    expect((screen.getByLabelText('From') as HTMLInputElement).type).toBe('date')
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2024-06-30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onChange).toHaveBeenLastCalledWith([{ field: 'order_date', op: 'range', min: undefined, max: '2024-06-30' }])
  })

  it('replaces an existing filter on the same field', () => {
    installSightline()
    const onChange = vi.fn()
    render(<FilterBar dataset={ds} filters={[{ field: 'revenue', op: 'range', min: 1 }]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'revenue' } })
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onChange).toHaveBeenLastCalledWith([{ field: 'revenue', op: 'range', min: 5, max: undefined }])
  })

  it('picks from the labels of a numeric code, sending the number', () => {
    installSightline()
    const onChange = vi.fn()
    const coded = dataset({ columns: [column('Region #', 'numeric', { coded: { source: 'Region', labels: ['East', 'West'] } })] })
    render(<FilterBar dataset={coded} filters={[]} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    fireEvent.click(screen.getByLabelText('West'))
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onChange).toHaveBeenCalledWith([{ field: 'Region #', op: 'in', values: ['2'] }])
  })

  it('closes with Cancel, with Escape (focus back on its button) and with a click elsewhere', () => {
    installSightline()
    render(<FilterBar dataset={ds} filters={[]} onChange={() => undefined} />)
    const add = screen.getByRole('button', { name: '+ Add filter' })
    fireEvent.click(add)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(add)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(add)
    fireEvent.click(add)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
