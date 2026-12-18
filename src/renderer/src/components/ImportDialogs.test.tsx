// @vitest-environment happy-dom
// "Open from URL", "Open database" and "Join datasets": the dialogs that talk to the main process before a dataset exists.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { ImportEvent } from '../../../shared/import'
import type { OpenResult } from '../../../shared/types'
import { column, dataset } from '../testing/fixtures'
import { installSightline } from '../testing/sightline'
import { JoinDialog } from './JoinDialog'
import { OpenDatabaseDialog } from './OpenDatabaseDialog'
import { OpenUrlDialog } from './OpenUrlDialog'

const none: OpenResult = { datasets: [], errors: [] }
const opened = (): OpenResult => ({ datasets: [dataset()], errors: [] })
const event = (extra: Partial<ImportEvent> = {}): ImportEvent => ({
  op: 'op1',
  file: 'data.csv',
  index: 1,
  count: 1,
  phase: 'downloading',
  fraction: 0.5,
  rows: null,
  elapsedMs: 2000,
  bytes: 512,
  totalBytes: 1024,
  ...extra
})

/** A promise a test settles by hand, so the "working" state can be looked at. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)))
  return { promise, resolve, reject }
}

/** Makes `onImportProgress` hand its listener to the test. */
function progressFeed(api: ReturnType<typeof installSightline>): { emit: (e: ImportEvent) => void } {
  let listener: ((e: ImportEvent) => void) | null = null
  api.onImportProgress.mockImplementation((cb) => {
    listener = cb
    return () => (listener = null)
  })
  return { emit: (e) => act(() => listener?.(e)) }
}

