// Keyboard rules for app-level undo and redo (#63). Pure, so they can be unit-tested without a DOM.

export type UndoKey = 'undo' | 'redo' | null

type KeyLike = { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl+Y redo. Any Alt (AltGr on some layouts reports ctrl+alt) is ignored so that
 * typing characters is never taken for a shortcut. Cmd+Y is not Redo on macOS (it is History in browsers), so only Ctrl counts.
 */
export function undoKeyOf(e: KeyLike): UndoKey {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null
  const key = e.key.toLowerCase()
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey) return 'redo'
  return null
}

/** Input types that edit text and so have their own native undo. Everything else (range, checkbox, button…) has none. */
const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'number', 'date', 'datetime-local', 'month', 'week', 'time', 'email', 'url', 'tel', 'password'])

type TargetLike = { tagName?: string; type?: string; isContentEditable?: boolean }

/**
 * True when the key press happens in a field that handles Ctrl+Z itself (the browser's own text undo), so the app must not
 * take it. False for sliders, checkboxes, selects and buttons, where the app's undo applies.
 */
export function isTextEditingTarget(t: EventTarget | null): boolean {
  if (!t) return false
  const el = t as TargetLike
  if (el.isContentEditable) return true
  const tag = (el.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA') return true
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has((el.type ?? '').toLowerCase())
  return false
}

/** True when the target sits inside a dialog or popover (the modals, the FilterBar editor): the app's undo stays out of them. */
export function isInsideDialog(t: EventTarget | null): boolean {
  const el = t as { closest?: (selector: string) => unknown } | null
  return typeof el?.closest === 'function' && el.closest('[role=dialog]') !== null
}
