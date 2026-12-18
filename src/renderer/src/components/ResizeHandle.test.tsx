// @vitest-environment happy-dom
// The drag handles of a chart card: height, width and dashboard grid columns. Each reports a live value while the pointer is down
// and the settled one when it is released, and can be used with the keyboard alone.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GRID_COLS, MIN_COLS } from '../lib/dashLayout'
import { ColumnsHandle, HeightHandle, PixelWidthHandle } from './ResizeHandle'

/** Gives elements a size: happy-dom has no layout. */
function sizes(map: Record<string, { width?: number; height?: number }>): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const hit = Object.entries(map).find(([selector]) => this.matches(selector))
    const { width = 0, height = 0 } = hit?.[1] ?? {}
    return { width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }
  })
}
const nextFrame = (): Promise<void> => new Promise((r) => setTimeout(r, 40))

beforeEach(() => {
  // happy-dom does not implement pointer capture.
  const captured = new WeakSet<Element>()
  Element.prototype.setPointerCapture = function (this: Element) {
    captured.add(this)
  }
  Element.prototype.hasPointerCapture = function (this: Element) {
    return captured.has(this)
  }
  Element.prototype.releasePointerCapture = function (this: Element) {
    captured.delete(this)
  }
})
afterEach(() => vi.restoreAllMocks())

const down = (el: Element, init: PointerEventInit & { clientX?: number; clientY?: number } = {}): void =>
  void fireEvent.pointerDown(el, { button: 0, pointerId: 1, ...init })

