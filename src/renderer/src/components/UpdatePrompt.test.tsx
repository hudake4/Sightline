// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../../shared/updateState'
import { installSightline } from '../testing/sightline'
import { UpdatePrompt } from './UpdatePrompt'

/** Installs the bridge with `initial` as the main process's current state; returns a function that pushes a new one. */
function setup(initial: UpdateState) {
  let push: (s: UpdateState) => void = () => undefined
  const off = vi.fn()
  const api = installSightline({
    updateState: vi.fn().mockResolvedValue(initial),
    onUpdateState: vi.fn((cb: (s: UpdateState) => void) => {
      push = cb
      return off
    })
  })
  return { api, off, push: (s: UpdateState) => act(() => push(s)) }
}

describe('UpdatePrompt', () => {
  it('shows nothing while there is no update', async () => {
    const { api } = setup({ status: 'idle' })
    const { container } = render(<UpdatePrompt />)
    await waitFor(() => expect(api.updateState).toHaveBeenCalled())
    expect(container.firstChild).toBeNull()
  })

  it('offers a restart when an update is ready, and asks the main process to install it', async () => {
    const { api } = setup({ status: 'ready', version: '1.2.3' })
    render(<UpdatePrompt />)
    expect((await screen.findByRole('status')).textContent).toContain('Update ready: Sightline 1.2.3')
    fireEvent.click(screen.getByRole('button', { name: 'Restart now' }))
    expect(api.installUpdate).toHaveBeenCalledTimes(1)
    expect(api.openReleasePage).not.toHaveBeenCalled()
  })

  it('tells the portable build about a newer release and opens the release page', async () => {
    const { api } = setup({ status: 'portable', version: '2.0.0' })
    render(<UpdatePrompt />)
    expect((await screen.findByRole('status')).textContent).toContain('The portable version cannot update itself')
    fireEvent.click(screen.getByRole('button', { name: 'Open release page' }))
    expect(api.openReleasePage).toHaveBeenCalledTimes(1)
    expect(api.installUpdate).not.toHaveBeenCalled()
  })

  it('Later hides it, and Escape does too', async () => {
    setup({ status: 'ready', version: '1.2.3' })
    const { unmount } = render(<UpdatePrompt />)
    fireEvent.click(await screen.findByRole('button', { name: 'Later' }))
    expect(screen.queryByRole('status')).toBeNull()
    unmount()

    setup({ status: 'ready', version: '1.2.3' })
    render(<UpdatePrompt />)
    fireEvent.keyDown(await screen.findByRole('status'), { key: 'Escape' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('comes back for a different version after being dismissed', async () => {
    const { push } = setup({ status: 'ready', version: '1.2.3' })
    render(<UpdatePrompt />)
    fireEvent.click(await screen.findByRole('button', { name: 'Later' }))
    push({ status: 'ready', version: '1.3.0' })
    expect((await screen.findByRole('status')).textContent).toContain('1.3.0')
  })

  it('follows state changes pushed by the main process, and unsubscribes when it goes away', async () => {
    const { push, off } = setup({ status: 'idle' })
    const { unmount } = render(<UpdatePrompt />)
    push({ status: 'downloading', version: '1.2.3' })
    expect(screen.queryByRole('status')).toBeNull()
    push({ status: 'ready', version: '1.2.3' })
    expect(screen.getByRole('status')).toBeTruthy()
    unmount()
    expect(off).toHaveBeenCalled()
  })

  it('does not let the slow initial answer overwrite a pushed state', async () => {
    let answer: (s: UpdateState) => void = () => undefined
    let push: (s: UpdateState) => void = () => undefined
    installSightline({
      updateState: vi.fn(() => new Promise<UpdateState>((r) => (answer = r))),
      onUpdateState: vi.fn((cb: (s: UpdateState) => void) => {
        push = cb
        return () => undefined
      })
    })
    render(<UpdatePrompt />)
    act(() => push({ status: 'ready', version: '1.2.3' }))
    await act(async () => answer({ status: 'idle' }))
    expect(screen.getByRole('status').textContent).toContain('1.2.3')
  })
})
