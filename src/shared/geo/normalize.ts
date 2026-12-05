// How region names are compared: one canonical spelling per name, so 'Côte d’Ivoire', "cote d'ivoire" and
// 'COTE DIVOIRE' meet, as do 'U.S.A.' and 'usa', 'St. Kitts & Nevis' and 'Saint Kitts and Nevis'.
// Shared by the gazetteer generator (scripts/make-geo.mts), the main-process query and the tests.

/** The canonical spelling of a region name or code: lower case, no accents, dots or punctuation, single spaces. */
export function normalizeRegion(value: string): string {
  let s = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // Dots and apostrophes vanish (U.S.A. -> usa, d'Ivoire -> divoire); other punctuation separates words.
    .replace(/[.'’‘`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  s = s.replace(/^the /, '')
  // Abbreviations Natural Earth and common data sets use for the same words.
  // Only inside a longer name: a lone 'Islands' or 'Saint' must not turn into 'is' / 'st', which are country codes.
  if (s.includes(' ')) s = s.replace(/\bsaint\b/g, 'st').replace(/\bislands\b/g, 'is').replace(/\bisland\b/g, 'is')
  return s
}

/**
 * Other spellings worth trying when the value itself is not a known name, most likely first:
 * - 'Korea, Republic of' -> 'Republic of Korea'; 'Gambia, The' -> 'The Gambia'
 * - 'Bolivia (Plurinational State of)' -> 'Bolivia'
 */
export function regionVariants(value: string): string[] {
  const out: string[] = []
  const comma = value.split(',')
  if (comma.length === 2 && comma[1].trim()) out.push(`${comma[1].trim()} ${comma[0].trim()}`)
  const bare = value.replace(/\([^)]*\)/g, ' ').trim()
  if (bare && bare !== value.trim()) out.push(bare)
  return out
}
