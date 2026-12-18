// @vitest-environment happy-dom
// The dialog that previews a cleaning step from an Insights finding and applies it (REQ-INS cleaning scenarios).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleaningFix, CleaningPreview } from '../../../shared/cleaning'
import { SUPERSEDED_MARKER } from '../../../shared/queryChannel'
import { column, dataset } from '../testing/fixtures'
import { installSightline, type MockSightline } from '../testing/sightline'
import { CleaningDialog } from './CleaningDialog'

const ds = dataset({ columns: [column('region'), column('revenue', 'numeric'), column('order_date', 'temporal')] })
const okPreview = (extra: Partial<Extract<CleaningPreview, { ok: true }>> = {}): CleaningPreview => ({ ok: true, rowsBefore: 1000, rowsAfter: 934, cellsChanged: 0, examples: [], warnings: [], ...extra })

const dedupe: CleaningFix = { label: 'Remove duplicate rows…', step: { kind: 'removeDuplicates' } }
const fillFix = (column: string, extra: Record<string, unknown> = {}): CleaningFix => ({ label: `Fill empty ${column}…`, step: { kind: 'fillMissing', column, with: 'median', ...extra } as CleaningFix['step'] })

let api: MockSightline
function setup(fix: CleaningFix, onApply = vi.fn().mockResolvedValue(null)) {
  const onClose = vi.fn()
  const view = render(<CleaningDialog dataset={ds} fix={fix} onApply={onApply} onClose={onClose} />)
  return { onApply, onClose, ...view }
}
/** Lets the 250 ms debounce pass and the preview come back. */
const settle = async (): Promise<void> => void (await act(async () => void (await new Promise((r) => setTimeout(r, 320)))))
const apply = (): HTMLButtonElement => screen.getByRole('button', { name: /Apply/ }) as HTMLButtonElement

beforeEach(() => {
  api = installSightline({ previewCleaning: vi.fn().mockResolvedValue(okPreview()) })
})
afterEach(() => vi.restoreAllMocks())

