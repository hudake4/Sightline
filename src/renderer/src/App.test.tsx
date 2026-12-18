// @vitest-environment happy-dom
// The window: tabs, opening data, the launch, workspaces, undo, shortcuts and the dialogs it hosts.
// The tab pages are replaced by small stand-ins that show the props App gives them and call the callbacks App hands over,
// so these tests are about what App does with them (each page has its own tests).
import { act, type RenderResult } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenedWorkspace } from '../../shared/workspace'
import type { ChartSpec, OpenResult } from '../../shared/types'
import { dataset } from './testing/fixtures'
import { installSightline, type MockSightline } from './testing/sightline'

type Props = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const seen = vi.hoisted(() => ({ explore: null as Props | null, dashboard: null as Props | null, insights: null as Props | null, profile: null as Props | null, sql: null as Props | null }))

vi.mock('./components/ExploreView', () => ({
  ExploreView: (p: Props) => {
    seen.explore = p
    return (
      <div>
        <div data-testid="explore">{`${p.dataset.name}|${p.spec.chart}|x=${p.spec.x ?? ''}|y=${p.spec.y ?? ''}|filters=${p.spec.filters.length}|removed=${(p.removed ?? []).join(',')}`}</div>
        <button onClick={() => p.setSpec({ ...p.spec, chart: 'pie' })}>stub: pie chart</button>
        <button onClick={() => p.setSpec({ ...p.spec, filters: [{ field: 'region', op: 'in', values: ['East'] }] })}>stub: filter</button>
        <button onClick={() => p.onPin('Revenue by region', p.spec)}>stub: pin</button>
      </div>
    )
  }
}))
vi.mock('./components/ProfileView', () => ({
  ProfileView: (p: Props) => {
    seen.profile = p
    if (p.dataset.name === 'boom.csv') throw new Error('Profile blew up')
    return (
      <div data-testid="profile">
        {p.dataset.name}
        {p.dataset.columns.map((c: { name: string }) => (
          <button key={c.name} onClick={() => p.onExplore(c)}>{`stub: explore ${c.name}`}</button>
        ))}
      </div>
    )
  }
}))
vi.mock('./components/InsightsView', () => ({
  InsightsView: (p: Props) => {
    seen.insights = p
    return (
      <div>
        <div data-testid="insights">{`${p.dataset.name}|steps=${p.steps.length}|revision=${p.revision}`}</div>
        <button onClick={() => p.onOpen({ chart: 'scatter', x: 'revenue', y: 'order_id' })}>stub: open insight</button>
      </div>
    )
  }
}))
vi.mock('./components/DashboardView', () => ({
  DashboardView: (p: Props) => {
    seen.dashboard = p
    return (
      <div>
        <div data-testid="dashboard">{`pins=${p.pins.length}`}</div>
        <button onClick={p.onOpenFiles}>stub: dashboard open files</button>
      </div>
    )
  }
}))
vi.mock('./components/DataView', () => ({ DataView: (p: Props) => <div data-testid="data">{p.dataset.name}</div> }))
vi.mock('./components/SqlView', () => ({
  INITIAL_SQL: { query: '', result: null },
  SqlView: (p: Props) => {
    seen.sql = p
    return <div data-testid="sql">sql</div>
  }
}))

const sales = dataset()
const returns = dataset({ id: 'ds2', name: 'returns.csv', path: 'C:\\data\\returns.csv', rowCount: 80 })
const opened = (...ds: ReturnType<typeof dataset>[]): OpenResult => ({ datasets: ds, errors: [] })

let current: (RenderResult & { cleanup: () => void }) | null = null
let rtl: typeof import('@testing-library/react')
let api: MockSightline

/** App keeps a flag that it has launched, so every test loads it (and a matching Testing Library) afresh. */
async function boot(setup: (a: MockSightline) => void = () => undefined): Promise<typeof import('@testing-library/react')> {
  vi.resetModules()
  api = installSightline()
  setup(api)
  rtl = await import('@testing-library/react')
  const { App } = await import('./App')
  current = Object.assign(rtl.render(<App />), { cleanup: rtl.cleanup })
  // Let the launch (last session, command-line files) finish.
  await rtl.waitFor(() => expect(api.workspaceStartup).toHaveBeenCalled())
  await act(async () => undefined)
  return rtl
}

/** The sidebar's Open data button (the welcome page has one of the same name). */
const openBtn = (): HTMLElement => document.getElementById('open-data')!
const tab = (name: string): HTMLElement => rtl.screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const selected = (): string => rtl.screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.firstChild?.textContent ?? ''
/** The sidebar button of a dataset (the row also holds Refresh and Close buttons that name it). */
const dsButton = (name: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('.ds-main')].find((b) => b.textContent!.startsWith(name))!
/** Picks a palette entry. Its text starts with its group ("Go to", "Dataset", ...). */
const choose = async (re: RegExp): Promise<void> => {
  rtl.fireEvent.mouseDown(rtl.screen.getAllByRole('option').find((o) => re.test(o.textContent ?? ''))!)
  await act(async () => void (await new Promise((r) => setTimeout(r, 5)))) // the palette closes first and runs the command a moment later
}
async function openSales(...more: ReturnType<typeof dataset>[]): Promise<void> {
  api.openDialog.mockResolvedValueOnce(opened(sales, ...more))
  rtl.fireEvent.click(openBtn())
  await rtl.waitFor(() => expect(selected()).toBe('Profile'))
}
const press = (key: string, init: KeyboardEventInit = {}): void => void rtl.fireEvent.keyDown(window, { key, ctrlKey: true, ...init })

