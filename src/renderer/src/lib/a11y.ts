import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]'

/** Controls inside `root` that keyboard focus can land on, in document order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      !el.hasAttribute('disabled') &&
      el.getAttribute('tabindex') !== '-1' &&
      el.getAttribute('aria-hidden') !== 'true' &&
      !(el instanceof HTMLInputElement && el.type === 'hidden') &&
      el.getClientRects().length > 0
  )
}

/**
 * Arrow-key navigation for a row of tabs, radios or toolbar buttons. Attach to the container's `onKeyDown`;
 * `selector` matches the items (disabled ones are skipped). Left/Up and Right/Down move by one, Home/End jump.
 * With `activate` the item is also clicked, which is what tabs and radio buttons do when they get focus.
 * Give the item that should be reachable with Tab `tabIndex={0}` and the others `-1` (a roving tabindex).
 */
export function rovingKeyDown(e: ReactKeyboardEvent<HTMLElement>, selector: string, activate = false): void {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!step && e.key !== 'Home' && e.key !== 'End') return
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.hasAttribute('disabled'))
  const here = items.indexOf((e.target as HTMLElement).closest<HTMLElement>(selector) as HTMLElement)
  if (here < 0) return
  e.preventDefault()
  const next = e.key === 'Home' ? items[0] : e.key === 'End' ? items[items.length - 1] : items[(here + step + items.length) % items.length]
  next.focus()
  if (activate) next.click()
}

/** The most recently opened dialog handles Tab and Escape; others underneath it stay quiet. */
const openDialogs: object[] = []

/**
 * Keyboard behavior of a modal dialog: focus moves into it when it opens (unless a control inside already took it,
 * e.g. through `autoFocus`), Tab and Shift+Tab cycle through its controls, Escape calls `onClose`, and focus goes back
 * to whatever had it before when the dialog unmounts. Attach the returned ref to the element with `role="dialog"`.
 * Pass no `onClose` for a dialog that must not close on Escape.
 */
export function useDialog<T extends HTMLElement = HTMLDivElement>(onClose?: () => void): RefObject<T | null> {
  const ref = useRef<T>(null)
  // Read while rendering, before a child's `autoFocus` moves focus into the dialog.
  const opener = useRef<Element | null | undefined>(undefined)
  if (opener.current === undefined) opener.current = document.activeElement
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const token = {}
    openDialogs.push(token)
    if (!dialog.contains(document.activeElement)) (focusables(dialog)[0] ?? dialog).focus()

    const onKey = (e: KeyboardEvent): void => {
      if (openDialogs[openDialogs.length - 1] !== token) return
      if (e.key === 'Escape' && close.current) {
        e.preventDefault()
        close.current()
      } else if (e.key === 'Tab') {
        const items = focusables(dialog)
        if (items.length === 0) return e.preventDefault()
        const first = items[0]
        const last = items[items.length - 1]
        const at = document.activeElement
        if (!at || !dialog.contains(at)) {
          e.preventDefault()
          ;(e.shiftKey ? last : first).focus()
        } else if (e.shiftKey && at === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && at === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      openDialogs.splice(openDialogs.indexOf(token), 1)
      const back = opener.current
      if (back instanceof HTMLElement && back.isConnected) back.focus()
    }
  }, [])

  return ref
}
