// One import at a time (#51, D-16b). The window has a single "busy" flag and one progress panel with one Cancel, so a second
// import started while the first runs (a file dropped on the window, a keyboard shortcut, a second sheet picker) would end the
// first one's panel when the flag turns off, leaving the second running with no way to cancel it. Every way to start an import
// is refused while one is running, with this notice.

export const BUSY_NOTICE = 'Finish or cancel the current import first.'

/** The notices to show after a refused import: what is shown now, plus the busy notice once. */
export function withBusyNotice(notes: readonly string[]): string[] {
  return notes.includes(BUSY_NOTICE) ? [...notes] : [...notes, BUSY_NOTICE]
}
