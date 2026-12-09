// Keyboard rules for app-level undo and redo (#63). Pure, so they can be unit-tested without a DOM.

export type UndoKey = 'undo' | 'redo' | null

type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/** The Latin letter a key press stands for: `key` when it is one, else the physical key (`KeyZ` → z) for non-Latin layouts. */
function letterOf(e: Pick<KeyLike, 'key' | 'code'>): string {
  const key = e.key.toLowerCase()
  if (/^[a-z]$/.test(key)) return key
  const m = /^Key([A-Z])$/.exec(e.code ?? '')
  return m ? m[1].toLowerCase() : key
}

/**
 * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl+Y redo. Any Alt (AltGr on some layouts reports ctrl+alt) is ignored so that
 * typing characters is never taken for a shortcut. Cmd+Y is not Redo on macOS (it is History in browsers), so only Ctrl counts.
 * On a layout whose letters are not Latin (Cyrillic reports `я` for the Z key) the physical key (`e.code`) decides, which is
 * what the native Edit menu accelerator does too.
 */
export function undoKeyOf(e: KeyLike): UndoKey {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null
  const key = letterOf(e)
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

/** True while any dialog or popover (`[role=dialog]`: the modals and the FilterBar editor) is open anywhere in the document. */
export function hasOpenDialog(doc: { querySelector: (selector: string) => unknown }): boolean {
  return doc.querySelector('[role=dialog]') !== null
}

/**
 * What the window-level keydown handler does with an undo or redo key press:
 * - `native`: leave it alone; the focused text field keeps its own undo.
 * - `swallow`: preventDefault and do nothing. A dialog or popover is open (or the target is inside one), and the control
 *   that has focus has no undo of its own. Without preventDefault Electron's hidden default Edit menu would run the browser's
 *   native undo on the whole page and quietly change something unfocused, such as a dashboard title.
 * - `app`: run the app's undo or redo (and preventDefault).
 */
export type UndoKeyDecision = 'native' | 'swallow' | 'app'

export function decideUndoKey(target: EventTarget | null, dialogOpen: boolean): UndoKeyDecision {
  if (isTextEditingTarget(target)) return 'native'
  if (dialogOpen || isInsideDialog(target)) return 'swallow'
  return 'app'
}