beforeEach(() => {
  localStorage.clear()
  window.confirm = vi.fn().mockReturnValue(true) // happy-dom has none
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  }
})
afterEach(() => {
  current?.cleanup()
  current = null
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const k of Object.keys(seen)) (seen as Record<string, unknown>)[k] = null
})

describe('before any data is open', () => {
  it('shows the welcome page, with the three ways to open data', async () => {
    await boot()
    expect(rtl.screen.getByRole('heading', { name: 'See what’s in your data' })).toBeTruthy()
    expect(rtl.screen.getByRole('tabpanel').getAttribute('aria-label')).toBe('Welcome')
    for (const name of ['Open data…', 'Open from URL…', 'Open database…']) expect(rtl.screen.getAllByRole('button', { name }).length).toBeGreaterThan(0)
    expect(selected()).toBe('')
  })

  it('locks every tab that needs data with aria-disabled and the reason "Open data first", but not the Dashboard (REQ-A11Y-007)', async () => {
    await boot()
    for (const name of ['Data', 'Profile', 'Explore', 'Insights', 'SQL']) {
      const t = tab(name)
      expect(t.getAttribute('aria-disabled'), name).toBe('true')
      expect(t.hasAttribute('disabled'), name).toBe(false) // still reachable, so the reason is read out
      expect(t.title).toBe('Open data first')
      expect(document.getElementById(t.getAttribute('aria-describedby')!)?.textContent).toBe('Open data first')
    }
    expect(tab('Dashboard').getAttribute('aria-disabled')).toBeNull()
  })

  it('does not switch to a locked tab when it is clicked, and the Dashboard works without data', async () => {
    await boot()
    rtl.fireEvent.click(tab('Profile'))
    expect(selected()).toBe('')
    rtl.fireEvent.click(tab('Dashboard'))
    expect(selected()).toBe('Dashboard')
    expect(rtl.screen.getByTestId('dashboard').textContent).toBe('pins=0')
  })

  it('has a single Tab stop in the tab bar: the first usable tab', async () => {
    await boot()
    const stops = rtl.screen.getAllByRole('tab').filter((t) => t.tabIndex === 0)
    expect(stops.map((t) => t.textContent)).toEqual(['Dashboard'])
  })

  it('titles the window "Untitled workspace – Sightline"', async () => {
    await boot()
    expect(document.title).toBe('Untitled workspace – Sightline')
  })

  it('Ctrl+2 does nothing without data; Ctrl+6 goes to the Dashboard', async () => {
    await boot()
    press('2')
    expect(selected()).toBe('')
    press('6')
    expect(selected()).toBe('Dashboard')
  })
})

describe('the launch', () => {
  it('asks for the command-line files and the last session, and is ready for work', async () => {
    await boot()
    expect(api.launchPaths).toHaveBeenCalledTimes(1)
    expect(api.workspaceStartup).toHaveBeenCalledTimes(1)
    expect(api.openPaths).not.toHaveBeenCalled() // no files: nothing to open
  })

  it('opens the files from the command line', async () => {
    await boot((a) => {
      a.launchPaths.mockResolvedValue(['C:\\data\\sales.csv'])
      a.openPaths.mockResolvedValue(opened(sales))
    })
    await rtl.waitFor(() => expect(selected()).toBe('Profile'))
    expect(api.openPaths).toHaveBeenCalledWith(['C:\\data\\sales.csv'])
    expect(rtl.screen.getAllByText('sales.csv').length).toBeGreaterThan(0)
  })

  it('restores the last session first, and adds only the command-line files it does not already hold (REQ-IMP-003)', async () => {
    const session: OpenedWorkspace = {
      file: null,
      restored: true,
      warnings: [],
      workspace: {
        format: 'sightline-workspace',
        version: 1,
        activeTab: 'explore',
        activeDataset: 'w1',
        datasets: [{ id: 'w1', source: { kind: 'file', path: 'C:\\data\\sales.csv' } }],
        pins: []
      },
      entries: [{ id: 'w1', status: 'loaded', dataset: sales }]
    }
    await boot((a) => {
      a.launchPaths.mockResolvedValue(['c:/DATA/sales.csv', 'C:\\data\\new.csv'])
      a.workspaceStartup.mockResolvedValue({ opened: session })
      a.openPaths.mockResolvedValue(opened(returns))
    })
    await rtl.waitFor(() => expect(api.openPaths).toHaveBeenCalled())
    expect(api.openPaths).toHaveBeenCalledWith(['C:\\data\\new.csv'])
    await rtl.waitFor(() => expect(rtl.screen.getAllByText('returns.csv').length).toBeGreaterThan(0))
    expect(rtl.screen.getAllByText('sales.csv').length).toBeGreaterThan(0)
  })

  it('shows a problem with the last session as an error that can be dismissed', async () => {
    await boot((a) => a.workspaceStartup.mockResolvedValue({ opened: null, error: 'The saved session is damaged.' }))
    expect((await rtl.screen.findByRole('alert')).textContent).toContain('The saved session is damaged.')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Dismiss' }))
    expect(rtl.screen.queryByRole('alert')).toBeNull()
  })

  it('autosaves the session shortly after the launch', async () => {
    await boot()
    await rtl.waitFor(() => expect(api.sessionSave).toHaveBeenCalled(), { timeout: 3000 })
  })
})

