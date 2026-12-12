import { describe, expect, it } from 'vitest'
import { shortcutGroups, shortcutOf } from './shortcuts'

const key = (k: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; code: string }> = {}) => ({
  key: k,
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods
})

describe('shortcutOf', () => {
  it('maps Ctrl+1 … Ctrl+9 to the tab at that position', () => {
    expect(shortcutOf(key('1'))).toEqual({ kind: 'tab', index: 0 })
    expect(shortcutOf(key('6'))).toEqual({ kind: 'tab', index: 5 })
    expect(shortcutOf(key('9'))).toEqual({ kind: 'tab', index: 8 })
  })

  it('accepts Cmd as well as Ctrl', () => {
    expect(shortcutOf(key('2', { ctrlKey: false, metaKey: true }))).toEqual({ kind: 'tab', index: 1 })
  })

  it('opens data on Ctrl+O but leaves Ctrl+Shift+O (open workspace) alone', () => {
    expect(shortcutOf(key('o'))).toEqual({ kind: 'open-data' })
    expect(shortcutOf(key('O', { shiftKey: true }))).toBeNull()
  })

  it('shows the shortcuts on Ctrl+/', () => {
    expect(shortcutOf(key('/'))).toEqual({ kind: 'help' })
  })

  it('opens the command palette on Ctrl+K and the field jump on Ctrl+J, not with Shift', () => {
    expect(shortcutOf(key('k'))).toEqual({ kind: 'palette' })
    expect(shortcutOf(key('K', { metaKey: true, ctrlKey: false }))).toEqual({ kind: 'palette' })
    expect(shortcutOf(key('j'))).toEqual({ kind: 'jump' })
    expect(shortcutOf(key('k', { shiftKey: true }))).toBeNull()
    expect(shortcutOf(key('j', { altKey: true }))).toBeNull()
    expect(shortcutOf(key('л', { code: 'KeyK' }))).toEqual({ kind: 'palette' })
  })

  it('ignores keys typed without Ctrl or Cmd, and anything with Alt (AltGr on some layouts)', () => {
    expect(shortcutOf(key('1', { ctrlKey: false }))).toBeNull()
    expect(shortcutOf(key('1', { altKey: true }))).toBeNull()
    expect(shortcutOf(key('/', { altKey: true }))).toBeNull()
  })

  it('ignores 0 and other keys', () => {
    expect(shortcutOf(key('0'))).toBeNull()
    expect(shortcutOf(key('a'))).toBeNull()
  })

  it('recognizes the physical O key on a layout with other letters', () => {
    expect(shortcutOf(key('щ', { code: 'KeyO' }))).toEqual({ kind: 'open-data' })
  })
})

describe('shortcutGroups', () => {
  it('names the range of tab shortcuts from the number of tabs', () => {
    const go = shortcutGroups(6)[0].items[0]
    expect(go.keys).toBe('Ctrl+1 … Ctrl+6')
  })

  it('lists the palette and the jump shortcuts, so the dialog documents every key the window handles', () => {
    const keys = shortcutGroups(6).flatMap((g) => g.items.map((i) => i.keys))
    expect(keys).toContain('Ctrl+K')
    expect(keys).toContain('Ctrl+J')
  })
})
