// Jumping to a place in the Explore tab from the keyboard (Ctrl+J and the palette): a field in the field list, or a shelf.
// These read and focus the page itself, so the palette needs no knowledge of the Explore view's state.

export interface ShelfTarget {
  /** Position among the shelves on the page; shelves are matched by position, so two shelves may share a label. */
  index: number
  label: string
}

const SHELVES = '.explore .shelf'

/** The shelves on the Explore tab right now, with their labels ("X · category"). Empty when that tab is not showing. */
export function shelfTargets(root: ParentNode): ShelfTarget[] {
  return [...root.querySelectorAll(SHELVES)].map((el, index) => {
    const label = el.querySelector('.shelf-label')?.cloneNode(true) as Element | undefined
    label?.querySelectorAll('.well-need').forEach((n) => n.remove())
    return { index, label: (label?.textContent ?? '').replace(/\s+/g, ' ').trim() || `Shelf ${index + 1}` }
  })
}

/** Moves keyboard focus into the shelf at `index`: its list, or its first chip button. False when it is not on the page. */
export function focusShelf(root: ParentNode, index: number): boolean {
  const shelf = root.querySelectorAll<HTMLElement>(SHELVES)[index]
  const target = shelf?.querySelector<HTMLElement>('select:not(:disabled), button:not(:disabled)')
  if (!target) return false
  target.focus()
  return document.activeElement === target
}

/** Moves keyboard focus to a field in the Explore field list. False when the list is not on the page (or has no such field). */
export function focusField(root: ParentNode, name: string): boolean {
  const el = [...root.querySelectorAll<HTMLElement>('.explore .fields [data-field]')].find((x) => x.dataset.field === name)
  if (!el) return false
  el.focus()
  el.scrollIntoView({ block: 'nearest' })
  return document.activeElement === el
}

// A jump can start on another tab: the Explore view is not mounted yet when it is asked, and its field list may be folded
// away. The request waits here until the view picks it up.
let fieldListWanted = false
const WANT_EVENT = 'sightline:show-fields'

/** Asks the Explore view to unfold its field list (now if it is showing, else as soon as it mounts). */
export function requestFieldList(): void {
  fieldListWanted = true
  window.dispatchEvent(new Event(WANT_EVENT))
}

/** True once for each `requestFieldList`: the Explore view calls it when it mounts and on the event. */
export function takeFieldListRequest(): boolean {
  const wanted = fieldListWanted
  fieldListWanted = false
  return wanted
}

export const SHOW_FIELDS_EVENT = WANT_EVENT

/** Calls `attempt` on each animation frame until it returns true, at most `tries` times (the target may still be rendering). */
export function whenReady(attempt: () => boolean, tries = 40): void {
  const step = (left: number): void => {
    if (attempt() || left <= 0) return
    requestAnimationFrame(() => step(left - 1))
  }
  requestAnimationFrame(() => step(tries))
}
