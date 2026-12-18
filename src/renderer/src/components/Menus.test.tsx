// @vitest-environment happy-dom
// The popover menus and the command palette.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { column } from '../testing/fixtures'
import { CommandPalette, type PaletteCommand } from './CommandPalette'
import { DataColumnsMenu } from './DataColumnsMenu'
import { ExportMenu, ExportNotice, useExport } from './ExportMenu'
import { AddDataButton, SettingsMenu } from './SidebarMenus'

afterEach(() => vi.useRealTimers())

describe('AddDataButton', () => {
  const props = () => ({ busy: false, onOpenFiles: vi.fn(), onOpenUrl: vi.fn(), onOpenDatabase: vi.fn() })

  it('opens files with one click', () => {
    const p = props()
    render(<AddDataButton {...p} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open data…' }))
    expect(p.onOpenFiles).toHaveBeenCalledTimes(1)
  })

  it('lists the other sources behind the chevron, and each opens its dialog and closes the menu', () => {
    const p = props()
    render(<AddDataButton {...p} />)
    const toggle = screen.getByRole('button', { name: 'Other ways to open data' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: /Open from URL/ }))
    expect(p.onOpenUrl).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('menuitem', { name: /Open database/ }))
    expect(p.onOpenDatabase).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape (returning focus to the chevron), on Tab and on a click outside', () => {
    render(<AddDataButton {...props()} />)
    const toggle = screen.getByRole('button', { name: 'Other ways to open data' })
    fireEvent.click(toggle)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(toggle)
    fireEvent.click(toggle)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(toggle)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('moves between the menu items with the arrow keys', () => {
    render(<AddDataButton {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to open data' }))
    const [url, db] = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(url)
    fireEvent.keyDown(url, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(db)
    fireEvent.keyDown(db, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(url)
  })

  it('is disabled and says Loading… while an import runs', () => {
    render(<AddDataButton {...props()} busy />)
    expect((screen.getByRole('button', { name: 'Loading…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Other ways to open data' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('SettingsMenu', () => {
  it('holds the theme switch and the chart colors dialog behind Appearance', () => {
    const onChartColors = vi.fn()
    render(<SettingsMenu onChartColors={onChartColors} />)
    expect(screen.queryByRole('radiogroup', { name: 'Theme' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Appearance/ }))
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Chart colors…' }))
    expect(onChartColors).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('group', { name: 'Appearance' })).toBeNull()
  })
})

const cmds = (run: () => void = () => undefined): PaletteCommand[] => [
  { id: 'tab-data', group: 'Go to', title: 'Data', keys: 'Ctrl+1', run },
  { id: 'open', title: 'Open data files…', keywords: 'import csv', keys: 'Ctrl+O', run },
  { id: 'save', title: 'Save the workspace', run }
]

describe('CommandPalette', () => {
  it('is a labelled modal dialog with a combobox that has focus, listing every command', () => {
    render(<CommandPalette label="Command palette" placeholder="Type a command" commands={cmds()} onClose={() => undefined} />)
    expect(screen.getByRole('dialog', { name: 'Command palette' }).getAttribute('aria-modal')).toBe('true')
    const input = screen.getByRole('combobox', { name: 'Command palette' })
    expect(document.activeElement).toBe(input)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Go toDataCtrl+1', 'Open data files…Ctrl+O', 'Save the workspace'])
  })

  it('narrows the list as you type, also by keyword, and says when nothing matches', () => {
    render(<CommandPalette label="Command palette" placeholder="" commands={cmds()} onClose={() => undefined} />)
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'csv' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Open data files…Ctrl+O'])
    fireEvent.change(input, { target: { value: 'zzzz' } })
    expect(screen.queryAllByRole('option').length).toBe(0)
    expect(screen.getByText('Nothing matches “zzzz”.')).toBeTruthy()
  })

  it('shows its own message when there is nothing to choose from at all', () => {
    render(<CommandPalette label="Jump" placeholder="" commands={[]} empty="Open data first: there are no fields to jump to yet." onClose={() => undefined} />)
    expect(screen.getByText('Open data first: there are no fields to jump to yet.')).toBeTruthy()
  })

  it('moves the highlight with the arrow keys, wrapping at the ends', () => {
    render(<CommandPalette label="Command palette" placeholder="" commands={cmds()} onClose={() => undefined} />)
    const input = screen.getByRole('combobox')
    const selected = (): string => screen.getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true')?.textContent ?? ''
    expect(selected()).toContain('Data')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(selected()).toContain('Save the workspace')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(selected()).toContain('Data')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Home', ctrlKey: true })
    expect(selected()).toContain('Data')
  })

  it('closes first and then runs the chosen command, on Enter and on a click', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const onClose = vi.fn()
    render(<CommandPalette label="Command palette" placeholder="" commands={cmds(run)} onClose={onClose} />)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(1))
    expect(run).toHaveBeenCalledTimes(1)
    fireEvent.mouseDown(screen.getAllByRole('option')[1])
    act(() => void vi.advanceTimersByTime(1))
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('does nothing on Enter when nothing matches', () => {
    const run = vi.fn()
    const onClose = vi.fn()
    render(<CommandPalette label="Command palette" placeholder="" commands={cmds(run)} onClose={onClose} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzz' } })
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('closes with Escape, with the key that opened it, and with a click on the backdrop', () => {
    const onClose = vi.fn()
    render(<CommandPalette label="Command palette" placeholder="" commands={cmds()} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'k', ctrlKey: true })
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'j', ctrlKey: true })
    expect(onClose).toHaveBeenCalledTimes(3)
    fireEvent.mouseDown(screen.getByRole('presentation'))
    expect(onClose).toHaveBeenCalledTimes(4)
  })
})

describe('DataColumnsMenu', () => {
  const columns = [column('a'), column('b', 'numeric'), column('c', 'temporal')]
  /** The show/hide checkbox of a column (its label also holds a type glyph, so it is found by the name's title). */
  const shown = (name: string): HTMLInputElement => screen.getByTitle(name).closest('label')!.querySelector('input')!

  it('says how many columns are hidden or pinned on its button', () => {
    render(<DataColumnsMenu columns={columns} view={{ pinned: ['a'], hidden: ['c'] }} onChange={() => undefined} />)
    const button = screen.getByRole('button', { name: /Columns/ })
    expect(button.textContent).toContain('1 hidden')
    expect(button.textContent).toContain('1 pinned')
  })

  it('shows, hides and pins columns, and resets', () => {
    const onChange = vi.fn()
    render(<DataColumnsMenu columns={columns} view={{ pinned: [], hidden: ['c'] }} onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    expect(screen.getByText('2 of 3 shown')).toBeTruthy()
    fireEvent.click(shown('c'))
    expect(onChange).toHaveBeenLastCalledWith({ pinned: [], hidden: [] })
    fireEvent.click(shown('a'))
    expect(onChange).toHaveBeenLastCalledWith({ pinned: [], hidden: ['c', 'a'] })
    fireEvent.click(screen.getByRole('button', { name: 'Pin b to the left' }))
    expect(onChange).toHaveBeenLastCalledWith({ pinned: ['b'], hidden: ['c'] })
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(onChange).toHaveBeenLastCalledWith({ pinned: [], hidden: [] })
  })

  it('will not hide the last shown column', () => {
    render(<DataColumnsMenu columns={columns} view={{ pinned: [], hidden: ['b', 'c'] }} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    expect(shown('a').disabled).toBe(true)
  })

  it('has Reset disabled while there is nothing to reset', () => {
    render(<DataColumnsMenu columns={columns} view={{ pinned: [], hidden: [] }} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    expect((screen.getByRole('button', { name: 'Reset' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('offers a search box for wide tables only', () => {
    const wide = Array.from({ length: 12 }, (_, i) => column(`col_${i}`))
    const { unmount } = render(<DataColumnsMenu columns={columns} view={{ pinned: [], hidden: [] }} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    expect(screen.queryByLabelText('Find a column')).toBeNull()
    unmount()
    render(<DataColumnsMenu columns={wide} view={{ pinned: [], hidden: [] }} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /Columns/ }))
    fireEvent.change(screen.getByLabelText('Find a column'), { target: { value: 'col_11' } })
    expect(screen.getAllByRole('listitem').length).toBe(1)
    fireEvent.change(screen.getByLabelText('Find a column'), { target: { value: 'nope' } })
    expect(screen.getByText('No column matches “nope”.')).toBeTruthy()
  })

  it('closes on Escape (focus back on the button) and on a click outside', () => {
    render(<DataColumnsMenu columns={columns} view={{ pinned: [], hidden: [] }} onChange={() => undefined} />)
    const button = screen.getByRole('button', { name: /Columns/ })
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' })
    expect(screen.queryByRole('group')).toBeNull()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('group')).toBeNull()
  })
})

describe('ExportMenu', () => {
  it('lists the choices, runs the one picked and closes', () => {
    const csv = vi.fn()
    render(
      <ExportMenu
        busy={false}
        items={[
          { label: 'CSV', hint: 'All rows', onSelect: csv },
          { label: 'Excel', disabled: true, onSelect: () => undefined }
        ]}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Export/ }))
    expect((screen.getByRole('menuitem', { name: /Excel/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('menuitem', { name: /CSV/ }))
    expect(csv).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('says Exporting… and cannot be opened while a job runs', () => {
    render(<ExportMenu busy items={[]} />)
    expect((screen.getByRole('button', { name: 'Exporting…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('closes on Escape and on a click outside, and takes a custom label', () => {
    render(<ExportMenu busy={false} label="Save as" items={[{ label: 'CSV', onSelect: () => undefined }]} />)
    const button = screen.getByRole('button', { name: /Save as/ })
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('useExport and ExportNotice', () => {
  function Probe({ job }: { job: () => Promise<import('../../../shared/types').ExportResult> }): React.JSX.Element {
    const { busy, status, run, dismiss } = useExport()
    return (
      <>
        <button onClick={() => void run(job)}>go</button>
        <span data-testid="busy">{String(busy)}</span>
        <ExportNotice status={status} onDismiss={dismiss} />
      </>
    )
  }
  const go = async (job: () => Promise<import('../../../shared/types').ExportResult>): Promise<void> => {
    render(<Probe job={job} />)
    await act(async () => {
      fireEvent.click(screen.getByText('go'))
    })
  }

  it('reports where the file went and how many rows', async () => {
    await go(async () => ({ status: 'saved', file: 'C:\\out\\a.csv', rows: 1234, notes: [] }))
    expect(screen.getByRole('status').textContent).toContain('Saved 1,234 rows to C:\\out\\a.csv')
    expect(screen.getByTestId('busy').textContent).toBe('false')
  })

  it('uses the singular for one row, and warns with the notes when rows were left out', async () => {
    await go(async () => ({ status: 'saved', file: 'a.xlsx', rows: 1, notes: ['Excel holds 1,048,576 rows'] }))
    const notice = screen.getByRole('status')
    expect(notice.textContent).toContain('Saved 1 row to a.xlsx')
    expect(notice.textContent).toContain('Excel holds 1,048,576 rows')
    expect(notice.className).toContain('warn')
  })

  it('says nothing when the save dialog was closed', async () => {
    await go(async () => ({ status: 'canceled' }))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reports a failed export, and a thrown one with the IPC prefix removed', async () => {
    await go(async () => ({ status: 'failed', error: 'disk full' }))
    expect(screen.getByRole('alert').textContent).toContain('Export failed: disk full')
    fireEvent.click(screen.getByText('Dismiss'))
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByText('go'))
    })
  })

  it('cleans up the message of a rejected job', async () => {
    await go(() => Promise.reject(new Error("Error invoking remote method 'export-table': Error: no space")))
    expect(screen.getByRole('alert').textContent).toBe('Export failed: no spaceDismiss')
  })
})
