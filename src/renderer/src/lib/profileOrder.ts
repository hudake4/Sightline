// The order of the column cards on the Profile tab. The person can drag them (or move them with the arrow keys) into any order;
// it is remembered per file in localStorage, like the shared filters. It is a convenience: without storage the order simply lasts
// for the session, and it is never saved in a workspace.

const KEY = 'sightline.profileOrder'
/** Orders kept for this many files; the oldest are forgotten first. */
const MAX_FILES = 50

/**
 * `names` (the dataset's own order) rearranged by `saved`. Saved names that are gone are dropped; columns the saved order has
 * never seen (the data gained a column) keep their dataset order after the saved ones. `names` itself comes back when
 * nothing was saved, so callers can tell "natural order" with `===`.
 */
export function applyOrder(names: string[], saved: string[] | undefined): string[] {
  if (!saved || saved.length === 0) return names
  const have = new Set(names)
  const out: string[] = []
  const seen = new Set<string>()
  for (const n of saved) {
    if (have.has(n) && !seen.has(n)) {
      out.push(n)
      seen.add(n)
    }
  }
  for (const n of names) if (!seen.has(n)) out.push(n)
  return out
}

/** Whether `order` differs from the dataset's own order. */
export function isCustom(order: string[], names: string[]): boolean {
  return order.length !== names.length || order.some((n, i) => n !== names[i])
}

/** `order` with `name` moved `delta` places, stopping at either end. The same array when nothing moves. */
export function moveBy(order: string[], name: string, delta: number): string[] {
  const from = order.indexOf(name)
  if (from < 0) return order
  const to = Math.max(0, Math.min(order.length - 1, from + delta))
  if (to === from) return order
  const next = order.slice()
  next.splice(from, 1)
  next.splice(to, 0, name)
  return next
}

/** `order` with `name` dropped just before or after `target`. The same array when it is already there, or a name is unknown. */
export function moveNextTo(order: string[], name: string, target: string, place: 'before' | 'after'): string[] {
  if (name === target) return order
  const without = order.filter((n) => n !== name)
  const at = without.indexOf(target)
  if (at < 0 || !order.includes(name)) return order
  const next = without.slice()
  next.splice(place === 'before' ? at : at + 1, 0, name)
  return next.every((n, i) => n === order[i]) ? order : next
}

/** What identifies a file (and worksheet) for remembering its order. */
export function orderKey(dataset: { path: string; sheet?: string }): string {
  return `${dataset.path}\u0000${dataset.sheet ?? ''}`
}

type Store = Record<string, string[]>

function readStore(): Store {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Store = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v) && v.every((n) => typeof n === 'string')) out[k] = v as string[]
    }
    return out
  } catch {
    return {}
  }
}

export function loadProfileOrder(key: string): string[] | undefined {
  return readStore()[key]
}

/** Remembers `order` for the file, or forgets it when `order` is `null` (back to the dataset's own order). */
export function saveProfileOrder(key: string, order: string[] | null): void {
  try {
    const store = readStore()
    delete store[key] // re-added last, so the entries stay in least-recently-saved order
    if (order) store[key] = order
    const keys = Object.keys(store)
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_FILES))) delete store[old]
    localStorage.setItem(KEY, JSON.stringify(store))
  } catch {
    /* storage unavailable: the order lasts for this session only */
  }
}