describe('HeightHandle', () => {
  const setup = (props: Partial<React.ComponentProps<typeof HeightHandle>> = {}) => {
    const onChange = vi.fn()
    const onReset = vi.fn()
    render(
      <div className="chart-card">
        <div className="chart-wrap" />
        <HeightHandle label="Resize the chart height" min={240} max={2000} onChange={onChange} onReset={onReset} {...props} />
      </div>
    )
    return { onChange, onReset, handle: screen.getByRole('separator', { name: 'Resize the chart height' }) }
  }

  it('is a horizontal separator that tells assistive technology its range and value', () => {
    const { handle } = setup({ value: 400.4 })
    expect(handle.getAttribute('aria-orientation')).toBe('horizontal')
    expect(handle.getAttribute('aria-valuemin')).toBe('240')
    expect(handle.getAttribute('aria-valuemax')).toBe('2000')
    expect(handle.getAttribute('aria-valuenow')).toBe('400')
    expect(handle.tabIndex).toBe(0)
  })

  it('has no value while the height is automatic', () => {
    expect(setup().handle.hasAttribute('aria-valuenow')).toBe(false)
  })

  it('previews a drag once a frame and settles it when released', async () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    down(handle, { clientY: 100 })
    expect(handle.className).toContain('active')
    fireEvent.pointerMove(handle, { clientY: 160 })
    fireEvent.pointerMove(handle, { clientY: 180 })
    expect(onChange).not.toHaveBeenCalled() // one update per frame
    await nextFrame()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith(480, false)
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(480, true)
    expect(handle.className).not.toContain('active')
  })

  it('keeps the height within the limits', async () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    down(handle, { clientY: 500 })
    fireEvent.pointerMove(handle, { clientY: -9000 })
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(240, true)
    down(handle, { clientY: 0 })
    fireEvent.pointerMove(handle, { clientY: 99999 })
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(2000, true)
  })

  it('reports nothing when a drag ends where it started, or when the pointer was never pressed on it', () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    fireEvent.pointerMove(handle, { clientY: 50 })
    fireEvent.pointerUp(handle)
    down(handle, { clientY: 100 })
    fireEvent.pointerUp(handle)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('ignores a press with another button than the main one', () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    down(handle, { button: 2 })
    fireEvent.pointerMove(handle, { clientY: 200 })
    fireEvent.pointerUp(handle)
    expect(handle.className).not.toContain('active')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('puts the chart back where it was when a drag is canceled', async () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    down(handle, { clientY: 100 })
    fireEvent.pointerMove(handle, { clientY: 200 })
    fireEvent.pointerCancel(handle)
    expect(onChange).toHaveBeenCalledWith(400, true)
    expect(handle.className).not.toContain('active')
    await nextFrame()
    expect(onChange).toHaveBeenCalledTimes(1) // the pending preview was dropped
    fireEvent.pointerCancel(handle) // nothing is being dragged now
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('does not report a canceled drag that never moved', () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    down(handle)
    fireEvent.pointerCancel(handle)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('arrow keys change the height by 20, Shift by 100, within the limits', () => {
    sizes({ '.chart-wrap': { height: 400 } })
    const { handle, onChange } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(onChange).toHaveBeenLastCalledWith(420, true)
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith(380, true)
    fireEvent.keyDown(handle, { key: 'ArrowDown', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith(500, true)
    fireEvent.keyDown(handle, { key: 'ArrowUp', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith(300, true)
  })

  it('falls back to the given value, then the minimum, when the page cannot be measured', () => {
    sizes({})
    const withValue = setup({ value: 500 })
    fireEvent.keyDown(withValue.handle, { key: 'ArrowDown' })
    // the area is measured at 0 height: 0 + 20 is clamped to the minimum
    expect(withValue.onChange).toHaveBeenLastCalledWith(240, true)
  })

  it('ignores other keys', () => {
    const { handle, onChange } = setup()
    fireEvent.keyDown(handle, { key: 'a' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('Home, Escape and a double-click go back to the automatic height', () => {
    const { handle, onReset } = setup()
    fireEvent.keyDown(handle, { key: 'Home' })
    fireEvent.keyDown(handle, { key: 'Escape' })
    fireEvent.doubleClick(handle)
    expect(onReset).toHaveBeenCalledTimes(3)
  })

  it('works without a reset callback', () => {
    const { handle } = setup({ onReset: undefined })
    fireEvent.keyDown(handle, { key: 'Home' })
    fireEvent.doubleClick(handle)
  })
})

describe('PixelWidthHandle', () => {
  const setup = (props: Partial<React.ComponentProps<typeof PixelWidthHandle>> = {}) => {
    const onChange = vi.fn()
    const onReset = vi.fn()
    render(
      <div className="chart-card">
        <PixelWidthHandle label="Resize the chart width" min={400} max={3000} onChange={onChange} onReset={onReset} {...props} />
      </div>
    )
    return { onChange, onReset, handle: screen.getByRole('separator', { name: 'Resize the chart width' }) }
  }

  it('is a vertical separator with its range', () => {
    const { handle } = setup({ value: 900 })
    expect(handle.getAttribute('aria-orientation')).toBe('vertical')
    expect(handle.getAttribute('aria-valuenow')).toBe('900')
    cleanup()
    expect(setup().handle.hasAttribute('aria-valuenow')).toBe(false)
  })

  it('previews a drag and settles it, within the limits', async () => {
    sizes({ '.chart-card': { width: 1000 } })
    const { handle, onChange } = setup()
    down(handle, { clientX: 500 })
    fireEvent.pointerMove(handle, { clientX: 650 })
    await nextFrame()
    expect(onChange).toHaveBeenLastCalledWith(1150, false)
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(1150, true)
    down(handle, { clientX: 500 })
    fireEvent.pointerMove(handle, { clientX: -5000 })
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(400, true)
  })

  it('does nothing without a press, for a right-click, or when the drag returns to its start', () => {
    sizes({ '.chart-card': { width: 1000 } })
    const { handle, onChange } = setup()
    fireEvent.pointerMove(handle, { clientX: 5 })
    fireEvent.pointerUp(handle)
    down(handle, { button: 2 })
    down(handle, { clientX: 1 })
    fireEvent.pointerUp(handle)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('puts the width back when a drag is canceled', () => {
    sizes({ '.chart-card': { width: 1000 } })
    const { handle, onChange } = setup()
    down(handle, { clientX: 0 })
    fireEvent.pointerMove(handle, { clientX: 300 })
    fireEvent.pointerCancel(handle)
    expect(onChange).toHaveBeenCalledWith(1000, true)
    fireEvent.pointerCancel(handle)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('arrow keys change the width by 20, Shift by 100', () => {
    sizes({ '.chart-card': { width: 1000 } })
    const { handle, onChange } = setup()
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith(1020, true)
    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith(900, true)
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('Home, Escape and a double-click fill the page again', () => {
    const { handle, onReset } = setup()
    fireEvent.keyDown(handle, { key: 'Home' })
    fireEvent.keyDown(handle, { key: 'Escape' })
    fireEvent.doubleClick(handle)
    expect(onReset).toHaveBeenCalledTimes(3)
  })
})

describe('ColumnsHandle', () => {
  const setup = (cols = 6) => {
    const onChange = vi.fn()
    render(
      <div className="dash-grid">
        <div className="dash-item">
          <ColumnsHandle label="Resize the card" cols={cols} onChange={onChange} />
        </div>
      </div>
    )
    return { onChange, handle: screen.getByRole('separator', { name: 'Resize the card' }) }
  }

  it('says how many of the grid columns the card spans', () => {
    const { handle } = setup(6)
    expect(handle.getAttribute('aria-valuetext')).toBe(`6 of ${GRID_COLS} columns`)
    expect(handle.getAttribute('aria-valuemin')).toBe(String(MIN_COLS))
    expect(handle.getAttribute('aria-valuemax')).toBe(String(GRID_COLS))
  })

  it('snaps to whole columns while dragging, and settles on release', () => {
    sizes({ '.dash-grid': { width: 1186 }, '.dash-item': { width: 590 } }) // 100px per column plus the 14px gap
    const { handle, onChange } = setup(6)
    down(handle, { clientX: 0 })
    fireEvent.pointerMove(handle, { clientX: 200 })
    expect(onChange).toHaveBeenLastCalledWith(8, false)
    fireEvent.pointerMove(handle, { clientX: 210 }) // still 8: not reported again
    expect(onChange).toHaveBeenCalledTimes(1)
    fireEvent.pointerMove(handle, { clientX: -9999 })
    expect(onChange).toHaveBeenLastCalledWith(MIN_COLS, false)
    fireEvent.pointerMove(handle, { clientX: 9999 })
    expect(onChange).toHaveBeenLastCalledWith(GRID_COLS, false)
    fireEvent.pointerUp(handle)
    expect(onChange).toHaveBeenLastCalledWith(GRID_COLS, true)
  })

  it('reports nothing when the drag ends on the width it started with', () => {
    sizes({ '.dash-grid': { width: 1186 }, '.dash-item': { width: 590 } })
    const { handle, onChange } = setup(6)
    down(handle, { clientX: 0 })
    fireEvent.pointerUp(handle)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('ignores a right-click, a move with no press, and a press outside a card', () => {
    sizes({ '.dash-grid': { width: 1186 }, '.dash-item': { width: 590 } })
    const { handle, onChange } = setup(6)
    down(handle, { button: 2 })
    fireEvent.pointerMove(handle, { clientX: 300 })
    fireEvent.pointerUp(handle)
    expect(onChange).not.toHaveBeenCalled()
    render(<ColumnsHandle label="Loose handle" cols={6} onChange={onChange} />)
    down(screen.getByRole('separator', { name: 'Loose handle' }))
    fireEvent.pointerMove(screen.getByRole('separator', { name: 'Loose handle' }), { clientX: 300 })
    expect(onChange).not.toHaveBeenCalled()
  })

  it('puts the card back to its width when a drag is canceled', () => {
    sizes({ '.dash-grid': { width: 1186 }, '.dash-item': { width: 590 } })
    const { handle, onChange } = setup(6)
    down(handle, { clientX: 0 })
    fireEvent.pointerMove(handle, { clientX: 200 })
    fireEvent.pointerCancel(handle)
    expect(onChange).toHaveBeenLastCalledWith(6, true)
    fireEvent.pointerCancel(handle)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('arrow keys change one column, Shift three, within the limits', () => {
    const { handle, onChange } = setup(6)
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenLastCalledWith(7, true)
    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith(3, true)
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('does not report a key press that cannot change anything', () => {
    const wide = setup(GRID_COLS)
    fireEvent.keyDown(wide.handle, { key: 'ArrowRight' })
    expect(wide.onChange).not.toHaveBeenCalled()
  })

  it('a double-click gives half width, unless it already is', () => {
    const { handle, onChange } = setup(4)
    fireEvent.doubleClick(handle)
    expect(onChange).toHaveBeenCalledWith(GRID_COLS / 2, true)
    cleanup()
    const half = setup(GRID_COLS / 2)
    fireEvent.doubleClick(half.handle)
    expect(half.onChange).not.toHaveBeenCalled()
  })
})