describe('opening data', () => {
  it('lists the dataset, unlocks the tabs and lands on Profile', async () => {
    await boot()
    await openSales()
    expect(rtl.screen.getByTestId('profile').textContent).toContain('sales.csv')
    expect(rtl.screen.getByText('1,200 rows · 5 cols')).toBeTruthy()
    for (const name of ['Data', 'Profile', 'Explore', 'Insights', 'SQL']) expect(tab(name).getAttribute('aria-disabled'), name).toBeNull()
    expect(rtl.screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('tab-profile')
  })

  it('gives the new dataset a default chart on Explore', async () => {
    await boot()
    await openSales()
    rtl.fireEvent.click(tab('Explore'))
    expect(rtl.screen.getByTestId('explore').textContent).toMatch(/^sales\.csv\|/)
  })

  it('shows the errors of a partly failed open and the warnings as notifications', async () => {
    await boot()
    api.openDialog.mockResolvedValueOnce({ datasets: [dataset({ warnings: ['3 rows had no date.'] })], errors: ['broken.csv: not a table'] })
    rtl.fireEvent.click(openBtn())
    expect((await rtl.screen.findByRole('alert')).textContent).toContain('broken.csv: not a table')
    expect(await rtl.screen.findByText('sales.csv: 3 rows had no date.')).toBeTruthy()
  })

  it('says so when the import was canceled', async () => {
    await boot()
    api.openDialog.mockResolvedValueOnce({ datasets: [], errors: [], canceled: true })
    rtl.fireEvent.click(openBtn())
    expect(await rtl.screen.findByText('Import canceled. Nothing was added.')).toBeTruthy()
  })

  it('Ctrl+O opens the file dialog', async () => {
    await boot()
    press('o')
    await rtl.waitFor(() => expect(api.openDialog).toHaveBeenCalledTimes(1))
  })

  it('refuses a second import while one is running, with a notice', async () => {
    await boot()
    let finish!: (r: OpenResult) => void
    api.openDialog.mockReturnValueOnce(new Promise<OpenResult>((r) => (finish = r)))
    rtl.fireEvent.click(openBtn())
    await rtl.waitFor(() => expect(openBtn()).toHaveProperty('disabled', true))
    press('o')
    expect(await rtl.screen.findByText('Finish or cancel the current import first.')).toBeTruthy()
    expect(api.openDialog).toHaveBeenCalledTimes(1)
    await act(async () => finish(opened(sales)))
    await rtl.waitFor(() => expect(selected()).toBe('Profile'))
  })

  it('opens dropped files by their real path, and shows the drop overlay while a file is dragged over', async () => {
    await boot()
    api.pathForFile.mockImplementation((f: File) => `C:\\drop\\${f.name}`)
    api.openPaths.mockResolvedValue(opened(sales))
    const app = document.querySelector('.app')!
    rtl.fireEvent.dragOver(app, { dataTransfer: { types: ['Files'] } })
    expect(rtl.screen.getByText('Drop files to open')).toBeTruthy()
    rtl.fireEvent.dragLeave(app, { dataTransfer: { types: ['Files'] } })
    expect(rtl.screen.queryByText('Drop files to open')).toBeNull()
    rtl.fireEvent.drop(app, { dataTransfer: { types: ['Files'], files: [new File(['a'], 'sales.csv')] } })
    await rtl.waitFor(() => expect(api.openPaths).toHaveBeenCalledWith(['C:\\drop\\sales.csv']))
  })

  it('ignores a drag that carries no files', async () => {
    await boot()
    const app = document.querySelector('.app')!
    rtl.fireEvent.dragOver(app, { dataTransfer: { types: ['text/plain'] } })
    expect(rtl.screen.queryByText('Drop files to open')).toBeNull()
    rtl.fireEvent.drop(app, { dataTransfer: { types: ['text/plain'], files: [] } })
    expect(api.openPaths).not.toHaveBeenCalled()
  })

  it('hands a workbook with several sheets to the sheet picker, then imports the chosen sheets', async () => {
    await boot()
    const book = {
      path: 'C:\\data\\book.xlsx',
      name: 'book.xlsx',
      sheets: [
        { name: 'Sales', index: 0, hidden: false, rowCount: 10, columnCount: 3, headerRow: 1, preview: [], warnings: [] },
        { name: 'Returns', index: 1, hidden: false, rowCount: 5, columnCount: 3, headerRow: 1, preview: [], warnings: [] }
      ]
    }
    api.openDialog.mockResolvedValueOnce({ datasets: [], errors: [], workbooks: [book] })
    rtl.fireEvent.click(openBtn())
    expect(await rtl.screen.findByRole('dialog')).toBeTruthy()
    api.openSheets.mockResolvedValueOnce(opened(sales))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: /^Open 2 sheets/ }))
    await rtl.waitFor(() => expect(api.openSheets).toHaveBeenCalledWith('C:\\data\\book.xlsx', expect.any(Array)))
    await rtl.waitFor(() => expect(selected()).toBe('Profile'))
  })
})

