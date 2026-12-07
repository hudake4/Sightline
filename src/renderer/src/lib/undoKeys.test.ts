import { describe, expect, it } from 'vitest'
import { isInsideDialog, isTextEditingTarget, undoKeyOf } from './undoKeys.ts'

const press = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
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