describe('OpenUrlDialog', () => {
  const type = (value: string): void => {
    fireEvent.change(screen.getByLabelText(/Web address of a CSV/), { target: { value } })
  }
  const props = () => ({ onClose: vi.fn(), onOpened: vi.fn(), onWorking: vi.fn() })

  it('asks for an address when the field is empty and does not call the main process', () => {
    const api = installSightline()
    render(<OpenUrlDialog {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('alert').textContent).toMatch(/Enter a web address/)
    expect(api.openUrl).not.toHaveBeenCalled()
  })

  it('opens the address and hands the result to the window', async () => {
    const api = installSightline({ openUrl: vi.fn().mockResolvedValue(opened()) })
    const p = props()
    render(<OpenUrlDialog {...p} />)
    type('https://example.com/data.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(p.onOpened).toHaveBeenCalledTimes(1))
    expect(api.openUrl).toHaveBeenCalledWith('https://example.com/data.csv')
  })

  it('shows the problem so the address can be fixed, and clears it on the next keystroke', async () => {
    installSightline({ openUrl: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'open-url': Error: Only https addresses work.")) })
    render(<OpenUrlDialog {...props()} />)
    type('http://example.com/a.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Only https addresses work.')
    expect(screen.getByLabelText(/Web address of a CSV/).getAttribute('aria-invalid')).toBe('true')
    type('https://example.com/a.csv')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the errors the import reported, or a plain sentence when there are none', async () => {
    const api = installSightline({ openUrl: vi.fn().mockResolvedValue({ datasets: [], errors: ['Not a CSV.', 'Too big.'] }) })
    render(<OpenUrlDialog {...props()} />)
    type('https://example.com/a')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Not a CSV. Too big.')
    api.openUrl.mockResolvedValue(none)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The file could not be opened.'))
  })

  it('says nothing was added after a cancel', async () => {
    installSightline({ openUrl: vi.fn().mockResolvedValue({ datasets: [], errors: [], canceled: true }) })
    render(<OpenUrlDialog {...props()} />)
    type('https://example.com/a.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect((await screen.findByRole('status', { name: '' })).textContent).toBeDefined()
    await waitFor(() => expect(screen.getByText('Canceled. Nothing was added.')).toBeTruthy())
  })

  it('refuses to start while another import runs, with the busy notice', () => {
    const api = installSightline()
    render(<OpenUrlDialog {...props()} blocked />)
    type('https://example.com/a.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('alert').textContent).toBe('Finish or cancel the current import first.')
    expect(api.openUrl).not.toHaveBeenCalled()
  })

  it('shows download progress, tells the window it is working, and cancels the running operation', async () => {
    const pending = deferred<OpenResult>()
    const api = installSightline({ openUrl: vi.fn().mockReturnValue(pending.promise) })
    const feed = progressFeed(api)
    const p = props()
    render(<OpenUrlDialog {...p} />)
    type('https://example.com/data.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Checking the address…')).toBeTruthy()
    expect(p.onWorking).toHaveBeenLastCalledWith(true)
    expect((screen.getByRole('textbox') as HTMLInputElement).readOnly).toBe(true)

    feed.emit(event())
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50')
    expect(screen.getByText(/Downloading… 512 B of 1 KB · 50%/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel download' }))
    expect(api.cancelImport).toHaveBeenCalledWith('op1')
    expect(screen.getByRole('button', { name: 'Canceling…' })).toHaveProperty('disabled', true)

    pending.resolve({ datasets: [], errors: [], canceled: true })
    await waitFor(() => expect(screen.getByText('Canceled. Nothing was added.')).toBeTruthy())
    expect(p.onWorking).toHaveBeenLastCalledWith(false)
  })

  it('sends a cancel asked for before the first progress event along with that event', async () => {
    const pending = deferred<OpenResult>()
    const api = installSightline({ openUrl: vi.fn().mockReturnValue(pending.promise) })
    const feed = progressFeed(api)
    render(<OpenUrlDialog {...props()} />)
    type('https://example.com/data.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel download' }))
    expect(api.cancelImport).not.toHaveBeenCalled()
    feed.emit(event())
    expect(api.cancelImport).toHaveBeenCalledWith('op1')
  })

  it('Escape closes the dialog, but cancels the download while one is running', async () => {
    const pending = deferred<OpenResult>()
    const api = installSightline({ openUrl: vi.fn().mockReturnValue(pending.promise) })
    const feed = progressFeed(api)
    const p = props()
    render(<OpenUrlDialog {...p} />)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(p.onClose).toHaveBeenCalledTimes(1)

    type('https://example.com/data.csv')
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await screen.findByText('Checking the address…')
    feed.emit(event())
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(p.onClose).toHaveBeenCalledTimes(1)
    expect(api.cancelImport).toHaveBeenCalledWith('op1')
  })
})

describe('OpenDatabaseDialog', () => {
  const props = () => ({ onClose: vi.fn(), onOpened: vi.fn(), onWorking: vi.fn() })
  const fill = (label: RegExp | string, value: string): void => {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  const tables = [
    { schema: 'public', table: 'orders', kind: 'table' as const },
    { schema: 'public', table: 'customers', kind: 'table' as const },
    { schema: 'sales', table: 'monthly', kind: 'view' as const }
  ]

  it('validates the PostgreSQL form field by field before connecting', () => {
    const api = installSightline()
    render(<OpenDatabaseDialog {...props()} />)
    const connect = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    fill('Server', '')
    connect()
    expect(screen.getByRole('alert').textContent).toMatch(/Enter the server name/)
    fill('Server', 'db.example.com')
    fill('Port', '99999')
    connect()
    expect(screen.getByRole('alert').textContent).toMatch(/port must be a number from 1 to 65535/)
    fill('Port', '5432')
    connect()
    expect(screen.getByRole('alert').textContent).toMatch(/name of the database/)
    fill('Database', 'shop')
    connect()
    expect(screen.getByRole('alert').textContent).toMatch(/Enter the user name/)
    expect(api.dbTables).not.toHaveBeenCalled()
  })

  it('connects with the typed details, drops the password from the window and lists the tables', async () => {
    const api = installSightline({ dbTables: vi.fn().mockResolvedValue({ ok: true, tables }) })
    render(<OpenDatabaseDialog {...props()} />)
    fill('Server', ' db.example.com ')
    fill('Port', '6543')
    fill('Database', 'shop')
    fill('User name', 'reader')
    fill('Password', 's3cret')
    fill('Encryption', 'off')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('list', { name: 'Tables and views' })
    expect(api.dbTables).toHaveBeenCalledWith({ engine: 'postgres', host: 'db.example.com', port: 6543, database: 'shop', user: 'reader', ssl: 'off' }, 's3cret')
    expect(screen.getByText('reader@db.example.com:6543/shop')).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
    expect(screen.getByText('view')).toBeTruthy()
    // The table of another schema than "public" is announced with its schema.
    expect(screen.getByText('in schema sales')).toBeTruthy()
  })

  it('shows the error a failed connection returns, and keeps the form', async () => {
    installSightline({ dbTables: vi.fn().mockResolvedValue({ ok: false, error: 'Password authentication failed.' }) })
    render(<OpenDatabaseDialog {...props()} />)
    fill('Database', 'shop')
    fill('User name', 'reader')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Password authentication failed.')
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()
  })

  it('shows a thrown error without the IPC wrapper text', async () => {
    installSightline({ dbTables: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'db-tables': Error: Boom")) })
    render(<OpenDatabaseDialog {...props()} />)
    fill('Database', 'shop')
    fill('User name', 'reader')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Boom')
  })

  it('switches to a SQLite file: asks for a path, and Browse fills it in', async () => {
    const api = installSightline({ dbPickFile: vi.fn().mockResolvedValue('C:\\data\\shop.db'), dbTables: vi.fn().mockResolvedValue({ ok: true, tables: [] }) })
    render(<OpenDatabaseDialog {...props()} />)
    fill('Database type', 'sqlite')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(screen.getByRole('alert').textContent).toBe('Choose the SQLite file to open.')
    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }))
    await waitFor(() => expect((screen.getByLabelText('SQLite file') as HTMLInputElement).value).toBe('C:\\data\\shop.db'))
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('list', { name: 'Tables and views' })
    // SQLite has no password: none is sent.
    expect(api.dbTables).toHaveBeenCalledWith({ engine: 'sqlite', path: 'C:\\data\\shop.db' }, undefined)
    expect(screen.getByText('Nothing to show.')).toBeTruthy()
    expect(screen.getByText(/no tables or views that Sightline can read/)).toBeTruthy()
  })

  it('filters the tables, opens the ticked ones and hands the result to the window', async () => {
    const api = installSightline({ dbTables: vi.fn().mockResolvedValue({ ok: true, tables }), dbOpen: vi.fn().mockResolvedValue(opened()) })
    const p = props()
    render(<OpenDatabaseDialog {...p} />)
    fill('Database', 'shop')
    fill('User name', 'reader')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('list', { name: 'Tables and views' })

    // Nothing ticked yet: the Open button waits.
    expect(screen.getByRole('button', { name: 'Open' })).toHaveProperty('disabled', true)

    fill(/Tables and views \(3\)/, 'ord')
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    fill(/Tables and views \(3\)/, 'zzz')
    expect(screen.getByText('No table matches the filter.')).toBeTruthy()
    fill(/Tables and views \(3\)/, '')

    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0])
    fireEvent.click(boxes[2])
    fireEvent.click(screen.getByRole('button', { name: 'Open 2 tables' }))
    await waitFor(() => expect(p.onOpened).toHaveBeenCalledTimes(1))
    expect(api.dbOpen).toHaveBeenCalledWith(
      expect.objectContaining({ engine: 'postgres', database: 'shop' }),
      [
        { schema: 'public', table: 'orders' },
        { schema: 'sales', table: 'monthly' }
      ]
    )
  })

  it('goes Back to the connection form and refuses to open while another import runs', async () => {
    const api = installSightline({ dbTables: vi.fn().mockResolvedValue({ ok: true, tables }) })
    render(<OpenDatabaseDialog {...props()} blocked />)
    fill('Database', 'shop')
    fill('User name', 'reader')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('list', { name: 'Tables and views' })
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('alert').textContent).toBe('Finish or cancel the current import first.')
    expect(api.dbOpen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()
  })

  it('shows read progress, cancels the running operation, and reports a cancel', async () => {
    const pending = deferred<OpenResult>()
    const api = installSightline({ dbTables: vi.fn().mockResolvedValue({ ok: true, tables }), dbOpen: vi.fn().mockReturnValue(pending.promise) })
    const feed = progressFeed(api)
    const p = props()
    render(<OpenDatabaseDialog {...p} />)
    fill('Database', 'shop')
    fill('User name', 'reader')
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('list', { name: 'Tables and views' })
    fireEvent.click(screen.getAllByRole('checkbox')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Starting…')).toBeTruthy()
    expect(p.onWorking).toHaveBeenLastCalledWith(true)

    feed.emit(event({ phase: 'fetching', fraction: null, rows: 1500, bytes: 2048, file: 'orders' }))
    expect(screen.getByText(/Reading from the database… 1,500 rows/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.cancelImport).toHaveBeenCalledWith('op1')
    pending.resolve({ datasets: [], errors: [], canceled: true })
    await waitFor(() => expect(screen.getByText('Canceled. Nothing was added.')).toBeTruthy())
    expect(p.onWorking).toHaveBeenLastCalledWith(false)
  })

  it('starts filled in from a workspace, and skips the form when the session still knows the password', async () => {
    const api = installSightline({ dbSession: vi.fn().mockResolvedValue(true), dbTables: vi.fn().mockResolvedValue({ ok: true, tables }) })
    const connection = { engine: 'postgres' as const, host: 'db.example.com', port: 5432, database: 'shop', user: 'reader', ssl: 'verify' as const }
    render(<OpenDatabaseDialog {...props()} prefill={{ connection, table: { schema: 'public', table: 'customers' } }} />)
    await screen.findByRole('list', { name: 'Tables and views' })
    // Blank password + remembered: the main process is asked to use the one it kept (undefined).
    expect(api.dbTables).toHaveBeenCalledWith(connection, undefined)
    // The table the workspace was waiting for is ticked.
    const ticked = screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked)
    expect(ticked).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Open' })).toHaveProperty('disabled', false)
  })

  it('shows the form filled in (without a password) when the session has forgotten the password', async () => {
    const api = installSightline({ dbSession: vi.fn().mockResolvedValue(false) })
    const connection = { engine: 'postgres' as const, host: 'db.example.com', port: 5433, database: 'shop', user: 'reader', ssl: 'no-verify' as const }
    render(<OpenDatabaseDialog {...props()} prefill={{ connection }} />)
    await waitFor(() => expect(api.dbSession).toHaveBeenCalled())
    expect((screen.getByLabelText('Server') as HTMLInputElement).value).toBe('db.example.com')
    expect((screen.getByLabelText('Port') as HTMLInputElement).value).toBe('5433')
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Encryption') as HTMLSelectElement).value).toBe('no-verify')
    expect(api.dbTables).not.toHaveBeenCalled()
  })

  it('Escape closes the dialog', () => {
    installSightline()
    const p = props()
    render(<OpenDatabaseDialog {...p} />)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(p.onClose).toHaveBeenCalledTimes(1)
  })
})

describe('JoinDialog', () => {
  const orders = dataset({ id: 'a', name: 'orders.csv', path: 'C:\\data\\orders.csv' })
  const regions = dataset({
    id: 'b',
    name: 'regions.csv',
    path: 'C:\\data\\regions.csv',
    columns: [column('region'), column('manager')]
  })
  const preview = (extra: Record<string, unknown> = {}) => ({
    columns: [
      { name: 'region', kind: 'categorical' },
      { name: 'revenue', kind: 'numeric' }
    ],
    rows: [
      { region: 'East', revenue: 1200 },
      { region: null, revenue: 3 }
    ],
    leftRows: 10,
    rightRows: 4,
    matched: 8,
    leftOnly: 2,
    rightOnly: 1,
    resultRows: 10,
    leftRepeated: 0,
    rightRepeated: 0,
    renamed: [],
    warnings: [],
    ...extra
  })
  const props = () => ({ datasets: [orders, regions], leftId: 'a', onCancel: vi.fn(), onCreated: vi.fn() })

  it('suggests the shared column as the key, preferring the most distinct on the right, and previews the join', async () => {
    const api = installSightline({
      profile: vi.fn().mockResolvedValue({ rowCount: 4, duplicateRows: 0, columns: [{ name: 'region', distinct: 4 }] }),
      joinPreview: vi.fn().mockResolvedValue(preview())
    })
    render(<JoinDialog {...props()} />)
    await screen.findByText('Matched')
    expect(api.joinPreview).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'left', keys: [{ left: 'region', right: 'region' }] })
    )
    expect((screen.getByLabelText('Left key 1') as HTMLSelectElement).value).toBe('region')
    expect(screen.getByText('Only in orders.csv')).toBeTruthy()
    expect(screen.getByText('Only in regions.csv')).toBeTruthy()
    // numeric cells are formatted in full, nulls are marked
    expect(screen.getByText('1,200')).toBeTruthy()
    expect(screen.getByText('null')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Preview of the joined rows' })).toBeTruthy()
  })

  it('changes the join type, with a sentence that says what it does', async () => {
    const api = installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()) })
    render(<JoinDialog {...props()} />)
    await screen.findByText('Matched')
    expect(screen.getByText('Every row of orders.csv, with regions.csv columns where the key matches.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Inner' }))
    expect(screen.getByText('Only rows whose key is in both datasets.')).toBeTruthy()
    await waitFor(() => expect(api.joinPreview).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'inner' })))
    fireEvent.click(screen.getByRole('radio', { name: 'Right' }))
    expect(screen.getByText('Every row of regions.csv, with orders.csv columns where the key matches.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Full' }))
    expect(screen.getByText(/Every row of both/)).toBeTruthy()
  })

  it('adds and removes extra keys', async () => {
    const api = installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()) })
    render(<JoinDialog {...props()} />)
    await screen.findByText('Matched')
    expect(screen.queryByRole('button', { name: /Remove key/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '+ Add key' }))
    expect(screen.getByLabelText('Left key 2')).toBeTruthy()
    await waitFor(() => expect(api.joinPreview).toHaveBeenLastCalledWith(expect.objectContaining({ keys: expect.arrayContaining([expect.anything(), expect.anything()]) })))
    fireEvent.click(screen.getByRole('button', { name: 'Remove key 2' }))
    expect(screen.queryByLabelText('Left key 2')).toBeNull()
  })

  it('shows renamed columns and the warnings of the join, and marks the result count', async () => {
    installSightline({ joinPreview: vi.fn().mockResolvedValue(preview({ renamed: [{ side: 'right', from: 'region', to: 'region (2)' }], warnings: ['Rows were repeated.'] })) })
    render(<JoinDialog {...props()} />)
    expect(await screen.findByText('Rows were repeated.')).toBeTruthy()
    expect(screen.getByText(/region → region \(2\)/)).toBeTruthy()
  })

  it('shows the error of a join that cannot be previewed and keeps Create disabled', async () => {
    installSightline({ joinPreview: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'join-preview': Error: Types do not match.")) })
    render(<JoinDialog {...props()} />)
    expect((await screen.findByRole('alert')).textContent).toBe('Types do not match.')
    expect(screen.getByRole('button', { name: 'Create joined dataset' })).toHaveProperty('disabled', true)
  })

  it('creates the joined dataset and hands it to the window', async () => {
    const joined = dataset({ id: 'j', name: 'orders.csv + regions.csv' })
    const api = installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()), createJoin: vi.fn().mockResolvedValue(joined) })
    const p = props()
    render(<JoinDialog {...p} />)
    await screen.findByText('Matched')
    const create = screen.getByRole('button', { name: 'Create joined dataset' })
    await waitFor(() => expect(create).toHaveProperty('disabled', false))
    fireEvent.click(create)
    await waitFor(() => expect(p.onCreated).toHaveBeenCalledWith(joined))
    expect(api.createJoin).toHaveBeenCalledTimes(1)
  })

  it('does not allow creating a join that has no rows', async () => {
    installSightline({ joinPreview: vi.fn().mockResolvedValue(preview({ resultRows: 0, matched: 0 })) })
    render(<JoinDialog {...props()} />)
    await screen.findByText('Matched')
    expect(screen.getByRole('button', { name: 'Create joined dataset' })).toHaveProperty('disabled', true)
  })

  it('shows an error from createJoin and stays open', async () => {
    installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()), createJoin: vi.fn().mockRejectedValue(new Error('Out of memory')) })
    const p = props()
    render(<JoinDialog {...p} />)
    await screen.findByText('Matched')
    const create = screen.getByRole('button', { name: 'Create joined dataset' })
    await waitFor(() => expect(create).toHaveProperty('disabled', false))
    fireEvent.click(create)
    expect((await screen.findByRole('alert')).textContent).toBe('Out of memory')
    expect(p.onCreated).not.toHaveBeenCalled()
  })

  it('drops the keys when a side changes, and picks new ones for the new pair', async () => {
    const third = dataset({ id: 'c', name: 'targets.csv', path: 'C:\\data\\targets.csv' })
    const api = installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()) })
    render(<JoinDialog {...props()} datasets={[orders, regions, third]} />)
    await screen.findByText('Matched')
    // The right side starts as the last dataset that is not the left one.
    expect(screen.getByText('Only in targets.csv')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Right'), { target: { value: 'b' } })
    expect(await screen.findByText('Only in regions.csv')).toBeTruthy()
    expect(api.joinPreview).toHaveBeenLastCalledWith(expect.objectContaining({ right: 'C:\\data\\regions.csv', keys: [{ left: 'region', right: 'region' }] }))
  })

  it('closes with the × button, Cancel, Escape and a click on the backdrop', () => {
    installSightline({ joinPreview: vi.fn().mockResolvedValue(preview()) })
    const p = props()
    const { container } = render(<JoinDialog {...p} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.mouseDown(container.querySelector('.modal-backdrop')!)
    expect(p.onCancel).toHaveBeenCalledTimes(4)
  })
})