describe('moving between tabs and datasets', () => {
  it('shows the page of each tab, and Ctrl+1 … Ctrl+6 pick them in order', async () => {
    await boot()
    await openSales()
    const expected = ['data', 'profile', 'explore', 'insights', 'sql', 'dashboard']
    const ids = ['data', 'profile', 'explore', 'insights', 'sql', 'dashboard']
    ids.forEach((id, i) => {
      press(String(i + 1))
      expect(rtl.screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(`tab-${expected[i]}`)
    })
    expect(rtl.screen.getByTestId('dashboard')).toBeTruthy()
    press('4')
    expect(rtl.screen.getByTestId('insights').textContent).toBe('sales.csv|steps=0|revision=0')
    press('5')
    expect(rtl.screen.getByTestId('sql')).toBeTruthy()
    press('1')
    expect(rtl.screen.getByTestId('data').textContent).toBe('sales.csv')
  })

  it('moves between tabs with the arrow keys', async () => {
    await boot()
    await openSales()
    tab('Profile').focus()
    rtl.fireEvent.keyDown(tab('Profile'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tab('Explore'))
  })

  it('shows the active dataset name next to the Dashboard tab', async () => {
    await boot()
    await openSales()
    expect(document.querySelector('.tab-title')?.textContent).toBe('sales.csv')
  })

  it('switches the active dataset from the sidebar and closes datasets, falling back to the last one', async () => {
    await boot()
    await openSales(returns)
    // The last dataset opened is the active one.
    expect(rtl.screen.getByTestId('profile').textContent).toContain('returns.csv')
    rtl.fireEvent.click(dsButton('sales.csv'))
    expect(rtl.screen.getByTestId('profile').textContent).toContain('sales.csv')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Close sales.csv' }))
    await rtl.waitFor(() => expect(api.closeDataset).toHaveBeenCalledWith('ds1'))
    await rtl.waitFor(() => expect(rtl.screen.getByTestId('profile').textContent).toContain('returns.csv'))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Close returns.csv' }))
    await rtl.waitFor(() => expect(rtl.screen.getByRole('heading', { name: 'See what’s in your data' })).toBeTruthy())
    expect(selected()).toBe('')
  })

  it('keeps each dataset\'s Explore chart apart', async () => {
    await boot()
    await openSales(returns)
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    expect(rtl.screen.getByTestId('explore').textContent).toContain('returns.csv|pie')
    rtl.fireEvent.click(dsButton('sales.csv'))
    expect(rtl.screen.getByTestId('explore').textContent).toMatch(/^sales\.csv\|(?!pie)/)
  })
})

describe('Profile to Explore (REQ-PRO-006)', () => {
  it('a numeric column opens as a histogram of that column', async () => {
    await boot()
    await openSales()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: explore revenue' }))
    expect(selected()).toBe('Explore')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|histogram|x=revenue|y=|')
  })

  it('a text column opens as a bar chart counting its values', async () => {
    await boot()
    await openSales()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: explore region' }))
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|bar|x=region|y=|')
    expect(seen.explore!.spec.agg).toBe('count')
  })
})

describe('Insights to Explore (REQ-EXP-017)', () => {
  it('opening an insight replaces the chart and clears the filters', async () => {
    await boot()
    await openSales()
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: filter' }))
    expect(rtl.screen.getByTestId('explore').textContent).toContain('filters=1')
    press('4')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: open insight' }))
    expect(selected()).toBe('Explore')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|scatter|x=revenue|y=order_id|filters=0')
  })

  it('undo brings the earlier chart back', async () => {
    await boot()
    await openSales()
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    press('4')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: open insight' }))
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|scatter|')
    press('z')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|pie|')
  })
})

describe('the dashboard', () => {
  it('pins the chart (without its dataset id) and goes to the Dashboard tab, with a count on the tab', async () => {
    await boot()
    await openSales()
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pin' }))
    expect(selected()).toBe('Dashboard')
    expect(rtl.screen.getByTestId('dashboard').textContent).toBe('pins=1')
    const pin = seen.dashboard!.pins[0]
    expect(pin).toMatchObject({ title: 'Revenue by region', path: 'C:\\data\\sales.csv' })
    expect(pin.spec).not.toHaveProperty('datasetId')
    expect(tab('Dashboard').querySelector('.badge')?.textContent).toBe('1')
  })

  it('"Open in Explore" puts the card\'s chart in place of the dataset\'s chart; undo restores it', async () => {
    await boot()
    await openSales()
    const before = seen.profile && (await openExplore())
    const card: Omit<ChartSpec, 'datasetId'> = { chart: 'area', x: 'region', y: 'revenue', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }
    press('6')
    act(() => seen.dashboard!.onOpenInExplore('ds1', card))
    expect(selected()).toBe('Explore')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|area|x=region|y=revenue|')
    press('z')
    expect(rtl.screen.getByTestId('explore').textContent).toBe(before)
  })

  it('"Open in Explore" for a dataset that is no longer open does nothing', async () => {
    await boot()
    await openSales()
    press('6')
    act(() => seen.dashboard!.onOpenInExplore('gone', { chart: 'area', timeBin: 'month', agg: 'sum', filters: [], limit: 30 }))
    expect(selected()).toBe('Dashboard')
  })

  it('the Dashboard\'s own "open files" button opens the file dialog', async () => {
    await boot()
    rtl.fireEvent.click(tab('Dashboard'))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: dashboard open files' }))
    await rtl.waitFor(() => expect(api.openDialog).toHaveBeenCalled())
  })
})

async function openExplore(): Promise<string> {
  press('3')
  return rtl.screen.getByTestId('explore').textContent ?? ''
}

describe('undo and redo', () => {
  it('start disabled, undo a chart change with Ctrl+Z and redo it with Ctrl+Shift+Z or Ctrl+Y, announcing each step', async () => {
    await boot()
    await openSales()
    expect(rtl.screen.getByRole('button', { name: 'Undo' }).getAttribute('aria-disabled')).toBe('true')
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    expect(rtl.screen.getByRole('button', { name: /^Undo/ }).getAttribute('aria-disabled')).toBe('false')
    press('z')
    expect(rtl.screen.getByTestId('explore').textContent).not.toContain('|pie|')
    expect(rtl.screen.getByText(/^Undid /)).toBeTruthy()
    press('z', { shiftKey: true })
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|pie|')
    press('z')
    press('y')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|pie|')
  })

  it('the buttons undo too, and undo goes back to the Explore tab of the dataset that was changed', async () => {
    await boot()
    await openSales(returns)
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    press('1')
    expect(selected()).toBe('Data')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: /^Undo/ }))
    expect(selected()).toBe('Explore')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('returns.csv')
  })

  it('does nothing while a dialog is open, so a text field keeps its own undo', async () => {
    await boot()
    await openSales()
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    press('/')
    expect(rtl.screen.getByRole('dialog', { name: /Keyboard shortcuts/ })).toBeTruthy()
    press('z')
    expect(rtl.screen.getByRole('button', { name: /^Undo/ }).getAttribute('aria-disabled')).toBe('false')
  })

  it('is paused while data loads', async () => {
    await boot()
    await openSales()
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    let finish!: (r: OpenResult) => void
    api.openDialog.mockReturnValueOnce(new Promise<OpenResult>((r) => (finish = r)))
    press('o')
    await rtl.waitFor(() => expect(rtl.screen.getByRole('button', { name: /^Undo/ }).getAttribute('aria-disabled')).toBe('true'))
    press('z')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|pie|')
    await act(async () => finish({ datasets: [], errors: [] }))
  })
})

