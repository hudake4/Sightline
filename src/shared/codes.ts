// Automatic numeric codes for text columns. A text column with a handful of distinct values gets a numeric
// twin ("segment #") whose value n stands for labels[n - 1]; the labels are the dictionary the charts use.

/** Most distinct values a text column may have to be coded. Beyond this a legend is unreadable anyway. */
export const MAX_CODES = 30

/** Scales whose values have a natural order, so "Low, Medium, High" is coded 1, 2, 3 and not alphabetically. */
const SCALES: string[][] = [
  ['none', 'very low', 'minimal', 'low', 'minor', 'mild', 'small', 'medium', 'med', 'moderate', 'average', 'major', 'high', 'large', 'severe', 'very high', 'critical', 'extreme'],
  ['never', 'rarely', 'seldom', 'sometimes', 'occasionally', 'often', 'frequently', 'usually', 'always'],
  ['strongly disagree', 'disagree', 'somewhat disagree', 'neutral', 'somewhat agree', 'agree', 'strongly agree'],
  ['very dissatisfied', 'dissatisfied', 'neutral', 'satisfied', 'very satisfied'],
  ['very poor', 'poor', 'fair', 'average', 'good', 'very good', 'excellent'],
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
  ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
]

const natural = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0)

/** The order in which values get codes 1..n: a known scale if every value belongs to one, else A to Z. */
export function orderLabels(values: string[]): string[] {
  if (values.length >= 2) {
    for (const scale of SCALES) {
      const rank = new Map(scale.map((v, i) => [v, i]))
      const at = (v: string): number | undefined => rank.get(v.trim().toLowerCase())
      if (values.every((v) => at(v) !== undefined)) return [...values].sort((a, b) => at(a)! - at(b)! || natural(a, b))
    }
  }
  return [...values].sort(natural)
}

/** What a code means. Averages and other fractions name the nearest value, e.g. "1.7 (≈ Medium)". */
export function codeText(v: number, labels: string[]): string | null {
  const exact = Number.isInteger(v) ? labels[v - 1] : undefined
  if (exact !== undefined) return exact
  const near = labels[Math.round(v) - 1]
  return near === undefined ? null : `${+v.toFixed(2)} (≈ ${near})`
}

/** The code a label stands for, as the text a filter carries; null when it is not in the dictionary. */
export function codeOf(labels: string[], label: string): string | null {
  const i = labels.indexOf(label)
  return i < 0 ? null : String(i + 1)
}
