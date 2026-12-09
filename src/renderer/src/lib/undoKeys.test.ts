import { describe, expect, it } from 'vitest'
import { decideUndoKey, hasOpenDialog, isInsideDialog, isTextEditingTarget, undoKeyOf } from './undoKeys.ts'

const press = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; code: string }> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods
})

describe('undoKeyOf', () => {
  it('Ctrl+Z and Cmd+Z undo', () => {
    expect(undoKeyOf(press('z', { ctrlKey: true }))).toBe('undo')
    expect(undoKeyOf(press('z', { metaKey: true }))).toBe('undo')
  })
  it('Ctrl+Shift+Z and Cmd+Shift+Z redo, with the capital letter a shifted key reports', () => {
    expect(undoKeyOf(press('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(undoKeyOf(press('z', { metaKey: true, shiftKey: true }))).toBe('redo')
  })
  it('Ctrl+Y redoes, Cmd+Y and Ctrl+Shift+Y do not', () => {
    expect(undoKeyOf(press('y', { ctrlKey: true }))).toBe('redo')
    expect(undoKeyOf(press('y', { metaKey: true }))).toBeNull()
    expect(undoKeyOf(press('y', { ctrlKey: true, shiftKey: true }))).toBeNull()
  })
  it('ignores any Alt, so AltGr characters are not shortcuts', () => {
    expect(undoKeyOf(press('z', { ctrlKey: true, altKey: true }))).toBeNull()
    expect(undoKeyOf(press('y', { ctrlKey: true, altKey: true }))).toBeNull()
  })
  it('ignores plain keys and other shortcuts', () => {
    expect(undoKeyOf(press('z'))).toBeNull()
    expect(undoKeyOf(press('y'))).toBeNull()
    expect(undoKeyOf(press('s', { ctrlKey: true }))).toBeNull()
    expect(undoKeyOf(press('Control', { ctrlKey: true }))).toBeNull()
  })
})

describe('undoKeyOf on non-Latin layouts', () => {
  it('falls back to the physical key when key is not a Latin letter (Cyrillic я is the Z key, н is Y)', () => {
    expect(undoKeyOf(press('я', { ctrlKey: true, code: 'KeyZ' }))).toBe('undo')
    expect(undoKeyOf(press('Я', { ctrlKey: true, shiftKey: true, code: 'KeyZ' }))).toBe('redo')
    expect(undoKeyOf(press('н', { ctrlKey: true, code: 'KeyY' }))).toBe('redo')
    expect(undoKeyOf(press('я', { metaKey: true, code: 'KeyZ' }))).toBe('undo')
    expect(undoKeyOf(press('ω', { ctrlKey: true, code: 'KeyZ' }))).toBe('undo') // Greek
  })
  it('keeps the Cmd+Y and Alt rules on the fallback', () => {
    expect(undoKeyOf(press('н', { metaKey: true, code: 'KeyY' }))).toBeNull()
    expect(undoKeyOf(press('н', { ctrlKey: true, shiftKey: true, code: 'KeyY' }))).toBeNull()
    expect(undoKeyOf(press('я', { ctrlKey: true, altKey: true, code: 'KeyZ' }))).toBeNull()
    expect(undoKeyOf(press('я', { code: 'KeyZ' }))).toBeNull()
  })
  it('does not use the physical key when key is already a Latin letter, so Dvorak, AZERTY and friends follow what is typed', () => {
    expect(undoKeyOf(press('w', { ctrlKey: true, code: 'KeyZ' }))).toBeNull() // AZERTY: the QWERTY-Z position types w
    expect(undoKeyOf(press('z', { ctrlKey: true, code: 'KeyW' }))).toBe('undo')
    expect(undoKeyOf(press('z', { ctrlKey: true, code: 'KeyY' }))).toBe('undo') // QWERTZ: the Y position types z
    expect(undoKeyOf(press('y', { ctrlKey: true, code: 'KeyZ' }))).toBe('redo')
  })
  it('ignores other non-Latin keys and an absent code', () => {
    expect(undoKeyOf(press('ы', { ctrlKey: true, code: 'KeyS' }))).toBeNull()
    expect(undoKeyOf(press('я', { ctrlKey: true }))).toBeNull()
    expect(undoKeyOf(press('Unidentified', { ctrlKey: true, code: 'Digit1' }))).toBeNull()
  })
})

describe('isTextEditingTarget', () => {
  it('is true for text fields, which have their own native undo', () => {
    expect(isTextEditingTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: '' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'number' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'search' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'date' } as unknown as EventTarget)).toBe(true)
    expect(isTextEditingTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true)
  })
  it('is false for controls without native undo, where app undo applies', () => {
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget({ tagName: 'INPUT', type: 'radio' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget({ tagName: 'BODY' } as unknown as EventTarget)).toBe(false)
    expect(isTextEditingTarget(null)).toBe(false)
  })
})

describe('isInsideDialog', () => {
  it('asks the element whether a [role=dialog] ancestor exists', () => {
    expect(isInsideDialog({ closest: (s: string) => (s === '[role=dialog]' ? {} : null) } as unknown as EventTarget)).toBe(true)
    expect(isInsideDialog({ closest: () => null } as unknown as EventTarget)).toBe(false)
    expect(isInsideDialog({} as EventTarget)).toBe(false)
    expect(isInsideDialog(null)).toBe(false)
  })
})

describe('hasOpenDialog', () => {
  it('is true while any [role=dialog] is in the document', () => {
    expect(hasOpenDialog({ querySelector: (s: string) => (s === '[role=dialog]' ? {} : null) })).toBe(true)
    expect(hasOpenDialog({ querySelector: () => null })).toBe(false)
  })
})

describe('decideUndoKey', () => {
  const el = (tag: string, extra: Record<string, unknown> = {}, inDialog = false): EventTarget =>
    ({ tagName: tag, closest: (s: string) => (inDialog && s === '[role=dialog]' ? {} : null), ...extra }) as unknown as EventTarget

  it('app undo on a non-text control with no dialog open', () => {
    expect(decideUndoKey(el('BODY'), false)).toBe('app')
    expect(decideUndoKey(el('BUTTON'), false)).toBe('app')
    expect(decideUndoKey(el('INPUT', { type: 'range' }), false)).toBe('app')
    expect(decideUndoKey(null, false)).toBe('app')
  })
  it('text fields keep their native undo, in a dialog or not', () => {
    expect(decideUndoKey(el('INPUT', { type: 'text' }), false)).toBe('native')
    expect(decideUndoKey(el('TEXTAREA'), false)).toBe('native')
    expect(decideUndoKey(el('DIV', { isContentEditable: true }), false)).toBe('native')
    expect(decideUndoKey(el('INPUT', { type: 'text' }, true), true)).toBe('native')
    expect(decideUndoKey(el('INPUT', { type: 'number' }), true)).toBe('native') // a text field on the page behind an open popover
  })
  it('swallows the key for a non-text control inside a dialog (the Add filter Field select), so the native Edit menu cannot undo the page', () => {
    expect(decideUndoKey(el('SELECT', {}, true), true)).toBe('swallow')
    expect(decideUndoKey(el('SELECT', {}, true), false)).toBe('swallow')
    expect(decideUndoKey(el('BUTTON', {}, true), true)).toBe('swallow')
    expect(decideUndoKey(el('INPUT', { type: 'checkbox' }, true), true)).toBe('swallow')
  })
  it('swallows the key when a dialog or popover is open and focus is on the page behind it (a click on the popover padding moves focus to body)', () => {
    expect(decideUndoKey(el('BODY'), true)).toBe('swallow')
    expect(decideUndoKey(el('DIV'), true)).toBe('swallow')
    expect(decideUndoKey(null, true)).toBe('swallow')
  })
})
