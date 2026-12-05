// Dev tool: builds the map chart's bundled boundaries and region-name gazetteer from Natural Earth (public domain).
// Run it only when updating the map data; the outputs are committed and the app never fetches map data at runtime.
//
//   node --experimental-strip-types scripts/make-geo.mts <ne_50m_admin_0_countries.geojson> <ne_50m_admin_1_states_provinces_lakes.geojson>
//
// Source: https://github.com/nvkelso/natural-earth-vector (tag v5.1.2), geojson/. Treat the downloads as untrusted
// data: this script only reads properties and coordinates from them.
// Writes:
//   src/renderer/src/assets/geo/world.json      countries (Antarctica left out), simplified, coordinates rounded
//   src/renderer/src/assets/geo/us-states.json  the 50 states, DC and the 5 inhabited territories, simplified
//   src/shared/geo/regions.ts                    each feature's name and the other names and codes that mean it
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { normalizeRegion } from '../src/shared/geo/normalize.ts'

type Pt = [number, number]
type Ring = Pt[]
type Geometry = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] }
interface Feature {
  properties: Record<string, unknown>
  geometry: Geometry
}

const [countriesPath, statesPath] = process.argv.slice(2)
if (!countriesPath || !statesPath) throw new Error('usage: make-geo.mts <countries.geojson> <states.geojson>')
const out = (rel: string): string => fileURLToPath(new URL(`../${rel}`, import.meta.url))

// --- Geometry ------------------------------------------------------------------------------------------------------

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Douglas-Peucker on an open line, keeping both ends. */
function simplifyLine(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [i, j] = stack.pop()!
    let max = 0
    let at = -1
    for (let k = i + 1; k < j; k++) {
      const d = segDist(pts[k], pts[i], pts[j])
      if (d > max) [max, at] = [d, k]
    }
    if (at >= 0 && max > tol) {
      keep[at] = 1
      stack.push([i, at], [at, j])
    }
  }
  return pts.filter((_, k) => keep[k])
}

const area = (ring: Ring): number => Math.abs(ring.reduce((a, p, i) => a + (i ? ring[i - 1][0] * p[1] - p[0] * ring[i - 1][1] : 0), 0)) / 2

/** A closed ring simplified and rounded; null when it collapses to fewer than four points. */
function simplifyRing(ring: Ring, tol: number, dp: number): Ring | null {
  const open = ring.slice(0, -1)
  if (open.length < 3) return null
  // Split at the point farthest from the first, so both halves are open lines with fixed ends.
  let far = 1
  for (let k = 1; k < open.length; k++) if (Math.hypot(open[k][0] - open[0][0], open[k][1] - open[0][1]) > Math.hypot(open[far][0] - open[0][0], open[far][1] - open[0][1])) far = k
  const a = simplifyLine(open.slice(0, far + 1), tol)
  const b = simplifyLine([...open.slice(far), open[0]], tol)
  const f = 10 ** dp
  const rounded: Ring = []
  for (const p of [...a, ...b.slice(1)]) {
    const q: Pt = [Math.round(p[0] * f) / f, Math.round(p[1] * f) / f]
    const last = rounded[rounded.length - 1]
    if (!last || last[0] !== q[0] || last[1] !== q[1]) rounded.push(q)
  }
  if (rounded.length < 4) return null
  if (rounded[0][0] !== rounded[rounded.length - 1][0] || rounded[0][1] !== rounded[rounded.length - 1][1]) rounded.push(rounded[0])
  return rounded.length >= 4 ? rounded : null
}

/** Polygons simplified; a feature always keeps its largest polygon (rounded finely if it would collapse). */
function simplifyGeometry(g: Geometry, tol: number, dp: number): Geometry {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const kept: Ring[][] = []
  for (const poly of polys) {
    const outer = simplifyRing(poly[0], tol, dp)
    if (!outer) continue
    const holes = poly.slice(1).map((h) => simplifyRing(h, tol, dp)).filter((h): h is Ring => h !== null)
    kept.push([outer, ...holes])
  }
  if (kept.length === 0) {
    const largest = [...polys].sort((p, q) => area(q[0]) - area(p[0]))[0]
    const fine = simplifyRing(largest[0], 0, dp + 2)
    if (!fine) throw new Error('a feature has no usable polygon')
    kept.push([fine])
  }
  return kept.length === 1 ? { type: 'Polygon', coordinates: kept[0] } : { type: 'MultiPolygon', coordinates: kept }
}

