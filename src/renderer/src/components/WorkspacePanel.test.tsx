// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { dbSourceOf } from '../../../shared/database'
import type { WorkspaceDataset } from '../../../shared/workspace'
import type { Unresolved } from '../lib/workspaceState'
import { MissingFiles, WorkspaceBar } from './WorkspacePanel'

describe('WorkspaceBar', () => {
  const props = { name: null, dirty: false, busy: false, onOpen: () => undefined, onSave: () => undefined, onSaveAs: () => undefined }

  it('calls an unsaved workspace "Untitled workspace"', () => {
    render(<WorkspaceBar {...props} />)
    expect(screen.getByText('Untitled workspace')).toBeTruthy()
  })

  it('shows the file name and flags unsaved changes', () => {
    const { rerender } = render(<WorkspaceBar {...props} name="q3.sightline" />)
    expect(screen.getByText('q3.sightline')).toBeTruthy()
    expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull()
    rerender(<WorkspaceBar {...props} name="q3.sightline" dirty />)
    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeTruthy()
  })

  it('wires Open, Save and Save as, and disables them while busy', () => {
    const onOpen = vi.fn()
    const onSave = vi.fn()
    const onSaveAs = vi.fn()
    const { rerender } = render(<WorkspaceBar {...props} onOpen={onOpen} onSave={onSave} onSaveAs={onSaveAs} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save as…' }))
    expect([onOpen, onSave, onSaveAs].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
    rerender(<WorkspaceBar {...props} busy />)
    for (const b of screen.getAllByRole('button')) expect(b.hasAttribute('disabled')).toBe(true)
  })
})

const file: Unresolved = { entry: { id: 'a', source: { kind: 'file', path: 'C:\\data\\sales.csv' } } as WorkspaceDataset, status: 'missing' }
const url: Unresolved = { entry: { id: 'b', source: { kind: 'url', url: 'https://example.com/data.csv' } } as WorkspaceDataset, status: 'error', message: 'Could not download' }
const db: Unresolved = {
  entry: { id: 'c', source: dbSourceOf({ connection: { engine: 'sqlite', path: 'C:\\x\\shop.db' }, table: { table: 'orders' } }) } as WorkspaceDataset,
  status: 'error',
  message: 'No password this session'
}
const join: Unresolved = { entry: { id: 'd', source: { kind: 'join' } } as WorkspaceDataset, status: 'unsupported', message: 'Open the files it reads first' }

describe('MissingFiles', () => {
  const handlers = () => ({ onLocate: vi.fn(), onRetry: vi.fn(), onConnect: vi.fn(), onDismiss: vi.fn() })

  it('renders nothing when everything loaded or was skipped', () => {
    const { container, rerender } = render(<MissingFiles items={[]} busy={false} {...handlers()} />)
    expect(container.firstChild).toBeNull()
    rerender(<MissingFiles items={[{ ...file, skipped: true }]} busy={false} {...handlers()} />)
    expect(container.firstChild).toBeNull()
  })

  it('offers Locate for a missing file, with its default reason', () => {
    const h = handlers()
    render(<MissingFiles items={[file]} busy={false} {...h} />)
    expect(screen.getByText('File not found')).toBeTruthy()
    expect(screen.queryByText('Try again')).toBeNull()
    expect(screen.queryByText('Connect…')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Locate…' }))
    expect(h.onLocate).toHaveBeenCalledWith(file)
  })

  it('offers Try again for a web address, and Connect for a database table', () => {
    const h = handlers()
    render(<MissingFiles items={[url, db]} busy={false} {...h} />)
    expect(screen.queryByText('Locate…')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect…' }))
    expect(h.onRetry).toHaveBeenCalledWith(url)
    expect(h.onConnect).toHaveBeenCalledWith(db)
    expect(screen.getByText('Could not download')).toBeTruthy()
  })

  it('offers only Skip for a join, which is rebuilt from the files it reads', () => {
    const h = handlers()
    render(<MissingFiles items={[join]} busy={false} {...h} />)
    expect(screen.queryByText('Locate…')).toBeNull()
    expect(screen.queryByText('Try again')).toBeNull()
    expect(screen.queryByText('Connect…')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
    expect(h.onDismiss).toHaveBeenCalledWith(join)
  })

  it('disables the actions that start an import while one is running, but not Skip', () => {
    render(<MissingFiles items={[file]} busy {...handlers()} />)
    expect(screen.getByRole('button', { name: 'Locate…' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Skip' }).hasAttribute('disabled')).toBe(false)
  })
})
