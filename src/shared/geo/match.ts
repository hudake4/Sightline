// Joining data to map regions: which bundled map a field's values belong to, and which region each value names.
// Main matches values with this before aggregating; the renderer draws the features by the same names.
import { normalizeRegion, regionVariants } from './normalize.ts'
import { US_STATES, WORLD_REGIONS } from './regions.ts'

/** The bundled maps: world countries, or US states (with Alaska and Hawaii inset). */
export type GeoScope = 'world' | 'us'
export const GEO_SCOPES: readonly GeoScope[] = ['world', 'us']

const lookups = new Map<GeoScope, Map<string, string>>()

function lookup(scope: GeoScope): Map<string, string> {
  let m = lookups.get(scope)
  if (!m) {
    m = new Map()
    for (const [name, ...aliases] of scope === 'us' ? US_STATES : WORLD_REGIONS) {
      for (const a of [name, ...aliases]) {
        const k = normalizeRegion(a)
        if (k && !m.has(k)) m.set(k, name)
      }
    }
    lookups.set(scope, m)
  }
  return m
}

/** Every region name of a map, as the bundled GeoJSON names its features. */
export function regionNames(scope: GeoScope): string[] {
  return (scope === 'us' ? US_STATES : WORLD_REGIONS).map((r) => r[0])
}

/**
 * The region a value names on a map (its feature name), or null. Case, accents, punctuation, '&'/'and',
 * 'St.'/'Saint', a leading 'The', 'Name, Qualifier' order and parenthesised qualifiers do not matter; there is no
 * fuzzy matching, so a typo stays unmatched rather than landing on the wrong region.
 */
export function matchRegion(value: string | null | undefined, scope: GeoScope): string | null {
  if (typeof value !== 'string') return null
  const m = lookup(scope)
  for (const v of [value, ...regionVariants(value)]) {
    const k = normalizeRegion(v)
    if (!k) continue
    const hit = m.get(k)
    if (hit) return hit
  }
  return null
}

export interface ScopeChoice {
  scope: GeoScope
  /** Value -> region name, for the values that matched on the chosen map. */
  matches: Map<string, string>
  /** Rows whose value matched / did not match (blank values excluded). */
  matchedRows: number
  unmatchedRows: number
}

/**
 * Picks the map most of the rows belong to. `values` are a field's distinct non-blank values with their row counts.
 * US states win only when they cover more rows than countries, so two-letter codes shared by both ('CA', 'IN',
 * 'GA'...) and 'Georgia' resolve by what the rest of the column looks like.
 */
export function chooseScope(values: { value: string; n: number }[]): ScopeChoice {
  const choices = GEO_SCOPES.map((scope) => matchOn(values, scope))
  return choices.reduce((best, c) => (c.matchedRows > best.matchedRows ? c : best))
}

/** Matches a field's values against one given map. Used to keep the map chosen from the whole column when a filter narrows the rows. */
export function matchOn(values: { value: string; n: number }[], scope: GeoScope): ScopeChoice {
  const matches = new Map<string, string>()
  let matchedRows = 0
  let unmatchedRows = 0
  for (const { value, n } of values) {
    const hit = matchRegion(value, scope)
    if (hit) {
      matches.set(value, hit)
      matchedRows += n
    } else unmatchedRows += n
  }
  return { scope, matches, matchedRows, unmatchedRows }
}

