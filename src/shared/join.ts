import { dbRefLabel, isDbRef } from './database.ts'
import { isUrlRef, urlDisplayName } from './importUrl.ts'
import type { DatasetInfo, JoinDef, JoinType } from './types'

export const JOIN_TYPES: JoinType[] = ['inner', 'left', 'right', 'full']

const PREFIX = 'join:'

/**
 * Stable identity of a loaded dataset. Join definitions refer to datasets by it. Sheets of one Excel workbook share a
 * path, so the worksheet is part of the key; a joined dataset's `path` is already its own key.
 */
export function sourceKey(ds: Pick<DatasetInfo, 'path' | 'sheet'>): string {
  return ds.sheet === undefined ? ds.path : `${ds.path}#${ds.sheet}`
}

/**
 * Source key of a joined dataset. It is derived from the definition alone, so re-creating the
 * same join after a restart gives the same key and pins keyed on it find the dataset again.
 */
export function joinKey(def: JoinDef): string {
  return PREFIX + JSON.stringify({ type: def.type, left: def.left, right: def.right, keys: def.keys.map((k) => [k.left, k.right]) })
}

export function parseJoinKey(key: string): JoinDef | null {
  if (!key.startsWith(PREFIX)) return null
  try {
    const v = JSON.parse(key.slice(PREFIX.length)) as { type: JoinType; left: string; right: string; keys: [string, string][] }
    if (!JOIN_TYPES.includes(v.type) || typeof v.left !== 'string' || typeof v.right !== 'string' || !Array.isArray(v.keys)) return null
    if (!v.keys.every((k) => Array.isArray(k) && typeof k[0] === 'string' && typeof k[1] === 'string')) return null
    return { type: v.type, left: v.left, right: v.right, keys: v.keys.map(([left, right]) => ({ left, right })) }
  } catch {
    return null
  }
}

/** File name without its extension; an Excel sheet (`book.xlsx / Sales`) keeps its sheet (`book / Sales`). */
export function stem(name: string): string {
  return name.replace(/\.[^.\\/\s]+( \/ .+)$/, '$1').replace(/\.[^.\\/]+$/, '') || name
}

export function joinName(def: JoinDef, leftName: string, rightName: string): string {
  return `${stem(leftName)} + ${stem(rightName)} (${def.type} join)`
}

/** Readable name for a source key: the file name, or the joined files for a join. */
export function sourceLabel(key: string): string {
  const def = parseJoinKey(key)
  if (!def) {
    // A web address (#49) is a source key as it is; its `#` is a fragment, not a worksheet.
    if (isUrlRef(key)) return urlDisplayName(key)
    // A table of a database (#64): its reference ends in `#table`, which is not a worksheet either.
    if (isDbRef(key)) return dbRefLabel(key)
    // `file.xlsx#Sheet`: Excel sheet names cannot contain path separators, so a `#` followed by none marks the sheet.
    const hash = key.lastIndexOf('#')
    const sheet = hash > 0 && !/[\\/]/.test(key.slice(hash + 1)) ? key.slice(hash + 1) : null
    const file = (sheet === null ? key : key.slice(0, hash)).split(/[\\/]/).pop() ?? key
    return sheet === null ? file : `${file} / ${sheet}`
  }
  return joinName(def, sourceLabel(def.left), sourceLabel(def.right))
}
