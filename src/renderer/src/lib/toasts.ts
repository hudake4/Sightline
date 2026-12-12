// How long a short-lived note stays on screen (toasts). Pure, so it can be unit-tested.

/** A note is on screen at least this long, however short it is. */
export const TOAST_MIN_MS = 6000
/** Reading time added for each character of the note. */
export const TOAST_PER_CHAR_MS = 45
/** A very long note still goes away eventually (it can be read again in the Insights or Profile views it came from). */
export const TOAST_MAX_MS = 20000

/** Milliseconds a note stays up: about the time it takes to read it, within the limits above. */
export function toastDuration(text: string): number {
  return Math.min(TOAST_MAX_MS, TOAST_MIN_MS + text.length * TOAST_PER_CHAR_MS)
}

/** Adds a note to the list unless the same text is already showing. Returns the same array when nothing changes. */
export function withNote(notes: string[], text: string): string[] {
  return notes.includes(text) ? notes : [...notes, text]
}