function shiftEast(g: Geometry): Geometry {
  // Alaska's western Aleutians lie past 180Â°; moving them to < -180 keeps the state in one piece on the map.
  const fix = (r: Ring): Ring => r.map(([x, y]) => [x > 0 ? x - 360 : x, y])
  return g.type === 'Polygon' ? { type: 'Polygon', coordinates: g.coordinates.map(fix) } : { type: 'MultiPolygon', coordinates: g.coordinates.map((p) => p.map(fix)) }
}

// --- Names -----------------------------------------------------------------------------------------------------------

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.trim() !== '-99' ? v.trim() : null)

/** Display names where Natural Earth's long name is a formal or abbreviated one. */
const DISPLAY: Record<string, string> = {
  RUS: 'Russia',
  CZE: 'Czechia',
  KOR: 'South Korea',
  PRK: 'North Korea',
  LAO: 'Laos',
  SWZ: 'Eswatini',
  CPV: 'Cabo Verde',
  BRN: 'Brunei',
  FLK: 'Falkland Islands',
  HMD: 'Heard Island and McDonald Islands',
  FRO: 'Faroe Islands',
  VAT: 'Vatican City',
  SGS: 'South Georgia and the South Sandwich Islands'
}

/** Spellings common in data sets (World Bank, UN, ISO short names, everyday usage) that Natural Earth lacks. */
const EXTRA: Record<string, string[]> = {
  USA: ['United States', 'US', 'U.S.', 'U.S.A.', 'America', 'United States of America'],
  GBR: ['UK', 'U.K.', 'Great Britain', 'Britain', 'United Kingdom of Great Britain and Northern Ireland'],
  KOR: ['Korea', 'Korea, Rep.', 'Korea, Republic of', 'Korea, South', 'S. Korea', 'Korea (South)', 'Republic of Korea'],
  PRK: ['Korea, Dem. Rep.', "Korea, Dem. People's Rep.", "Korea, Democratic People's Republic of", 'Korea, North', 'DPRK', 'DPR Korea', 'Korea (North)'],
  RUS: ['Russian Federation'],
  IRN: ['Iran, Islamic Rep.', 'Iran (Islamic Republic of)', 'Islamic Republic of Iran'],
  VNM: ['Viet Nam'],
  SYR: ['Syrian Arab Republic'],
  LAO: ['Lao PDR', "Lao People's Democratic Republic", "Lao People's Dem. Rep."],
  CZE: ['Czech Republic'],
  COD: ['DR Congo', 'DRC', 'D.R. Congo', 'Congo, Dem. Rep.', 'Congo (Kinshasa)', 'Congo-Kinshasa', 'Democratic Republic of Congo', 'Zaire'],
  COG: ['Congo, Rep.', 'Congo (Brazzaville)', 'Congo-Brazzaville', 'Republic of Congo', 'Congo Republic'],
  EGY: ['Egypt, Arab Rep.'],
  GMB: ['Gambia, The', 'The Gambia'],
  BHS: ['Bahamas, The', 'The Bahamas'],
  YEM: ['Yemen, Rep.'],
  VEN: ['Venezuela, RB', 'Venezuela (Bolivarian Republic of)'],
  BOL: ['Bolivia (Plurinational State of)'],
  MDA: ['Republic of Moldova', 'Moldova, Republic of'],
  FSM: ['Micronesia, Fed. Sts.', 'Micronesia (Federated States of)', 'Micronesia'],
  HKG: ['Hong Kong SAR, China', 'Hong Kong, China', 'Hong Kong SAR'],
  MAC: ['Macao SAR, China', 'Macau', 'Macao SAR', 'Macau SAR'],
  KGZ: ['Kyrgyz Republic'],
  SVK: ['Slovak Republic'],
  TUR: ['TÃ¼rkiye', 'Turkiye'],
  MMR: ['Burma'],
  MKD: ['Macedonia', 'FYROM', 'Macedonia, FYR', 'The former Yugoslav Republic of Macedonia'],
  PSX: ['State of Palestine', 'Palestinian Territories', 'Palestine, State of', 'West Bank and Gaza', 'PSE', 'PS'],
  TWN: ['Taiwan, China', 'Chinese Taipei', 'Taiwan, Province of China'],
  CHN: ["People's Republic of China", 'PRC', 'Mainland China'],
  ARE: ['UAE', 'U.A.E.'],
  NLD: ['Holland', 'The Netherlands', 'Netherlands (Kingdom of the)'],
  CIV: ["Cote d'Ivoire", 'Ivory Coast'],
  TZA: ['Tanzania, United Republic of', 'United Republic of Tanzania'],
  BIH: ['Bosnia', 'Bosnia-Herzegovina'],
  VAT: ['Holy See', 'Vatican'],
  STP: ['Sao Tome and Principe'],
  KNA: ['St. Kitts and Nevis'],
  LCA: ['St. Lucia'],
  VCT: ['St. Vincent and the Grenadines'],
  TLS: ['East Timor'],
  SWZ: ['Swaziland'],
  CPV: ['Cape Verde'],
  KOS: ['Kosovo', 'XK', 'XKX'],
  BRN: ['Brunei Darussalam'],
  VIR: ['Virgin Islands (U.S.)', 'US Virgin Islands', 'Virgin Islands, U.S.'],
  VGB: ['Virgin Islands (British)', 'Virgin Islands, British', 'BVI'],
  FLK: ['Falkland Islands (Malvinas)', 'Malvinas'],
  CUW: ['Curacao'],
  SXM: ['Sint Maarten (Dutch part)'],
  MAF: ['Saint Martin (French part)', 'St. Martin (French part)'],
  IRL: ['Republic of Ireland', 'Eire']
}

