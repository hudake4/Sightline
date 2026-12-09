/**
 * Data cleaning (#65): the steps a user applies to a dataset from an Insights finding. Pure, so the main process, the
 * renderer and the workspace format all share one definition. The steps are rules (not value snapshots), so they stay
 * meaningful when they are re-applied after a Refresh or when a workspace is reopened.
 */
import type { DatasetInfo } from './types'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export type CleaningStep =
  | { id: string; kind: 'removeDuplicates'; enabled?: boolean }
  | { id: string; kind: 'convertType'; column: string; to: 'number' | 'date'; enabled?: boolean }
  | { id: string; kind: 'mergeVariants'; column: string; enabled?: boolean }
  | { id: string; kind: 'fillMissing'; column: string; with: 'value' | 'mean' | 'median' | 'mostCommon'; value?: string | number; enabled?: boolean }
  | { id: string; kind: 'dropMissing'; column: string; enabled?: boolean }

/** What a finding suggests: a step that has no id yet. */
export type CleaningStepDraft = DistributiveOmit<CleaningStep, 'id'>

/** One button on an Insights finding (`Insight.fixes`). */
export interface CleaningFix {
  label: string
  step: CleaningStepDraft
}

/** What happened to one step when the pipeline was built. */
export interface StepStatus {
  id: string
  /** `noop`: nothing to do (e.g. converting a column that already is numeric). `unsupported`: a kind from a newer build. */
  state: 'applied' | 'off' | 'failed' | 'unsupported' | 'noop'
  error?: string
  rowsBefore: number
  rowsAfter: number
  cellsChanged: number
}

export type CleaningPreview =
  | {
      ok: true
      rowsBefore: number
      rowsAfter: number
      cellsChanged: number
      /** Before → after pairs, or samples of removed rows: at most ~8, plain values. */
      examples: { before: string; after: string; rows: number }[]
      warnings: string[]
    }
  | { ok: false; error: string }

export type CleaningResult =
  | { ok: true; dataset: DatasetInfo; status: StepStatus[]; calcFailures: { name: string; error: string }[] }
  | { ok: false; error: string }

/** `strict` refuses when a calculated field would stop working; `restore` skips the failing fields and reports them. */
export type CleaningMode = 'strict' | 'restore'

const KINDS = ['removeDuplicates', 'convertType', 'mergeVariants', 'fillMissing', 'dropMissing'] as const
const FILL_WITH = ['value', 'mean', 'median', 'mostCommon'] as const

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isColumn = (v: unknown): v is string => typeof v === 'string' && v !== ''

/** The step when it is well formed, `null` when it is malformed. A kind this build does not know is kept as it is. */
function cleanStep(raw: unknown): CleaningStep | null {
  if (!isRecord(raw) || !isStr(raw.id) || raw.id === '' || !isStr(raw.kind)) return null
  const known = (KINDS as readonly string[]).includes(raw.kind)
  // A kind from a newer build: keep it untouched so it round-trips through this one.
  if (!known) return raw as unknown as CleaningStep
  if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') return null
  const base = { id: raw.id, ...(raw.enabled === undefined ? {} : { enabled: raw.enabled }) }
  switch (raw.kind) {
    case 'removeDuplicates':
      return { ...base, kind: 'removeDuplicates' }
    case 'convertType':
      if (!isColumn(raw.column) || (raw.to !== 'number' && raw.to !== 'date')) return null
      return { ...base, kind: 'convertType', column: raw.column, to: raw.to }
    case 'mergeVariants':
      if (!isColumn(raw.column)) return null
      return { ...base, kind: 'mergeVariants', column: raw.column }
    case 'dropMissing':
      if (!isColumn(raw.column)) return null
      return { ...base, kind: 'dropMissing', column: raw.column }
    case 'fillMissing': {
      if (!isColumn(raw.column) || !(FILL_WITH as readonly unknown[]).includes(raw.with)) return null
      const how = raw.with as (typeof FILL_WITH)[number]
      let value: string | number | undefined
      if (raw.value !== undefined) {
        if (isStr(raw.value) || (typeof raw.value === 'number' && Number.isFinite(raw.value))) value = raw.value
        else return null
      }
      if (how === 'value' && value === undefined) return null
      return { ...base, kind: 'fillMissing', column: raw.column, with: how, ...(value === undefined ? {} : { value }) }
    }
  }
  return null
}

/**
 * Sanitises steps read from a workspace file or the renderer. Well-formed steps are kept in order; a kind this build does
 * not know is kept as it is (status `unsupported`) so it survives a save; anything else is dropped and counted. Repeated
 * ids count as malformed (the later copy is dropped), because status and toggles are keyed by id.
 */
export function sanitizeCleaningSteps(raw: unknown): { steps: CleaningStep[]; dropped: number } {
  if (raw === undefined || raw === null) return { steps: [], dropped: 0 }
  if (!Array.isArray(raw)) return { steps: [], dropped: 1 }
  const steps: CleaningStep[] = []
  const seen = new Set<string>()
  let dropped = 0
  for (const item of raw) {
    const step = cleanStep(item)
    if (!step || seen.has(step.id)) {
      dropped++
      continue
    }
    seen.add(step.id)
    steps.push(step)
  }
  return { steps, dropped }
}

const FILL_LABEL: Record<(typeof FILL_WITH)[number], string> = {
  value: 'a value',
  mean: 'the average',
  median: 'the median',
  mostCommon: 'the most common value'
}

/** A one-line description of what a step does, for the steps list ("Remove duplicate rows", "Convert amount to numbers"). */
export function describeStep(s: CleaningStep): string {
  switch (s.kind) {
    case 'removeDuplicates':
      return 'Remove duplicate rows'
    case 'convertType':
      return `Convert ${s.column} to ${s.to === 'date' ? 'dates' : 'numbers'}`
    case 'mergeVariants':
      return `Merge spellings of ${s.column} (most common spelling wins)`
    case 'fillMissing': {
      const what = s.with === 'value' && s.value !== undefined && s.value !== '' ? `“${s.value}”` : FILL_LABEL[s.with]
      return `Fill empty ${s.column} with ${what}`
    }
    case 'dropMissing':
      return `Drop rows where ${s.column} is empty`
    default: {
      const kind = (s as { kind?: unknown }).kind
      return `Unsupported step (${isStr(kind) ? kind : 'unknown'})`
    }
  }
}
