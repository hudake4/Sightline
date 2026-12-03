// Small statistical helpers behind the Insights tab. Pure functions, so they can be tested without a database.

/** Complementary error function (Numerical Recipes erfcc, relative error below 1.2e-7). */
export function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    )
  return x >= 0 ? r : 2 - r
}

/** Two-sided p-value that a correlation `r` measured on `n` pairs is really zero (Fisher z approximation). */
export function corrPValue(r: number, n: number): number {
  if (!Number.isFinite(r) || n < 4) return 1
  const clamped = Math.max(-0.999999, Math.min(0.999999, r))
  return erfc((Math.abs(Math.atanh(clamped)) * Math.sqrt(n - 3)) / Math.SQRT2)
}

export const formatP = (p: number): string => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`)

export interface Group {
  n: number
  mean: number
  /** Sample variance within the group. */
  variance: number
}

export interface Anova {
  /** Share of the variation explained by the grouping (0-1), biased upwards when there are many small groups. */
  eta2: number
  /** The same share corrected for the number of groups; this is what findings are judged on. */
  adjusted: number
  groups: number
  n: number
}

/** One-way ANOVA effect size for a measure split into groups. */
export function anova(groups: Group[]): Anova | null {
  const g = groups.filter((x) => x.n > 0 && Number.isFinite(x.mean))
  const k = g.length
  const n = g.reduce((s, x) => s + x.n, 0)
  if (k < 2 || n <= k) return null
  const grand = g.reduce((s, x) => s + x.n * x.mean, 0) / n
  const ssb = g.reduce((s, x) => s + x.n * (x.mean - grand) ** 2, 0)
  const ssw = g.reduce((s, x) => s + (x.n - 1) * (Number.isFinite(x.variance) ? x.variance : 0), 0)
  const sst = ssb + ssw
  if (!(sst > 0)) return null
  const eta2 = ssb / sst
  return { eta2, adjusted: Math.max(0, 1 - (1 - eta2) * ((n - 1) / (n - k))), groups: k, n }
}

export interface Fit {
  slope: number
  intercept: number
  r: number
  n: number
}

/** Least-squares line through (x, y) points with the correlation of the two. Null when there is no spread to fit. */
export function linearFit(x: number[], y: number[]): Fit | null {
  const n = Math.min(x.length, y.length)
  if (n < 3) return null
  let sx = 0
  let sy = 0
  for (let i = 0; i < n; i++) {
    sx += x[i]
    sy += y[i]
  }
  const mx = sx / n
  const my = sy / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2
    syy += (y[i] - my) ** 2
    sxy += (x[i] - mx) * (y[i] - my)
  }
  if (!(sxx > 0) || !(syy > 0)) return null
  return { slope: sxy / sxx, intercept: my - (sxy / sxx) * mx, r: sxy / Math.sqrt(sxx * syy), n }
}

export function median(values: number[]): number {
  if (!values.length) return NaN
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

// Column naming and shape heuristics

const ID_NAME = /(^|[_\s.-])(id|uuid|guid|key|no|num|number|index|idx|sku|ref)$/i
const ID_CAMEL = /[a-z](Id|ID|Key|Uuid)$/
const YEAR_NAME = /(^|[_\s.-])(year|yr|fy)([_\s.-]|$)|[a-z]Year$/i
const INTEGER_TYPE = /INT/i

/** True when the column name says it labels rows rather than measures them. */
export const idLikeName = (name: string): boolean => ID_NAME.test(name.trim()) || ID_CAMEL.test(name.trim())

export interface ShapeInput {
  name: string
  type: string
  count: number
  distinct: number
  min: number | string | null
  max: number | string | null
}

/** A whole-number column that labels rows: named like an ID and nearly unique, or unique and counting up by one. */
export function isNumericIdentifier(c: ShapeInput): boolean {
  if (!INTEGER_TYPE.test(c.type) || c.count < 20) return false
  if (idLikeName(c.name)) return c.distinct / c.count >= 0.9
  if (c.distinct !== c.count) return false
  const lo = Number(c.min)
  const hi = Number(c.max)
  return Number.isFinite(lo) && Number.isFinite(hi) && hi - lo + 1 === c.count
}

/** A whole-number column holding calendar years: averaging it or correlating with it means nothing. */
export function isYearLike(c: ShapeInput): boolean {
  if (!INTEGER_TYPE.test(c.type) || !YEAR_NAME.test(c.name)) return false
  const lo = Number(c.min)
  const hi = Number(c.max)
  return lo >= 1800 && hi <= 2200
}

/** Placeholder text people type where a value is missing. */
export const PLACEHOLDERS = ['n/a', 'na', '#n/a', 'null', 'nil', 'none', 'nan', '-', '--', '?', 'tbd', 'unknown', 'missing', 'not available', '(blank)', 'blank']
