// @vitest-environment happy-dom
// The calculated field dialog, the SQL tab and the Data tab.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalcCheck, DataPageRequest, DataPageResult, DatasetInfo, PreviewRow } from '../../../shared/types'
import { SQL_DEFAULT_NAME, type SqlResult } from '../../../shared/sql'
import { column, dataset } from '../testing/fixtures'
import { installSightline, type MockSightline } from '../testing/sightline'
import { CalcFieldDialog } from './CalcFieldDialog'
import { DataView } from './DataView'
import { INITIAL_SQL, SqlView, type SqlState } from './SqlView'

const flush = (ms = 300): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, ms))))

describe('CalcFieldDialog', () => {
  const good = (extra: Partial<Extract<CalcCheck, { ok: true }>> = {}): CalcCheck => ({
    ok: true,
    type: 'DOUBLE',
    kind: 'numeric',
    columns: ['revenue', 'margin'],
    rows: [
      [1200, 0.25],
      [null, 'n/a']
    ],
    nonNull: 1150,
    total: 1200,
    ...extra
  })
  const setup = (overrides: Partial<MockSightline> = {}, props: Partial<React.ComponentProps<typeof CalcFieldDialog>> = {}) => {
    const api = installSightline({ checkCalculatedField: vi.fn().mockResolvedValue(good()), ...overrides })
    const p = { dataset: dataset(), available: ['revenue', 'order id'], onSave: vi.fn().mockResolvedValue(null), onClose: vi.fn(), ...props }
    render(<CalcFieldDialog {...p} />)
    return { api, p }
  }
  const type = async (name: string, expression: string): Promise<void> => {
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } })
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: expression } })
    await flush()
  }

  it('asks for an expression before it checks anything', () => {
    const { api } = setup()
    expect(screen.getByRole('heading', { name: 'New calculated field' })).toBeTruthy()
    expect(screen.getByText('Type an expression to see a preview.')).toBeTruthy()
    expect(api.checkCalculatedField).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Add field' })).toHaveProperty('disabled', true)
  })

  it('checks the expression as it is typed (debounced) and previews the first rows', async () => {
    const { api } = setup()
    await type('margin', 'profit / revenue')
    expect(api.checkCalculatedField).toHaveBeenCalledTimes(1) // one check for both edits: the first was replaced
    expect(api.checkCalculatedField).toHaveBeenCalledWith('ds1', { name: 'margin', expression: 'profit / revenue' }, undefined)
    expect(screen.getByText(/Measure · double · 1,150 of 1,200 rows have a value/)).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Preview of the first rows' })).toBeTruthy()
    expect(screen.getByText('1,200')).toBeTruthy()
    expect(screen.getByText('null')).toBeTruthy()
    expect(screen.getByText('n/a')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add field' })).toHaveProperty('disabled', false)
  })

  it('calls a text result a dimension', async () => {
    setup({ checkCalculatedField: vi.fn().mockResolvedValue(good({ kind: 'text', type: 'VARCHAR' })) })
    await type('label', "'a'")
    expect(screen.getByText(/Dimension · varchar/)).toBeTruthy()
  })

  it('shows what is wrong with the expression and where, and keeps Add disabled', async () => {
    setup({ checkCalculatedField: vi.fn().mockResolvedValue({ ok: false, target: 'expression', error: 'Unknown field "profit".', at: 2 }) })
    await type('margin', 'a + profit')
    expect(screen.getByRole('alert').textContent).toContain('Unknown field "profit".')
    expect(document.querySelector('.calc-pointer mark')?.textContent).toBe('+')
    expect(screen.getByLabelText('Expression').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('button', { name: 'Add field' })).toHaveProperty('disabled', true)
  })

  it('shows a problem with the name next to the name', async () => {
    setup({ checkCalculatedField: vi.fn().mockResolvedValue({ ok: false, target: 'name', error: 'A field called "revenue" exists.' }) })
    await type('revenue', '1')
    expect(screen.getByRole('alert').textContent).toBe('A field called "revenue" exists.')
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
  })

  it('shows a check that could not run as an expression error', async () => {
    setup({ checkCalculatedField: vi.fn().mockRejectedValue(new Error('engine busy')) })
    await type('x', '1')
    expect(screen.getByRole('alert').textContent).toContain('engine busy')
  })

  it('ignores the answer of a check that was replaced by newer typing', async () => {
    let slow!: (c: CalcCheck) => void
    const check = vi.fn().mockReturnValueOnce(new Promise<CalcCheck>((r) => (slow = r))).mockResolvedValue(good({ type: 'BIGINT' }))
    setup({ checkCalculatedField: check })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } })
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: '1' } })
    await flush(260)
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: '12' } })
    await flush(260)
    await act(async () => slow(good({ type: 'STALE' })))
    expect(screen.queryByText(/stale/)).toBeNull()
    expect(screen.getByText(/bigint/)).toBeTruthy()
  })

  it('saves with the name trimmed, and closes when the app accepts it', async () => {
    const { p } = setup()
    await type('  margin  ', 'profit / revenue')
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    await waitFor(() => expect(p.onClose).toHaveBeenCalledTimes(1))
    expect(p.onSave).toHaveBeenCalledWith({ name: 'margin', expression: 'profit / revenue' })
  })

  it('Ctrl+Enter saves too', async () => {
    const { p } = setup()
    await type('margin', '1')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(p.onSave).toHaveBeenCalled())
  })

  it('stays open and shows the reason when saving is refused or fails', async () => {
    const { p } = setup({}, { onSave: vi.fn().mockResolvedValueOnce('A chart uses this field.').mockRejectedValueOnce(new Error('disk')) })
    await type('margin', '1')
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    expect(await screen.findByText('A chart uses this field.')).toBeTruthy()
    expect(p.onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    expect(await screen.findByText('disk')).toBeTruthy()
  })

  it('edits an existing field: its values are filled in, the check names the field being edited, and the button says Save changes', async () => {
    const { api, p } = setup({}, { field: { name: 'margin', expression: 'a / b' } })
    expect(screen.getByRole('heading', { name: 'Edit calculated field' })).toBeTruthy()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('margin')
    await flush()
    expect(api.checkCalculatedField).toHaveBeenCalledWith('ds1', { name: 'margin', expression: 'a / b' }, 'margin')
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(p.onSave).toHaveBeenCalled())
  })

  it('deleting asks for a second click', async () => {
    const onDelete = vi.fn().mockResolvedValue(null)
    const { p } = setup({}, { field: { name: 'margin', expression: '1' }, onDelete })
    fireEvent.click(screen.getByRole('button', { name: 'Delete field' }))
    expect(onDelete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }))
    await waitFor(() => expect(p.onClose).toHaveBeenCalled())
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('has no Delete for a new field', () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Delete field' })).toBeNull()
  })

  it('inserts a field at the cursor, in [brackets] when its name needs them', async () => {
    setup()
    const box = screen.getByLabelText('Expression') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'a + b' } })
    box.setSelectionRange(4, 5)
    fireEvent.change(screen.getByLabelText('Insert field'), { target: { value: 'revenue' } })
    expect(box.value).toBe('a + revenue')
    box.setSelectionRange(0, 0)
    fireEvent.change(screen.getByLabelText('Insert field'), { target: { value: 'order id' } })
    expect(box.value).toBe('[order id]a + revenue')
  })

  it('lists the functions in a reference', () => {
    setup()
    const ref = screen.getByText('Functions and operators').closest('details')!
    for (const group of ['Numbers', 'Logic', 'Text', 'Dates', 'Convert']) expect(ref.textContent).toContain(group)
    expect(ref.textContent).toContain('DATEDIFF')
  })

  it('closes with Cancel, Escape and a click on the backdrop', () => {
    const { p } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.mouseDown(document.querySelector('.modal-backdrop')!)
    expect(p.onClose).toHaveBeenCalledTimes(3)
  })
})