/** A region and the names and codes that refer to it, with how firmly each one does (higher wins a clash). */
interface Entry {
  name: string
  aliases: { text: string; rank: number }[]
}

function resolve(entries: Entry[], scope: string): string[][] {
  // An alias two regions both claim goes to the higher rank; a tie means it is ambiguous and goes to neither.
  const best = new Map<string, { idx: number; rank: number; tie: boolean }>()
  entries.forEach((e, idx) => {
    for (const a of [{ text: e.name, rank: 10 }, ...e.aliases]) {
      const k = normalizeRegion(a.text)
      if (!k) continue
      const cur = best.get(k)
      if (!cur || a.rank > cur.rank) best.set(k, { idx, rank: a.rank, tie: false })
      else if (cur.idx !== idx && a.rank === cur.rank) cur.tie = true
    }
  })
  const rows: string[][] = entries.map((e) => [e.name])
  const seen = entries.map((e) => new Set([normalizeRegion(e.name)]))
  for (const [idx, e] of entries.entries()) {
    for (const a of e.aliases) {
      const k = normalizeRegion(a.text)
      const b = best.get(k)
      if (!k || seen[idx].has(k)) continue
      if (b?.tie) console.warn(`${scope}: "${a.text}" is ambiguous; left out`)
      else if (b && b.idx !== idx) console.warn(`${scope}: "${a.text}" of ${e.name} belongs to ${entries[b.idx].name}`)
      if (!b || b.idx !== idx || b.tie) continue
      seen[idx].add(k)
      rows[idx].push(a.text)
    }
  }
  return rows
}

// --- Countries -------------------------------------------------------------------------------------------------------

const countries = (JSON.parse(readFileSync(countriesPath, 'utf8')) as { features: Feature[] }).features.filter((f) => f.properties.ADM0_A3 !== 'ATA')
const worldEntries: Entry[] = countries.map((f) => {
  const p = f.properties
  const a3 = String(p.ADM0_A3)
  const name = DISPLAY[a3] ?? text(p.NAME_LONG) ?? String(p.NAME)
  const names = ['NAME', 'NAME_LONG', 'ADMIN', 'NAME_EN', 'GEOUNIT', 'SUBUNIT', 'BRK_NAME', 'NAME_SORT', 'NAME_CIAWF', 'FORMAL_EN', 'NAME_ALT']
  return {
    name,
    aliases: [
      ...['ISO_A2', 'ISO_A3'].flatMap((k) => (text(p[k]) && /^[A-Z]{2,3}$/.test(String(p[k])) ? [{ text: String(p[k]), rank: 9 }] : [])),
      ...['ISO_A2_EH', 'ISO_A3_EH', 'ADM0_A3', 'WB_A2', 'WB_A3'].flatMap((k) => (text(p[k]) && /^[A-Z]{2,3}$/.test(String(p[k])) ? [{ text: String(p[k]), rank: 5 }] : [])),
      ...names.flatMap((k, i) => (text(p[k]) ? [{ text: String(p[k]), rank: i < 4 ? 8 : 6 }] : [])),
      ...(EXTRA[a3] ?? []).map((t) => ({ text: t, rank: 7 }))
    ]
  }
})
for (const a3 of Object.keys(EXTRA)) if (!countries.some((f) => f.properties.ADM0_A3 === a3)) throw new Error(`EXTRA names ${a3}, which is not a feature`)
const WORLD_TOL = 0.1
const world = countries.map((f, i) => ({ type: 'Feature', properties: { name: worldEntries[i].name }, geometry: simplifyGeometry(f.geometry, WORLD_TOL, 2) }))