describe('keyboard shortcuts and the command palette', () => {
  it('Ctrl+/ shows the shortcuts', async () => {
    await boot()
    press('/')
    expect(rtl.screen.getByRole('dialog', { name: /Keyboard shortcuts/ })).toBeTruthy()
  })

  it('Ctrl+K lists the commands; the dashboard is there without data and the data tabs are not', async () => {
    await boot()
    press('k')
    const box = rtl.screen.getByRole('dialog', { name: 'Command palette' })
    expect(box).toBeTruthy()
    const options = rtl.screen.getAllByRole('option').map((o) => o.textContent ?? '')
    expect(options.some((o) => o.includes('Dashboard'))).toBe(true)
    expect(options.some((o) => o.includes('Profile'))).toBe(false)
    expect(options.some((o) => /Open data files/.test(o))).toBe(true)
    expect(options.some((o) => o.includes('Undo'))).toBe(false)
  })

  it('with data it lists the tabs, the other datasets, Join and Refresh, and running a command closes the palette', async () => {
    await boot()
    await openSales(returns)
    press('k')
    const titles = (): string[] => rtl.screen.getAllByRole('option').map((o) => o.textContent ?? '')
    expect(titles().some((t) => t.includes('Join datasets'))).toBe(true)
    expect(titles().some((t) => t.startsWith('Datasetsales.csv'))).toBe(true) // returns.csv is the active one
    expect(titles().some((t) => t.startsWith('Datasetreturns.csv'))).toBe(false)
    expect(titles().some((t) => t.includes('Refresh returns.csv'))).toBe(true)
    await choose(/^Go toInsights/)
    expect(rtl.screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull()
    expect(selected()).toBe('Insights')
  })

  it('Ctrl+J jumps to a field: the list holds the fields of the open dataset', async () => {
    await boot()
    await openSales()
    press('j')
    const names = rtl.screen.getAllByRole('option').map((o) => o.textContent ?? '')
    for (const field of ['order_date', 'region', 'category', 'revenue', 'order_id']) expect(names.some((n) => n.startsWith('Field' + field)), field).toBe(true)
    await choose(/^Fieldregion/)
    expect(selected()).toBe('Explore')
  })

  it('Ctrl+J without data says there are no fields to jump to', async () => {
    await boot()
    press('j')
    expect(rtl.screen.getByText('Open data first: there are no fields to jump to yet.')).toBeTruthy()
  })

  it('the shortcuts stay out while a dialog is open', async () => {
    await boot()
    await openSales()
    press('/')
    press('1')
    expect(selected()).toBe('Profile')
  })

  it('the palette can open the other dialogs: from URL, database, chart colors and shortcuts', async () => {
    await boot()
    const run = async (title: RegExp): Promise<void> => {
      press('k')
      await choose(title)
    }
    await run(/web address/)
    expect(rtl.screen.getByRole('dialog', { name: 'Open from URL' })).toBeTruthy()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Close' }))
    await run(/database table/)
    expect(rtl.screen.getByRole('dialog', { name: 'Open database' })).toBeTruthy()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Close' }))
    await run(/Chart colors/)
    expect(rtl.screen.getByRole('dialog', { name: /colors/i })).toBeTruthy()
  })
})

describe('workspaces', () => {
  it('Ctrl+S saves it, names the window after the file and says so', async () => {
    await boot()
    await openSales()
    expect(document.title).toBe('• Untitled workspace – Sightline')
    api.workspaceSave.mockResolvedValueOnce({ file: 'C:\\w\\q3.sightline' })
    press('s')
    expect(await rtl.screen.findByText('Saved q3.sightline')).toBeTruthy()
    expect(api.workspaceSave).toHaveBeenCalledWith(expect.objectContaining({ format: 'sightline-workspace' }), null, false)
    expect(document.title).toBe('q3.sightline – Sightline')
    expect(rtl.screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull()
  })

  it('Ctrl+Shift+S asks for a new name, and the next Ctrl+S reuses the file', async () => {
    await boot()
    await openSales()
    api.workspaceSave.mockResolvedValue({ file: 'C:\\w\\q3.sightline' })
    press('s', { shiftKey: true })
    await rtl.waitFor(() => expect(api.workspaceSave).toHaveBeenCalledWith(expect.anything(), null, true))
    await rtl.screen.findByText('Saved q3.sightline')
    press('s')
    await rtl.waitFor(() => expect(api.workspaceSave).toHaveBeenLastCalledWith(expect.anything(), 'C:\\w\\q3.sightline', false))
  })

  it('shows a save error and stays unsaved', async () => {
    await boot()
    await openSales()
    api.workspaceSave.mockResolvedValueOnce({ file: null, error: 'Disk full' })
    press('s')
    expect((await rtl.screen.findByRole('alert')).textContent).toContain('Disk full')
    expect(document.title.startsWith('• ')).toBe(true)
  })

  it('a change after saving marks the workspace unsaved again', async () => {
    await boot()
    await openSales()
    api.workspaceSave.mockResolvedValueOnce({ file: 'C:\\w\\q3.sightline' })
    press('s')
    await rtl.screen.findByText('Saved q3.sightline')
    press('3')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'stub: pie chart' }))
    expect(document.title).toBe('• q3.sightline – Sightline')
  })

  it('Ctrl+Shift+O opens a workspace, asking first when there is unsaved work, and replaces the session', async () => {
    await boot()
    await openSales()
    const workspace: OpenedWorkspace = {
      file: 'C:\\w\\other.sightline',
      restored: false,
      warnings: [],
      workspace: { format: 'sightline-workspace', version: 1, activeTab: 'data', activeDataset: 'w2', datasets: [{ id: 'w2', source: { kind: 'file', path: returns.path } }], pins: [] },
      entries: [{ id: 'w2', status: 'loaded', dataset: returns }]
    }
    api.workspaceOpen.mockResolvedValue({ opened: workspace })
    ;(window.confirm as ReturnType<typeof vi.fn>).mockReturnValueOnce(false)
    press('o', { shiftKey: true })
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('Unsaved changes will be lost'))
    expect(api.workspaceOpen).not.toHaveBeenCalled()

    press('o', { shiftKey: true })
    await rtl.waitFor(() => expect(api.workspaceOpen).toHaveBeenCalledTimes(1))
    await rtl.waitFor(() => expect(selected()).toBe('Data'))
    expect(rtl.screen.getByTestId('data').textContent).toBe('returns.csv')
    expect(api.closeDataset).toHaveBeenCalledWith('ds1') // the datasets of the old session are released
    expect(document.title).toBe('other.sightline – Sightline')
  })

  it('shows a dataset the workspace could not load, with Locate, and reconnects it to the file the user picks', async () => {
    await boot()
    const workspace: OpenedWorkspace = {
      file: 'C:\\w\\w.sightline',
      restored: false,
      warnings: [],
      workspace: {
        format: 'sightline-workspace',
        version: 1,
        activeTab: 'explore',
        datasets: [{ id: 'w1', source: { kind: 'file', path: 'C:\\old\\sales.csv' }, spec: { chart: 'bar', timeBin: 'month', agg: 'sum', filters: [], limit: 30, x: 'region', y: 'revenue' } }],
        pins: []
      },
      entries: [{ id: 'w1', status: 'missing', message: 'File not found' }]
    }
    api.workspaceOpen.mockResolvedValue({ opened: workspace })
    press('o', { shiftKey: true })
    expect(await rtl.screen.findByText(/1 file could not be loaded/)).toBeTruthy()
    api.locateFile.mockResolvedValue('C:\\new\\sales.csv')
    api.openPaths.mockResolvedValue(opened(sales))
    rtl.fireEvent.click(await rtl.screen.findByRole('button', { name: /Locate/ }))
    await rtl.waitFor(() => expect(api.openPaths).toHaveBeenCalledWith(['C:\\new\\sales.csv']))
    // The file takes over the chart the workspace remembered.
    await rtl.waitFor(() => expect(rtl.screen.getAllByText('sales.csv').length).toBeGreaterThan(0))
    press('3')
    expect(rtl.screen.getByTestId('explore').textContent).toContain('|bar|x=region|y=revenue|')
  })

  it('does not open a workspace while an import runs', async () => {
    await boot()
    let finish!: (r: OpenResult) => void
    api.openDialog.mockReturnValueOnce(new Promise<OpenResult>((r) => (finish = r)))
    press('o')
    await rtl.waitFor(() => expect(openBtn()).toHaveProperty('disabled', true))
    press('o', { shiftKey: true })
    expect(api.workspaceOpen).not.toHaveBeenCalled()
    await act(async () => finish({ datasets: [], errors: [] }))
  })
})