describe('the preview', () => {
  it('is titled after the fix, says what the step does, and checks before showing anything', async () => {
    setup(dedupe)
    expect(screen.getByRole('dialog', { name: 'Remove duplicate rows' })).toBeTruthy()
    expect(screen.getByText(/Your file on disk is never changed/)).toBeTruthy()
    expect(screen.getByText(/Checking what would change/)).toBeTruthy()
    expect(apply().disabled).toBe(true)
    await settle()
    expect(api.previewCleaning).toHaveBeenCalledTimes(1)
    expect(api.previewCleaning).toHaveBeenCalledWith('ds1', { kind: 'removeDuplicates' }, expect.stringMatching(/^cleaning-/))
  })

  it('shows the row change with a real minus sign, and the cells changed', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 1000, rowsAfter: 934, cellsChanged: 12 }))
    setup(dedupe)
    await settle()
    expect(screen.getByText(/1,000 → 934/)).toBeTruthy()
    expect(screen.getByText('(−66)')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(apply().disabled).toBe(false)
  })

  it('shows a plus for added rows', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 10, rowsAfter: 12 }))
    setup(dedupe)
    await settle()
    expect(screen.getByText('(+2)')).toBeTruthy()
  })

  it('says nothing would change, and does not allow applying', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 10, rowsAfter: 10, cellsChanged: 0 }))
    setup(dedupe)
    await settle()
    expect(screen.getByText('(no change)')).toBeTruthy()
    expect(screen.getByText('Nothing would change, so there is nothing to apply.')).toBeTruthy()
    expect(apply().disabled).toBe(true)
  })

  it('applies when cells change even though the row count does not', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 10, rowsAfter: 10, cellsChanged: 3 }))
    setup(dedupe)
    await settle()
    expect(apply().disabled).toBe(false)
  })

  it('lists before and after examples, marking spaces at either end and empty values', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ cellsChanged: 3, examples: [{ before: ' North ', after: 'North', rows: 3 }, { before: '', after: 'Unknown', rows: 1200 }, { before: 'x', after: '(empty)', rows: 1 }] }))
    setup(fillFix('region', { with: 'value', value: 'Unknown' }))
    await settle()
    expect(screen.getByRole('table').querySelector('caption')!.textContent).toBe('Examples')
    expect(screen.getByText('Before')).toBeTruthy()
    expect(screen.getByTitle('Spaces before the text').textContent).toBe('·')
    expect(screen.getByTitle('Spaces after the text').textContent).toBe('·')
    expect(screen.getAllByText('(empty)').length).toBe(2)
    expect(screen.getByText('1,200')).toBeTruthy()
  })

  it('marks tabs and line breaks too', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ cellsChanged: 1, examples: [{ before: '\tA\n', after: 'A', rows: 1 }] }))
    setup(dedupe)
    await settle()
    expect(screen.getByTitle('Spaces before the text').textContent).toBe('⇥')
    expect(screen.getByTitle('Spaces after the text').textContent).toBe('↵')
  })

  it('lists the rows to remove, without an After column', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ examples: [{ before: 'a | b', after: '(removed)', rows: 2 }, { before: 'c | d', after: '(removed)', rows: 3 }] }))
    setup(dedupe)
    await settle()
    expect(screen.getByRole('table').querySelector('caption')!.textContent).toBe('Rows that would be removed')
    expect(screen.queryByText('After')).toBeNull()
    expect(screen.getByText('Copies')).toBeTruthy()
    expect(screen.getByRole('table').className).toContain('removal')
  })

  it('shows the warnings', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ warnings: ['3 values could not be read as dates.'] }))
    setup(dedupe)
    await settle()
    expect(screen.getByText('3 values could not be read as dates.')).toBeTruthy()
  })

  it('shows an error the engine gave, and does not allow applying', async () => {
    api.previewCleaning.mockResolvedValue({ ok: false, error: 'No column named region.' })
    setup(dedupe)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('No column named region.')
    expect(apply().disabled).toBe(true)
  })

  it('shows a failure to ask, without the remote-call wrapper', async () => {
    api.previewCleaning.mockRejectedValue(new Error("Error invoking remote method 'cleaning:preview': Error: out of memory"))
    setup(dedupe)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('out of memory')
  })

  it('shows a failure that is not an Error as text', async () => {
    api.previewCleaning.mockRejectedValue('plain failure')
    setup(dedupe)
    await settle()
    expect(screen.getByRole('alert').textContent).toBe('plain failure')
  })

  it('says nothing when the check was superseded by a newer one', async () => {
    api.previewCleaning.mockRejectedValue(new Error(`${SUPERSEDED_MARKER} by a newer query`))
    setup(dedupe)
    await settle()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText(/Checking what would change/)).toBeTruthy()
  })

  it('cancels the check and does not show it when the dialog closes', async () => {
    let answer!: (p: CleaningPreview) => void
    api.previewCleaning.mockReturnValue(new Promise((r) => (answer = r)))
    const { unmount } = setup(dedupe)
    await settle()
    const channel = api.previewCleaning.mock.calls[0][2]
    unmount()
    expect(api.cancelQueries).toHaveBeenCalledWith(channel)
    await act(async () => answer(okPreview()))
  })
})

