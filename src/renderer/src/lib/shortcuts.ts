// The keyboard shortcuts of the window, in one place: what each key press means (pure, so it can be unit-tested without a
// DOM) and the list the "Keyboard shortcuts" dialog shows. Undo and redo are decided in undoKeys.ts; Save and Open
// workspace are matched in App.tsx; they are listed here so the dialog is the one page that documents them all.

export type ShortcutAction =
  | { kind: 'tab'; index: number }
  | { kind: 'open-data' }
  | { kind: 'help' }
  /** The command palette (Ctrl+K): every action of the window in one searchable list. */
  | { kind: 'palette' }
  /** The same palette, listing only the fields and shelves of the Explore tab to jump to (Ctrl+J). */
  | { kind: 'jump' }

type KeyLike = { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }

/**
 * Ctrl/Cmd+1 … Ctrl/Cmd+9 pick the tab at that position (`index` counts from 0), Ctrl/Cmd+O opens data, Ctrl/Cmd+K opens the
 * command palette, Ctrl/Cmd+J jumps to a field or shelf and Ctrl/Cmd+/ shows the shortcuts. Shift and Alt variants are other
 * shortcuts (Ctrl+Shift+O opens a workspace) or typed characters (AltGr reports ctrl+alt), so they never match here.
 */
export function shortcutOf(e: KeyLike): ShortcutAction | null {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null
  if (e.shiftKey) return null
  if (/^[1-9]$/.test(e.key)) return { kind: 'tab', index: Number(e.key) - 1 }
  const key = e.key.toLowerCase()
  if (key === 'o' || e.code === 'KeyO') return { kind: 'open-data' }
  if (key === 'k' || e.code === 'KeyK') return { kind: 'palette' }
  if (key === 'j' || e.code === 'KeyJ') return { kind: 'jump' }
  if (e.key === '/' || e.code === 'Slash') return { kind: 'help' }
  return null
}

export interface ShortcutGroup {
  title: string
  items: { keys: string; does: string }[]
}

/** What the dialog lists. `tabCount` is how many tabs there are, so the range of Ctrl+1 … stays right when a tab is added. */
export function shortcutGroups(tabCount: number): ShortcutGroup[] {
  return [
    {
      title: 'Go to',
      items: [
        { keys: `Ctrl+1 … Ctrl+${tabCount}`, does: 'Switch to the tab in that position (Data, Profile, Explore, …)' },
        { keys: '← →', does: 'Move between tabs once one has focus; Tab leaves the tab bar' },
        { keys: 'Ctrl+K', does: 'Command palette: type to find a tab, a dataset or an action, then press Enter' },
        { keys: 'Ctrl+J', does: 'Jump to a field in the Explore field list, or to a shelf, by name' },
        { keys: 'Ctrl+/', does: 'Show this list' }
      ]
    },
    {
      title: 'Data and workspace',
      items: [
        { keys: 'Ctrl+O', does: 'Open data files' },
        { keys: 'Ctrl+Shift+O', does: 'Open a workspace' },
        { keys: 'Ctrl+S', does: 'Save the workspace' },
        { keys: 'Ctrl+Shift+S', does: 'Save the workspace as…' }
      ]
    },
    {
      title: 'Edit',
      items: [
        { keys: 'Ctrl+Z', does: 'Undo the last chart or dashboard change' },
        { keys: 'Ctrl+Shift+Z or Ctrl+Y', does: 'Redo' }
      ]
    }
  ]
}