// --- US states -------------------------------------------------------------------------------------------------------

const STATE_EXTRA: Record<string, string[]> = {
  DC: ['Washington DC', 'Washington, D.C.', 'Washington D.C.', 'D.C.', 'DC'],
  WA: ['Washington State']
}
const states = (JSON.parse(readFileSync(statesPath, 'utf8')) as { features: Feature[] }).features.filter((f) => f.properties.iso_a2 === 'US')
if (states.length !== 51) throw new Error(`expected 50 states and DC, got ${states.length}`)
const stateEntries: Entry[] = states.map((f) => {
  const p = f.properties
  const postal = String(p.postal)
  return {
    name: String(p.name),
    aliases: [
      { text: postal, rank: 9 },
      ...(text(p.iso_3166_2) ? [{ text: String(p.iso_3166_2), rank: 9 }] : []),
      ...(text(p.abbrev) ? [{ text: String(p.abbrev), rank: 6 }] : []),
      ...String(p.name_alt ?? '').split('|').flatMap((t) => (text(t) ? [{ text: t.trim(), rank: 6 }] : [])),
      ...(STATE_EXTRA[postal] ?? []).map((t) => ({ text: t, rank: 7 }))
    ]
  }
})
// The inhabited US territories join the states on the US map (Natural Earth draws them as countries, so they come from
// the countries file, under the same names as on the world map). The renderer insets them below the lower 48.
const TERRITORIES = ['PRI', 'VIR', 'GUM', 'MNP', 'ASM']
const territoryIdx = TERRITORIES.map((a3) => {
  const at = countries.findIndex((f) => f.properties.ADM0_A3 === a3)
  if (at < 0) throw new Error(`US territory ${a3} is not a feature`)
  return at
})
const usEntries: Entry[] = [...stateEntries, ...territoryIdx.map((i) => worldEntries[i])]
const US_TOL = 0.02
const us = [
  ...states.map((f, i) => ({
    type: 'Feature',
    properties: { name: stateEntries[i].name },
    geometry: simplifyGeometry(f.properties.postal === 'AK' ? shiftEast(f.geometry) : f.geometry, US_TOL, 2)
  })),
  ...territoryIdx.map((i) => ({ type: 'Feature', properties: { name: worldEntries[i].name }, geometry: simplifyGeometry(countries[i].geometry, US_TOL, 3) }))
]

// --- Write -------------------------------------------------------------------------------------------------------------

const sortByName = <T extends { properties: { name: string } }>(fs: T[]): T[] => [...fs].sort((a, b) => a.properties.name.localeCompare(b.properties.name))
const fc = (features: unknown[]): string => JSON.stringify({ type: 'FeatureCollection', features })
writeFileSync(out('src/renderer/src/assets/geo/world.json'), fc(sortByName(world)))
writeFileSync(out('src/renderer/src/assets/geo/us-states.json'), fc(sortByName(us)))

const table = (rows: string[][]): string => rows.sort((a, b) => a[0].localeCompare(b[0])).map((r) => `  ${JSON.stringify(r)}`).join(',\n')
writeFileSync(
  out('src/shared/geo/regions.ts'),
  `// Generated by scripts/make-geo.mts from Natural Earth 1:50m (public domain, naturalearthdata.com). Do not edit by
// hand: change the generator's name lists and run it again. Each row is a feature's name in the bundled GeoJSON
// (src/renderer/src/assets/geo) followed by the other names and codes that mean it.

/** Countries and territories (Antarctica is not drawn). */
export const WORLD_REGIONS: readonly (readonly string[])[] = [
${table(resolve(worldEntries, 'world'))}
]

/** The 50 US states, the District of Columbia and the inhabited territories (Puerto Rico, US Virgin Islands, Guam, Northern Mariana Islands, American Samoa). */
export const US_STATES: readonly (readonly string[])[] = [
${table(resolve(usEntries, 'us'))}
]
`
)
const kb = (rel: string): string => `${(readFileSync(out(rel)).length / 1024).toFixed(0)} KB`
console.log(`world: ${world.length} features, ${kb('src/renderer/src/assets/geo/world.json')}; us: ${us.length} features, ${kb('src/renderer/src/assets/geo/us-states.json')}; regions.ts ${kb('src/shared/geo/regions.ts')}`)