describe('the sidebar', () => {
  it('folds to an icon rail, remembers the choice and unfolds again', async () => {
    await boot()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Collapse the sidebar' }))
    expect(document.querySelector('.app')!.className).toBe('app railed')
    expect(localStorage.getItem('sightline.sidebarRail')).toBe('1')
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Expand the sidebar' }))
    expect(document.querySelector('.app')!.className).toBe('app')
    expect(localStorage.getItem('sightline.sidebarRail')).toBe('0')
  })

  it('starts as the rail on a very narrow window, unless the user chose otherwise', async () => {
    Object.defineProperty(window, 'innerWidth', { value: 700, configurable: true })
    try {
      await boot()
      expect(document.querySelector('.app')!.className).toBe('app railed')
      current!.cleanup()
      localStorage.setItem('sightline.sidebarRail', '0')
      await boot()
      expect(document.querySelector('.app')!.className).toBe('app')
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true })
    }
  })

  it('the rail lists the datasets and opens data, joins and saves', async () => {
    localStorage.setItem('sightline.sidebarRail', '1')
    await boot()
    await openSales(returns)
    const rail = rtl.screen.getByRole('complementary', { name: 'Sidebar (collapsed)' })
    expect(rtl.within(rail).getByRole('button', { name: 'sales.csv' })).toBeTruthy()
    expect(rtl.within(rail).getByRole('button', { name: 'Join datasets' })).toHaveProperty('disabled', false)
    rtl.fireEvent.click(rtl.within(rail).getByRole('button', { name: 'sales.csv' }))
    expect(rtl.screen.getByTestId('profile').textContent).toContain('sales.csv')
    rtl.fireEvent.click(rtl.within(rail).getByRole('button', { name: 'Open data' }))
    await rtl.waitFor(() => expect(api.openDialog).toHaveBeenCalled())
  })

  it('shows the app version and opens the shortcut list', async () => {
    await boot()
    expect(rtl.screen.getByText('v0.0.0-test')).toBeTruthy()
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Keyboard shortcuts' }))
    expect(rtl.screen.getByRole('dialog', { name: /Keyboard shortcuts/ })).toBeTruthy()
  })

  it('Join is disabled with fewer than two datasets, and opens the join dialog with two', async () => {
    await boot()
    await openSales()
    const join = rtl.screen.getByRole('button', { name: 'Join datasets…' })
    expect(join).toHaveProperty('disabled', true)
    api.openDialog.mockResolvedValueOnce(opened(returns))
    rtl.fireEvent.click(openBtn())
    await rtl.waitFor(() => expect(join).toHaveProperty('disabled', false))
    rtl.fireEvent.click(join)
    expect(rtl.screen.getByRole('dialog', { name: 'Join datasets' })).toBeTruthy()
  })
})

