// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

/** Throws while `broken.on` is set, like a tab whose data does not fit what it expects. */
const broken = { on: true }
function Fragile({ text = 'tab content' }: { text?: string }): React.JSX.Element {
  if (broken.on) throw new Error('chart exploded')
  return <p>{text}</p>
}

let logged: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  broken.on = true
  // React and the boundary both log a caught render error; keep the test output readable and assert on it.
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => logged.mockRestore())

// REQ-APP-011 Failure containment
describe('ErrorBoundary', () => {
  it('renders its children when nothing throws', () => {
    broken.on = false
    render(
      <ErrorBoundary>
        <Fragile />
      </ErrorBoundary>
    )
    expect(screen.getByText('tab content')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the title and the error message instead of a broken tab', () => {
    render(
      <ErrorBoundary title="This tab couldn’t be shown">
        <Fragile />
      </ErrorBoundary>
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('This tab couldn’t be shown')
    expect(alert.textContent).toContain('chart exploded')
    expect(screen.queryByText('tab content')).toBeNull()
  })

  it('names the part that failed when it logs the error', () => {
    render(
      <ErrorBoundary title="This chart couldn't be drawn">
        <Fragile />
      </ErrorBoundary>
    )
    expect(logged.mock.calls.some((c: unknown[]) => String(c[0]).includes("[ErrorBoundary] This chart couldn't be drawn failed:"))).toBe(true)
  })

  it('falls back to a generic title and a compact layout when asked', () => {
    render(
      <ErrorBoundary compact>
        <Fragile />
      </ErrorBoundary>
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Something went wrong')
    expect(alert.className).toContain('compact')
  })

  it('shows a message for a thrown value that is not an Error', () => {
    function Throws(): never {
      throw 'plain string'
    }
    render(
      <ErrorBoundary>
        <Throws />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert').textContent).toContain('plain string')
  })

  it('recovers when the resetKey changes (another tab or dataset)', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey={['explore', 'ds1']}>
        <Fragile />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toBeTruthy()
    broken.on = false
    rerender(
      <ErrorBoundary resetKey={['profile', 'ds1']}>
        <Fragile />
      </ErrorBoundary>
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('tab content')).toBeTruthy()
  })

  it('compares an array resetKey element by element, so a new array with the same items does not retry', () => {
    const { rerender } = render(
      <ErrorBoundary resetKey={['explore', 'ds1']}>
        <Fragile />
      </ErrorBoundary>
    )
    broken.on = false
    rerender(
      <ErrorBoundary resetKey={['explore', 'ds1']}>
        <Fragile />
      </ErrorBoundary>
    )
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('stays on the fallback while the key is unchanged, and Retry tries again', () => {
    render(
      <ErrorBoundary resetKey="a">
        <Fragile />
      </ErrorBoundary>
    )
    broken.on = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('tab content')).toBeTruthy()
  })
})