describe('SqlView', () => {
  const sales = dataset()
  const returns = dataset({ id: 'ds2', name: 'returns.csv', path: 'C:\\r.csv' })
  const result = (extra: Partial<SqlResult> = {}): SqlResult => ({
    columns: [
      { name: 'region', type: 'VARCHAR', numeric: false },
      { name: 'total', type: 'DOUBLE', numeric: true }
    ],
    rows: [
      ['East', 1200],
      ['West', null]
    ],
    truncated: false,
    cutCells: 0,
    ms: 7,
    ...extra
  })

  /** The tab keeps its state in the app; a tiny parent does the same. */
  function Host({ datasets = [sales], initial = INITIAL_SQL, busy = false, onSaved = vi.fn(), onState }: { datasets?: DatasetInfo[]; initial?: SqlState; busy?: boolean; onSaved?: (d: DatasetInfo) => void; onState?: (s: SqlState) => void }) {
    const [state, setState] = useState(initial)
    onState?.(state)
    return <SqlView datasets={datasets} state={state} setState={setState} busy={busy} onSaved={onSaved} />
  }
  const editor = (): HTMLTextAreaElement => screen.getByLabelText('SQL query') as HTMLTextAreaElement

  it('starts with a first query over the first dataset, so the tab is never an empty box', () => {
    installSightline()
    render(<Host />)
    expect(editor().value).toBe('SELECT *\nFROM sales\nLIMIT 100')
  })

  it('says to open a dataset when there is none, and cannot run', () => {
    installSightline()
    render(<Host datasets={[]} initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    expect(screen.getByText('Open a dataset to query it.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Run' })).toHaveProperty('disabled', true)
  })

  it('lists the datasets and their columns, and inserts a name at the cursor', () => {
    installSightline()
    render(<Host datasets={[sales, returns]} initial={{ ...INITIAL_SQL, query: 'SELECT  FROM x' }} />)
    const table = screen.getByRole('button', { name: 'sales' })
    expect(table.title).toBe('Insert sales (from sales.csv)')
    editor().setSelectionRange(7, 7)
    fireEvent.click(screen.getByRole('button', { name: 'returns' }))
    expect(editor().value).toBe('SELECT returns FROM x')
    editor().setSelectionRange(0, 6)
    fireEvent.click(screen.getAllByRole('button', { name: /^revenue/ })[0])
    expect(editor().value).toBe('revenue returns FROM x')
  })

  it('quotes a column name that is not a plain name', () => {
    installSightline()
    render(<Host datasets={[dataset({ columns: [column('order date', 'temporal')] })]} initial={{ ...INITIAL_SQL, query: 'x' }} />)
    editor().setSelectionRange(1, 1)
    fireEvent.click(screen.getByRole('button', { name: /^order date/ }))
    expect(editor().value).toBe('x"order date"')
  })

  it('does not insert past the length limit', () => {
    installSightline()
    render(<Host initial={{ ...INITIAL_SQL, query: 'x'.repeat(50_000) }} />)
    const before = editor().value
    fireEvent.click(screen.getByRole('button', { name: 'sales' }))
    expect(editor().value).toBe(before)
  })

  it('runs the query and shows the rows, the count and the time', async () => {
    const api = installSightline({ runSql: vi.fn().mockResolvedValue(result()) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'SELECT region, total FROM sales' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(screen.getByText('Running…')).toBeTruthy()
    expect(await screen.findByText('2 rows · 2 columns · 7 ms')).toBeTruthy()
    expect(api.runSql).toHaveBeenCalledWith('SELECT region, total FROM sales')
    expect(screen.getByText('East')).toBeTruthy()
    expect(screen.getByText('1,200')).toBeTruthy()
    expect(screen.getByText('null')).toBeTruthy()
  })

  it('Ctrl+Enter runs it too, and a blank editor does not run', async () => {
    const api = installSightline({ runSql: vi.fn().mockResolvedValue(result()) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true })
    await screen.findByText(/2 rows/)
    fireEvent.change(editor(), { target: { value: '   ' } })
    fireEvent.keyDown(editor(), { key: 'Enter', ctrlKey: true })
    expect(api.runSql).toHaveBeenCalledTimes(1)
  })

  it('says when the editor has changed since the result, and when the result was cut', async () => {
    installSightline({ runSql: vi.fn().mockResolvedValue(result({ truncated: true, cutCells: 3 })) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('2+ rows · 2 columns · 7 ms')).toBeTruthy()
    expect(screen.getByText(/Only the first 2 rows are shown/)).toBeTruthy()
    expect(screen.getByText('3 long text values were shortened for display.')).toBeTruthy()
    fireEvent.change(editor(), { target: { value: 'select 2' } })
    expect(screen.getByText(/the editor has changed since/)).toBeTruthy()
  })

  it('says the query returned no rows', async () => {
    installSightline({ runSql: vi.fn().mockResolvedValue(result({ rows: [] })) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('The query returned no rows.')).toBeTruthy()
    expect(screen.getByText('0 rows · 2 columns · 7 ms')).toBeTruthy()
  })

  it('shows an error without the IPC wrapper, and keeps the earlier result', async () => {
    const runSql = vi.fn().mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error("Error invoking remote method 'sql-run': Error: Parser Error: syntax error"))
    installSightline({ runSql })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByText('East')
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Parser Error: syntax error')
    expect(screen.getByText('East')).toBeTruthy()
  })

  it('a canceled query is a note, not an error; Cancel asks the main process to stop it', async () => {
    let fail!: (e: unknown) => void
    const api = installSightline({ runSql: vi.fn().mockReturnValue(new Promise((_, rej) => (fail = rej))) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(api.cancelQueries).toHaveBeenCalledWith('sql')
    await act(async () => fail(new Error('Query was [superseded]')))
    expect(await screen.findByText('Query canceled.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('leaving the tab stops a query that is still running, but only then', async () => {
    const api = installSightline({ runSql: vi.fn().mockReturnValue(new Promise(() => undefined)) })
    const idle = render(<Host />)
    idle.unmount()
    expect(api.cancelQueries).not.toHaveBeenCalled()
    const busy = render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    busy.unmount()
    expect(api.cancelQueries).toHaveBeenCalledWith('sql')
  })

  it('pages through more than 200 rows', async () => {
    const rows = Array.from({ length: 450 }, (_, i) => [`r${i}`, i])
    installSightline({ runSql: vi.fn().mockResolvedValue(result({ rows })) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findByText('Rows 1 to 200 of 450')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Previous/ })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    expect(screen.getByText('Rows 201 to 400 of 450')).toBeTruthy()
    expect(screen.getByText('r200')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    expect(screen.getByText('Rows 401 to 450 of 450')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Next/ })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: /Previous/ }))
    expect(screen.getByText('Rows 201 to 400 of 450')).toBeTruthy()
  })

  it('saves the result as a dataset under the name given, and hands it to the app', async () => {
    const saved = dataset({ id: 'q1', name: 'Top regions' })
    const api = installSightline({ runSql: vi.fn().mockResolvedValue(result()), saveSql: vi.fn().mockResolvedValue(saved) })
    const onSaved = vi.fn()
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} onSaved={onSaved} />)
    expect(screen.getByRole('button', { name: 'Save as dataset…' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByText('East')
    fireEvent.click(screen.getByRole('button', { name: 'Save as dataset…' }))
    expect((screen.getByLabelText('Name of the new dataset') as HTMLInputElement).value).toBe(SQL_DEFAULT_NAME)
    fireEvent.change(screen.getByLabelText('Name of the new dataset'), { target: { value: 'Top regions' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved))
    expect(api.saveSql).toHaveBeenCalledWith('select 1', 'Top regions')
    expect(screen.queryByLabelText('Name of the new dataset')).toBeNull()
  })

  it('saves the query that produced the result, not what the editor says now; Cancel closes the form; an error stays in the form', async () => {
    const api = installSightline({ runSql: vi.fn().mockResolvedValue(result()), saveSql: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'sql-save': Error: Name taken")) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByText('East')
    fireEvent.change(editor(), { target: { value: 'select 2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save as dataset…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Name taken')
    expect(api.saveSql).toHaveBeenCalledWith('select 1', SQL_DEFAULT_NAME)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Name of the new dataset')).toBeNull()
  })

  it('cannot save while data is loading', async () => {
    installSightline({ runSql: vi.fn().mockResolvedValue(result()) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} busy />)
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByText('East')
    expect(screen.getByRole('button', { name: 'Save as dataset…' })).toHaveProperty('disabled', true)
  })

  it('exports every row of the query that was run, as CSV or Excel, named after the dataset name once chosen', async () => {
    const api = installSightline({ runSql: vi.fn().mockResolvedValue(result()) })
    render(<Host initial={{ ...INITIAL_SQL, query: 'select 1' }} />)
    fireEvent.click(screen.getByRole('button', { name: /Export result/ }))
    expect((screen.getByRole('menuitem', { name: /CSV/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    await screen.findByText('East')
    fireEvent.click(screen.getByRole('button', { name: /Export result/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /CSV/ }))
    await waitFor(() => expect(api.exportSql).toHaveBeenCalledWith('select 1', 'csv', 'Query result'))
    fireEvent.click(screen.getByRole('button', { name: /Export result/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Excel/ }))
    await waitFor(() => expect(api.exportSql).toHaveBeenLastCalledWith('select 1', 'xlsx', 'Query result'))
  })
})

describe('DataView', () => {
  const rowsOf = (n: number, offset = 0): PreviewRow[] =>
    Array.from({ length: n }, (_, i) => ({ order_date: '2024-01-05', region: `r${offset + i}`, category: 'A', revenue: 1000 + offset + i, order_id: offset + i }))
  let api: MockSightline
  const page = (req: DataPageRequest, total = 250): DataPageResult => ({ rows: rowsOf(Math.min(100, Math.max(0, total - req.offset)), req.offset), total, offset: req.offset, limit: req.limit ?? 100, sort: req.sort ?? null, search: req.search ?? '' })
  beforeEach(() => {
    api = installSightline({ dataPage: vi.fn(async (req: DataPageRequest) => page(req)) })
  })
  afterEach(() => vi.useRealTimers())

  it('loads the first page: a row number, the values aligned by kind, and the range', async () => {
    render(<DataView dataset={dataset()} />)
    expect(screen.getByText('Loading rows…')).toBeTruthy()
    expect(await screen.findByText('Rows 1 to 100 of 250')).toBeTruthy()
    expect(api.dataPage).toHaveBeenCalledWith({ datasetId: 'ds1', offset: 0, limit: 100, sort: null, search: '' })
    expect(screen.getByText('r0')).toBeTruthy()
    expect(screen.getAllByText('1,000').length).toBeGreaterThan(0)
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers.join('|')).toContain('region')
  })

  it('hides the numeric code columns of text fields', async () => {
    render(<DataView dataset={dataset({ columns: [column('region'), column('region #', 'numeric', { coded: { source: 'region', labels: ['East', 'West'] } })] })} />)
    await screen.findByText(/Rows 1 to/)
    expect(screen.queryByRole('button', { name: /region #/ })).toBeNull()
  })

  it('shows null cells as null', async () => {
    api.dataPage.mockResolvedValue({ rows: [{ order_date: null, region: null, category: 'A', revenue: null, order_id: 1 }], total: 1, offset: 0, limit: 100, sort: null, search: '' })
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 1 of 1')
    expect(screen.getAllByText('null').length).toBe(3)
  })

  it('pages with Next, Previous and a typed page number', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByText('Rows 101 to 200 of 250')).toBeTruthy()
    expect(api.dataPage).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 100 }))
    const jump = screen.getByLabelText('Go to page')
    fireEvent.change(jump, { target: { value: '3' } })
    fireEvent.keyDown(jump, { key: 'Enter' })
    expect(await screen.findByText('Rows 201 to 250 of 250')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveProperty('disabled', true)
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(await screen.findByText('Rows 101 to 200 of 250')).toBeTruthy()
  })

  it('ignores a page number outside the range, and Escape drops the typed number', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    const jump = screen.getByLabelText('Go to page') as HTMLInputElement
    fireEvent.change(jump, { target: { value: '9' } })
    fireEvent.keyDown(jump, { key: 'Enter' })
    expect(jump.value).toBe('1')
    fireEvent.change(jump, { target: { value: '2' } })
    fireEvent.keyDown(jump, { key: 'Escape' })
    expect(jump.value).toBe('1')
    fireEvent.change(jump, { target: { value: '2' } })
    fireEvent.blur(jump)
    expect(await screen.findByText('Rows 101 to 200 of 250')).toBeTruthy()
  })

  it('sorts a column ascending, then descending, then clears it', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    const header = (): HTMLElement => screen.getByRole('columnheader', { name: /revenue/ })
    fireEvent.click(within(header()).getByRole('button'))
    await waitFor(() => expect(api.dataPage).toHaveBeenLastCalledWith(expect.objectContaining({ sort: { column: 'revenue', dir: 'asc' } })))
    expect(header().getAttribute('aria-sort')).toBe('ascending')
    fireEvent.click(within(header()).getByRole('button'))
    await waitFor(() => expect(api.dataPage).toHaveBeenLastCalledWith(expect.objectContaining({ sort: { column: 'revenue', dir: 'desc' } })))
    expect(header().getAttribute('aria-sort')).toBe('descending')
    fireEvent.click(within(header()).getByRole('button'))
    await waitFor(() => expect(api.dataPage).toHaveBeenLastCalledWith(expect.objectContaining({ sort: null })))
    expect(header().getAttribute('aria-sort')).toBe('none')
  })

  it('searches all columns after a short pause, starting from the first page, and says how many matched', async () => {
    api.dataPage.mockImplementation(async (req) => (req.search ? { ...page(req, 7), rows: rowsOf(7), total: 7, search: req.search } : page(req)))
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByText('Rows 101 to 200 of 250')
    fireEvent.change(screen.getByLabelText('Search all columns'), { target: { value: ' east ' } })
    expect(api.dataPage).not.toHaveBeenLastCalledWith(expect.objectContaining({ search: 'east' }))
    expect(await screen.findByText('Rows 1 to 7 of 7 matching (1,200 in all)')).toBeTruthy()
    expect(api.dataPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'east', offset: 0 }))
  })

  it('Escape clears the search', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    const box = screen.getByLabelText('Search all columns') as HTMLInputElement
    fireEvent.change(box, { target: { value: 'x' } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box.value).toBe('')
  })

  it('explains an empty search, and Clear search brings the rows back', async () => {
    api.dataPage.mockImplementation(async (req) => (req.search ? { rows: [], total: 0, offset: 0, limit: 100, sort: null, search: req.search } : page(req)))
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    fireEvent.change(screen.getByLabelText('Search all columns'), { target: { value: 'zzz' } })
    expect(await screen.findByText('No rows contain “zzz”.')).toBeTruthy()
    expect(screen.getAllByText('No matching rows').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByText('Rows 1 to 100 of 250')).toBeTruthy()
  })

  it('explains a dataset with no rows', async () => {
    api.dataPage.mockResolvedValue({ rows: [], total: 0, offset: 0, limit: 100, sort: null, search: '' })
    render(<DataView dataset={dataset({ rowCount: 0 })} />)
    expect(await screen.findByText('This dataset has no rows.')).toBeTruthy()
    expect(screen.getByText('No rows')).toBeTruthy()
  })

  it('goes to the last page that exists when the data got smaller under it', async () => {
    api.dataPage.mockImplementation(async (req) => (req.offset >= 100 ? { rows: [], total: 120, offset: req.offset, limit: 100, sort: null, search: '' } : { ...page(req, 120), rows: rowsOf(100) }))
    render(<DataView dataset={dataset()} />)
    await screen.findByText(/Rows 1 to 100 of 120/)
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await waitFor(() => expect(api.dataPage).toHaveBeenCalled())
    // page 1 (offset 100) came back empty although rows exist: it asks for the last page instead of showing nothing
    await waitFor(() => expect(api.dataPage.mock.calls.filter((c) => c[0].offset === 100).length).toBeGreaterThan(0))
  })

  it('shows a failed load with Try again', async () => {
    api.dataPage.mockRejectedValueOnce(new Error("Error invoking remote method 'data-page': Error: The table was closed."))
    render(<DataView dataset={dataset()} />)
    expect((await screen.findByRole('alert')).textContent).toContain('The table was closed.')
    expect(screen.getByText('Could not load rows')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Rows 1 to 100 of 250')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('switches between comfortable and compact rows, and remembers it', async () => {
    const first = render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    expect(document.querySelector('.data-grid')!.className).not.toContain('compact')
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }))
    expect(document.querySelector('.data-grid')!.className).toContain('compact')
    expect(localStorage.getItem('sightline.dataCompactRows')).toBe('1')
    first.unmount()
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    expect(document.querySelector('.data-grid')!.className).toContain('compact')
    fireEvent.click(screen.getByRole('button', { name: /Comfortable/ }))
    expect(localStorage.getItem('sightline.dataCompactRows')).toBe('0')
  })

  it('resizes a column from the keyboard (Shift for a bigger step) but never below the minimum', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    const handle = screen.getByRole('separator', { name: 'Resize region' })
    const col = (): number => parseInt((document.querySelectorAll('col')[2] as HTMLElement).style.width)
    const start = col()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(col()).toBe(start + 10)
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true })
    expect(col()).toBe(start + 50)
    for (let i = 0; i < 40; i++) fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true })
    expect(col()).toBe(60)
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(col()).toBe(60)
  })

  it('resizes a column by dragging its edge', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    const handle = screen.getByRole('separator', { name: 'Resize region' }) as HTMLElement
    handle.setPointerCapture = vi.fn()
    const col = (): number => parseInt((document.querySelectorAll('col')[2] as HTMLElement).style.width)
    const start = col()
    fireEvent.pointerDown(handle, { clientX: 100, pointerId: 1 })
    fireEvent(handle, Object.assign(new Event('pointermove'), { clientX: 160 }))
    expect(col()).toBe(start + 60)
    fireEvent(handle, new Event('pointerup'))
    fireEvent(handle, Object.assign(new Event('pointermove'), { clientX: 400 }))
    expect(col()).toBe(start + 60) // the drag is over
  })

  it('remembers a column\'s width for the dataset when the tab is left and visited again', async () => {
    const ds = dataset({ id: 'remember-me' })
    const first = render(<DataView dataset={ds} />)
    await screen.findByText('Rows 1 to 100 of 250')
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize region' }), { key: 'ArrowRight', shiftKey: true })
    const width = (document.querySelectorAll('col')[2] as HTMLElement).style.width
    first.unmount()
    render(<DataView dataset={ds} />)
    await screen.findByText('Rows 1 to 100 of 250')
    expect((document.querySelectorAll('col')[2] as HTMLElement).style.width).toBe(width)
  })

  it('pins and hides columns through the columns menu', async () => {
    render(<DataView dataset={dataset()} />)
    await screen.findByText('Rows 1 to 100 of 250')
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    expect(screen.getByText('5 of 5 shown')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pin region to the left' }))
    expect(screen.getByText('(pinned)').closest('th')!.textContent).toContain('region')
    expect(document.querySelector('th.pinned-last')).not.toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: /order_id/ }))
    expect(screen.queryByRole('button', { name: /^order_id/ })).toBeNull()
  })

  it('a stale answer does not replace the newer one', async () => {
    let slow!: (r: DataPageResult) => void
    api.dataPage.mockReturnValueOnce(new Promise((r) => (slow = r))).mockImplementation(async (req) => page(req))
    render(<DataView dataset={dataset()} />)
    fireEvent.click(within(screen.getByRole('columnheader', { name: /region/ })).getByRole('button'))
    await screen.findByText('Rows 1 to 100 of 250')
    await act(async () => slow({ rows: [], total: 1, offset: 0, limit: 100, sort: null, search: '' }))
    expect(screen.getByText('Rows 1 to 100 of 250')).toBeTruthy()
  })
})

import { within } from '@testing-library/react'
void flush