describe('refreshing a dataset', () => {
  it('reloads the file, puts the new data on screen and reports the change', async () => {
    await boot()
    await openSales()
    const next = dataset({ rowCount: 1500 })
    api.refreshDataset.mockResolvedValueOnce({ ok: true, dataset: next, calcFields: [], changes: { rowsBefore: 1200, rowsAfter: 1500, added: [], removed: [], retyped: [] }, calcFailures: [] } as never)
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Refresh sales.csv from disk' }))
    await rtl.waitFor(() => expect(rtl.screen.getByText('1,500 rows · 5 cols')).toBeTruthy())
    expect(api.refreshDataset).toHaveBeenCalledWith('ds1')
    expect(rtl.screen.getByRole('button', { name: 'Refresh sales.csv from disk' })).toBeTruthy()
  })

  it('keeps the old data and shows the error when the refresh fails', async () => {
    await boot()
    await openSales()
    api.refreshDataset.mockResolvedValueOnce({ ok: false, canceled: false, error: 'The file is locked.' })
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Refresh sales.csv from disk' }))
    expect((await rtl.screen.findByRole('alert')).textContent).toContain('The file is locked.')
    expect(rtl.screen.getByText('1,200 rows · 5 cols')).toBeTruthy()
  })

  it('a canceled refresh is a notification, not an error', async () => {
    await boot()
    await openSales()
    api.refreshDataset.mockResolvedValueOnce({ ok: false, canceled: true, error: 'Refresh canceled.' })
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Refresh sales.csv from disk' }))
    expect(await rtl.screen.findByText('Refresh canceled.')).toBeTruthy()
    expect(rtl.screen.queryByRole('alert')).toBeNull()
  })

  it('shows a rejected refresh without the IPC wrapper', async () => {
    await boot()
    await openSales()
    api.refreshDataset.mockRejectedValueOnce(new Error("Error invoking remote method 'refresh-dataset': Error: Disk gone"))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Refresh sales.csv from disk' }))
    expect((await rtl.screen.findByRole('alert')).textContent).toContain('Disk gone')
  })
})

