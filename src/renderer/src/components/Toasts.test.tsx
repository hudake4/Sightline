// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOAST_MIN_MS, toastDuration } from '../lib/toasts'
import { Toasts } from './Toasts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('Toasts', () => {
  it('renders nothing without notes', () => {
    const { container } = render(<Toasts notes={[]} onDismiss={() => undefined} />)
    expect(container.firstChild).toBeNull()
  })

  it('lists each note in a polite live region, with no "Dismiss all" for a single one', () => {
    render(<Toasts notes={['Saved a.sightline']} onDismiss={() => undefined} />)
    expect(screen.getByRole('status', { name: 'Notifications' }).getAttribute('aria-live')).toBe('polite')
    expect(screen.getByText('Saved a.sightline')).toBeTruthy()
    expect(screen.queryByText('Dismiss all')).toBeNull()
  })

  it('dismisses a note with its button', () => {
    const onDismiss = vi.fn()
    render(<Toasts notes={['one', 'two']} onDismiss={onDismiss} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss notification' })[1])
    expect(onDismiss).toHaveBeenCalledWith('two')
  })

  it('dismisses every note with "Dismiss all"', () => {
    const onDismiss = vi.fn()
    render(<Toasts notes={['one', 'two']} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByText('Dismiss all'))
    expect(onDismiss.mock.calls.map((c) => c[0])).toEqual(['one', 'two'])
  })

  it('times a note out after about the time it takes to read it', () => {
    const onDismiss = vi.fn()
    render(<Toasts notes={['short note']} onDismiss={onDismiss} />)
    act(() => void vi.advanceTimersByTime(toastDuration('short note') - 1))
    expect(onDismiss).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(1))
    expect(onDismiss).toHaveBeenCalledWith('short note')
    expect(toastDuration('x')).toBeGreaterThanOrEqual(TOAST_MIN_MS)
  })

  it('holds a note while the pointer is over it and restarts the clock when it leaves', () => {
    const onDismiss = vi.fn()
    render(<Toasts notes={['hover me']} onDismiss={onDismiss} />)
    const toast = screen.getByText('hover me').parentElement as HTMLElement
    fireEvent.mouseEnter(toast)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(onDismiss).not.toHaveBeenCalled()
    fireEvent.mouseLeave(toast)
    act(() => void vi.advanceTimersByTime(toastDuration('hover me')))
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('holds a note while it has keyboard focus', () => {
    const onDismiss = vi.fn()
    render(<Toasts notes={['focus me']} onDismiss={onDismiss} />)
    const toast = screen.getByText('focus me').parentElement as HTMLElement
    fireEvent.focus(toast)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('keeps notes up while a dialog is open and starts their clock when it closes', async () => {
    const onDismiss = vi.fn()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.appendChild(dialog)
    render(<Toasts notes={['behind a dialog']} onDismiss={onDismiss} />)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(onDismiss).not.toHaveBeenCalled()
    dialog.remove()
    // The MutationObserver reports the removal as a microtask.
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    act(() => void vi.advanceTimersByTime(toastDuration('behind a dialog')))
    expect(onDismiss).toHaveBeenCalledWith('behind a dialog')
  })
})