describe('the fill options', () => {
  it('offers the average, median and most common value for a number column, starting with the suggestion', async () => {
    setup(fillFix('revenue', { with: 'mean' }))
    const select = screen.getByLabelText(/Fill empty revenue with/) as HTMLSelectElement
    expect(select.value).toBe('mean')
    expect([...select.options].map((o) => o.value)).toEqual(['median', 'mean', 'mostCommon', 'value'])
    expect([...select.options].map((o) => o.textContent)).toEqual(['The median', 'The average', 'The most common value', 'A value I type'])
    await settle()
    expect(api.previewCleaning).toHaveBeenLastCalledWith('ds1', { kind: 'fillMissing', column: 'revenue', with: 'mean' }, expect.any(String))
  })

  it('offers only a typed value and the most common one for a text column', () => {
    setup(fillFix('region', { with: 'mostCommon' }))
    expect([...(screen.getByLabelText(/Fill empty region with/) as HTMLSelectElement).options].map((o) => o.value)).toEqual(['value', 'mostCommon'])
  })

  it('checks again for the new choice, and shows only the answer for it', async () => {
    setup(fillFix('revenue'))
    await settle()
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 5, rowsAfter: 5, cellsChanged: 9 }))
    fireEvent.change(screen.getByLabelText(/Fill empty revenue with/), { target: { value: 'mean' } })
    expect(screen.getByText(/Checking what would change/)).toBeTruthy()
    await settle()
    expect(api.previewCleaning).toHaveBeenLastCalledWith('ds1', { kind: 'fillMissing', column: 'revenue', with: 'mean' }, expect.any(String))
    expect(screen.getByText('9')).toBeTruthy()
  })

  it('asks for a value, and previews nothing until one is typed', async () => {
    setup(fillFix('region', { with: 'value' }))
    expect(screen.getByText('Type a value to see what would change.')).toBeTruthy()
    expect((screen.getByLabelText('Value') as HTMLInputElement).placeholder).toBe('Unknown')
    expect(apply().disabled).toBe(true)
    await settle()
    expect(api.previewCleaning).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '  Other ' } })
    await settle()
    expect(api.previewCleaning).toHaveBeenCalledWith('ds1', { kind: 'fillMissing', column: 'region', with: 'value', value: 'Other' }, expect.any(String))
  })

  it('sends a number typed for a number column as a number, and a date column suggests the date form', async () => {
    setup(fillFix('revenue', { with: 'value', value: '' }))
    expect((screen.getByLabelText('Value') as HTMLInputElement).placeholder).toBe('0')
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: '12.5' } })
    await settle()
    expect(api.previewCleaning).toHaveBeenLastCalledWith('ds1', { kind: 'fillMissing', column: 'revenue', with: 'value', value: 12.5 }, expect.any(String))
    fireEvent.change(screen.getByLabelText('Value'), { target: { value: 'n/a' } })
    await settle()
    expect(api.previewCleaning).toHaveBeenLastCalledWith('ds1', { kind: 'fillMissing', column: 'revenue', with: 'value', value: 'n/a' }, expect.any(String))
  })

  it('asks for a date in the date form for a date column', () => {
    setup(fillFix('order_date', { with: 'value' }))
    expect(screen.getByText('Type a date, such as 2024-01-31, to see what would change.')).toBeTruthy()
    expect((screen.getByLabelText('Value') as HTMLInputElement).placeholder).toBe('YYYY-MM-DD')
  })

  it('a step that has no options (removing duplicates) shows none', () => {
    setup(dedupe)
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('applying', () => {
  it('adds the step that was previewed and closes', async () => {
    const { onApply, onClose } = setup(dedupe)
    await settle()
    fireEvent.click(apply())
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(onApply).toHaveBeenCalledWith({ kind: 'removeDuplicates' })
  })

  it('applies the options that were chosen, not the suggestion', async () => {
    const { onApply } = setup(fillFix('revenue'))
    fireEvent.change(screen.getByLabelText(/Fill empty revenue with/), { target: { value: 'mostCommon' } })
    await settle()
    fireEvent.click(apply())
    await waitFor(() => expect(onApply).toHaveBeenCalledWith({ kind: 'fillMissing', column: 'revenue', with: 'mostCommon' }))
  })

  it('shows what went wrong and stays open', async () => {
    const { onClose } = setup(dedupe, vi.fn().mockResolvedValue('The step could not be saved.'))
    await settle()
    fireEvent.click(apply())
    expect(await screen.findByText('The step could not be saved.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect(apply().disabled).toBe(false)
  })

  it('shows a thrown error without the remote-call wrapper', async () => {
    const { onClose } = setup(dedupe, vi.fn().mockRejectedValue(new Error("Error invoking remote method 'cleaning:set': Error: disk full")))
    await settle()
    fireEvent.click(apply())
    expect(await screen.findByText('disk full')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('cannot be closed while it applies, then can be', async () => {
    let done!: (v: string | null) => void
    const { onClose } = setup(dedupe, vi.fn().mockReturnValue(new Promise((r) => (done = r))))
    await settle()
    fireEvent.click(apply())
    expect(await screen.findByRole('button', { name: 'Applying…' })).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.mouseDown(document.querySelector('.modal-backdrop')!)
    expect(onClose).not.toHaveBeenCalled()
    await act(async () => done('Not saved.'))
    expect(await screen.findByText('Not saved.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('applies with Ctrl+Enter, and not with a plain Enter', async () => {
    const { onApply } = setup(dedupe)
    await settle()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' })
    expect(onApply).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1))
  })

  it('does not apply with Ctrl+Enter while nothing would change', async () => {
    api.previewCleaning.mockResolvedValue(okPreview({ rowsBefore: 4, rowsAfter: 4 }))
    const { onApply } = setup(dedupe)
    await settle()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', ctrlKey: true })
    expect(onApply).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('closes with Cancel, Escape and a click on the backdrop, but not a click inside', async () => {
    const { onClose } = setup(dedupe)
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(document.querySelector('.modal-backdrop')!)
    await waitFor(() => expect(onClose.mock.calls.length).toBeGreaterThanOrEqual(3))
  })
})