describe('the dialogs it hosts', () => {
  it('Open from URL: a successful download adds the dataset and closes the dialog', async () => {
    await boot()
    api.openUrl.mockResolvedValue(opened(sales))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Open from URL…' }))
    rtl.fireEvent.change(rtl.screen.getByLabelText(/Web address of a CSV/), { target: { value: 'https://example.com/sales.csv' } })
    rtl.fireEvent.click(rtl.within(rtl.screen.getByRole('dialog')).getByRole('button', { name: 'Open' }))
    await rtl.waitFor(() => expect(selected()).toBe('Profile'))
    expect(rtl.screen.queryByRole('dialog', { name: 'Open from URL' })).toBeNull()
  })

  it('Open database: the tables that were read are added', async () => {
    await boot()
    api.dbTables.mockResolvedValue({ ok: true, tables: [{ schema: 'public', table: 'sales', kind: 'table' }] })
    api.dbOpen.mockResolvedValue(opened(sales))
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Open database…' }))
    rtl.fireEvent.change(rtl.screen.getByLabelText('Database'), { target: { value: 'shop' } })
    rtl.fireEvent.change(rtl.screen.getByLabelText('User name'), { target: { value: 'reader' } })
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Connect' }))
    rtl.fireEvent.click((await rtl.screen.findAllByRole('checkbox'))[0])
    rtl.fireEvent.click(rtl.within(rtl.screen.getByRole('dialog')).getByRole('button', { name: 'Open' }))
    await rtl.waitFor(() => expect(selected()).toBe('Profile'))
    expect(rtl.screen.queryByRole('dialog', { name: 'Open database' })).toBeNull()
  })

  it('a join that is created becomes the active dataset', async () => {
    await boot()
    await openSales(returns)
    const joined = dataset({ id: 'j1', name: 'sales.csv + returns.csv', path: 'join:x', rowCount: 99 })
    api.joinPreview.mockResolvedValue({ columns: [], rows: [], matched: 1, leftOnly: 0, rightOnly: 0, resultRows: 1, leftRows: 1, rightRows: 1, leftRepeated: 0, rightRepeated: 0, renamed: [], warnings: [] })
    api.createJoin.mockResolvedValue(joined)
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: 'Join datasets…' }))
    const create = await rtl.screen.findByRole('button', { name: 'Create joined dataset' })
    await rtl.waitFor(() => expect(create).toHaveProperty('disabled', false))
    rtl.fireEvent.click(create)
    await rtl.waitFor(() => expect(rtl.screen.getByTestId('profile').textContent).toContain('sales.csv + returns.csv'))
  })
})

describe('when a tab fails', () => {
  it('shows the error boundary instead of a blank window, and leaves the other tabs working', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await boot()
    await openSales()
    expect(seen.profile).not.toBeNull()
    // The Profile stand-in throws for this dataset, like a page with a bug would.
    api.openDialog.mockResolvedValueOnce(opened(dataset({ id: 'boom', name: 'boom.csv', path: 'C:\\data\\boom.csv' })))
    rtl.fireEvent.click(openBtn())
    expect(await rtl.screen.findByText('This tab couldn’t be shown')).toBeTruthy()
    // The rest of the window still works: another tab of the same dataset is fine.
    rtl.fireEvent.click(tab('Data'))
    expect(rtl.screen.getByTestId('data').textContent).toBe('boom.csv')
    quiet.mockRestore()
  })
})
