// The command palette's list (Ctrl+K) and how typing narrows it. Pure, so it can be unit-tested without a DOM.

export interface Command {
  id: string
  /** What the list shows and what typing matches first. */
  title: string
  /** Extra words that also find the command ("save" finds "Save workspace" and "Save workspace as…"). */
  keywords?: string
  /** The shortcut that does the same, shown at the right (`Ctrl+O`). */
  keys?: string
  /** A small label before the title: where the command leads ("Go to", "Dataset"). */
  group?: string
}

/** How well `query` matches `text` (higher is better), or null when it does not. Every word of the query must match. */
export function matchScore(text: string, query: string): number | null {
  const hay = text.toLowerCase()
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 0
  let total = 0
  for (const word of words) {
    const at = hay.indexOf(word)
    if (at >= 0) {
      // A match at the start of the text or of a word beats one in the middle of a word; earlier beats later.
      const boundary = at === 0 || /[\s\-_/.(:·]/.test(hay[at - 1])
      total += (at === 0 ? 100 : boundary ? 70 : 40) - Math.min(at, 30) / 10
      continue
    }
    // Letters in order, not together ("gtd" in "Go to data"): the weakest match. Too loose for one or two letters.
    if (word.length < 3) return null
    let from = 0
    for (const ch of word) {
      from = hay.indexOf(ch, from) + 1
      if (from === 0) return null
    }
    total += 10
  }
  return total
}

/**
 * The commands that match `query`, best first; ties keep the order they were given in. An empty query returns all of them
 * in their own order. Titles count more than keywords, and a keyword hit never outranks a title hit.
 */
export function filterCommands<T extends Command>(commands: readonly T[], query: string): T[] {
  if (query.trim() === '') return [...commands]
  const scored: { command: T; score: number; order: number }[] = []
  commands.forEach((command, order) => {
    // The title alone first; the group ("Go to") only helps a query that spells it out, and then ranks a little lower.
    const own = matchScore(command.title, query)
    const withGroup = own === null && command.group ? matchScore(`${command.group} ${command.title}`, query) : null
    const inTitle = own ?? (withGroup === null ? null : withGroup - 20)
    const inKeywords = command.keywords ? matchScore(command.keywords, query) : null
    const score = inTitle !== null ? inTitle + 1000 : inKeywords !== null ? inKeywords : null
    if (score !== null) scored.push({ command, score, order })
  })
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.command)
}

/** The option to move to when an arrow key is pressed in a list of `count` options (wrapping at the ends). */
export function stepIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return 0
  return (current + delta + count) % count
}
