// Progress and cancel of an import operation, between the database layer and the window (importIpc.ts).
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emit, makeSender, resetElectron } from './testing/electronMock'

vi.mock('electron', async () => (await import('./testing/electronMock')).electronModule)
const importFile = vi.hoisted(() => vi.fn())
vi.mock('./db', () => ({ importFile }))

import { beginImport, IMPORT_EVENT, registerImportIpc } from './importIpc'
import * as electronMock from './testing/electronMock'

const progress = { phase: 'reading' as const, fraction: 0.5, rows: 10, elapsedMs: 5 }

beforeEach(() => {
  resetElectron()
  importFile.mockReset()
  importFile.mockImplementation(async (_p: string, _s: unknown, o: { onProgress?: (p: typeof progress) => void }) => {
    o.onProgress?.(progress)
    return { id: 'ds' }
  })
})

describe('beginImport', () => {
  it('gives every operation its own id', () => {
    const a = beginImport(null, 1)
    const b = beginImport(null, 1)
    expect(a.id).not.toBe(b.id)
    a.end()
    b.end()
  })

  it('sends progress to the window with the file name and its place in the batch', async () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 2)
    await op.importFile(join('data', 'a.csv'))
    await op.importFile(join('data', 'b.csv'))
    const events = owner.send.mock.calls.map((c) => c[1])
    expect(owner.send.mock.calls[0][0]).toBe(IMPORT_EVENT)
    expect(events[0]).toMatchObject({ op: op.id, file: 'a.csv', index: 1, count: 2, phase: 'reading', fraction: 0.5 })
    expect(events[1]).toMatchObject({ file: 'b.csv', index: 2, count: 2 })
    op.end()
  })

  it('uses the label, or the origin name, instead of the file name, and keeps its place after a download', async () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 1)
    await op.importFile(join('tmp', 'x.csv'), undefined, { label: 'book.xlsx / Sales' })
    await op.importFile(join('tmp', 'y.csv'), undefined, { origin: { name: 'orders.csv' } as never, afterDownload: true })
    const [first, second] = owner.send.mock.calls.map((c) => c[1])
    expect(first.file).toBe('book.xlsx / Sales')
    expect(second.file).toBe('orders.csv')
    expect(second.index).toBe(1) // afterDownload: the file keeps the place the download took, and index never passes the count
    op.end()
  })

  it('never reports a place past the count, and calls the caller\'s own progress hook too', async () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 1)
    const hook = vi.fn()
    await op.importFile('a.csv')
    await op.importFile('b.csv', undefined, { onProgress: hook })
    expect(owner.send.mock.calls[1][1].index).toBe(1)
    expect(hook).toHaveBeenCalledWith(progress)
    op.end()
  })

  it('does not send to a window that is gone, or when there is no window', async () => {
    const owner = makeSender()
    owner.isDestroyed.mockReturnValue(true)
    const op = beginImport(owner as never, 1)
    await op.importFile('a.csv')
    op.report(progress, 'x')
    expect(owner.send).not.toHaveBeenCalled()
    const none = beginImport(null, 1)
    await none.importFile('a.csv')
    none.report(progress, 'x')
    op.end()
    none.end()
  })

  it('report() shows work before the file import (a download); startsFile takes the next place', () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 3)
    op.report({ phase: 'downloading', fraction: null, rows: null, elapsedMs: 1, bytes: 5, totalBytes: null }, 'https://x/y.csv', true)
    op.report({ phase: 'downloading', fraction: null, rows: null, elapsedMs: 2, bytes: 9, totalBytes: null }, 'https://x/y.csv')
    expect(owner.send.mock.calls.map((c) => c[1].index)).toEqual([1, 1])
    expect(owner.send.mock.calls[0][1]).toMatchObject({ file: 'https://x/y.csv', count: 3, phase: 'downloading' })
    op.end()
  })

  it('stops reporting once canceled, and hands the abort signal to the import', async () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 1)
    op.cancel()
    expect(op.signal.aborted).toBe(true)
    op.report(progress, 'x')
    expect(owner.send).not.toHaveBeenCalled()
    await op.importFile('a.csv')
    expect(importFile.mock.calls[0][2].signal).toBe(op.signal)
    op.end()
  })

  it('counts at least one file, so "1 of 0" is never shown', async () => {
    const owner = makeSender()
    const op = beginImport(owner as never, 0)
    await op.importFile('a.csv')
    expect(owner.send.mock.calls[0][1]).toMatchObject({ index: 1, count: 1 })
    op.end()
  })
})

describe('cancel-import', () => {
  it('cancels the operation, for the window that started it only', () => {
    registerImportIpc()
    const owner = electronMock.sender
    const op = beginImport(owner as never, 1)
    emit('cancel-import', op.id)
    expect(op.signal.aborted).toBe(true)

    const other = beginImport({ id: 99 } as never, 1) // belongs to another window
    emit('cancel-import', other.id)
    expect(other.signal.aborted).toBe(false)
    op.end()
    other.end()
  })

  it('ignores an id that is not a known string, and an operation that has ended', () => {
    registerImportIpc()
    const op = beginImport(electronMock.sender as never, 1)
    op.end()
    emit('cancel-import', op.id)
    expect(op.signal.aborted).toBe(false)
    emit('cancel-import', 42)
    emit('cancel-import', undefined)
    emit('cancel-import', 'op-none')
  })
})
