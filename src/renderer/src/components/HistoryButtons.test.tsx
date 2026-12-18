// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { HistoryButtons } from './HistoryButtons'

const base = { canUndo: true, canRedo: true, undoLabel: 'Change chart type', redoLabel: 'Pin chart', busy: false }

describe('HistoryButtons', () => {
  it('names what the next undo and redo do', () => {
    render(<HistoryButtons {...base} onUndo={() => undefined} onRedo={() => undefined} />)
    expect(screen.getByRole('button', { name: 'Undo Change chart type' }).getAttribute('title')).toBe('Undo Change chart type (Ctrl+Z)')
    expect(screen.getByRole('button', { name: 'Redo Pin chart' }).getAttribute('title')).toBe('Redo Pin chart (Ctrl+Shift+Z)')
  })

  it('calls back on click', () => {
    const onUndo = vi.fn()
    const onRedo = vi.fn()
    render(<HistoryButtons {...base} onUndo={onUndo} onRedo={onRedo} />)
    fireEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Redo/ }))
    expect(onUndo).toHaveBeenCalledTimes(1)
    expect(onRedo).toHaveBeenCalledTimes(1)
  })

  it('marks an empty history aria-disabled (not disabled, so focus is kept) and ignores clicks', () => {
    const onUndo = vi.fn()
    const onRedo = vi.fn()
    render(<HistoryButtons {...base} canUndo={false} canRedo={false} onUndo={onUndo} onRedo={onRedo} />)
    const undo = screen.getByRole('button', { name: 'Undo' })
    expect(undo.getAttribute('aria-disabled')).toBe('true')
    expect(undo.hasAttribute('disabled')).toBe(false)
    expect(undo.getAttribute('title')).toBe('Nothing to undo')
    fireEvent.click(undo)
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(onUndo).not.toHaveBeenCalled()
    expect(onRedo).not.toHaveBeenCalled()
  })

  it('pauses both while data loads', () => {
    const onUndo = vi.fn()
    render(<HistoryButtons {...base} busy onUndo={onUndo} onRedo={() => undefined} />)
    const undo = screen.getByRole('button', { name: /^Undo/ })
    expect(undo.getAttribute('aria-disabled')).toBe('true')
    expect(undo.getAttribute('title')).toBe('Undo is unavailable while data is loading')
    expect(screen.getByRole('button', { name: /^Redo/ }).getAttribute('title')).toBe('Redo is unavailable while data is loading')
    fireEvent.click(undo)
    expect(onUndo).not.toHaveBeenCalled()
  })
})
