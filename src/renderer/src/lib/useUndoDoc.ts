import { useCallback, useEffect, useMemo, useReducer, useRef, type SetStateAction } from 'react'
import type { ChartSpec } from '../../../shared/types'
import { canRedo, canUndo, peekRedo, peekUndo, type Where } from './history'
import { loadSharedFilters } from './sharedFilterStorage'
import type { SharedFilters } from './sharedFilters'
import type { DashItem } from './state'
import { docReducer, initDocState, type DocAction, type DocState } from './undoDoc'

export interface Applied {
  where: Where
  label: string
}

// Coalescing compares the times of two edits, so the clock must be monotonic: Date.now() can jump backwards (NTP, a manual
// change) and a backwards jump would otherwise merge edits made far apart. The reducer also refuses a negative gap.
// A function updater is applied to the current value inside the reducer, so two edits in one tick both land.
const asUpdater = <T,>(up: SetStateAction<T>): ((prev: T) => T) => (typeof up === 'function' ? (up as (prev: T) => T) : () => up)

/**
 * The document the user edits (Explore charts, dashboard items, dashboard filters) plus its undo history (#63).
 *
 * `edit*` record an undoable step; `*External` change the same state without one (data loading, refresh, the loader's own
 * adjustments) and drop any history step that touched what they changed. See lib/undoDoc.ts.
 */
export function useUndoDoc() {
  const [state, dispatch] = useReducer(docReducer, undefined, (): DocState => initDocState({ specs: {}, pins: [], filters: loadSharedFilters() }))
  // The newest state, also between a dispatch and the next render, so undo() can tell which step it is about to apply.
  const latest = useRef(state)
  latest.current = state
  const send = useCallback((action: DocAction): void => {
    latest.current = docReducer(latest.current, action)
    dispatch(action)
  }, [])

  // A text field's edit is finished when it loses focus, so the next change must not merge into it.
  useEffect(() => {
    const onFocusOut = (e: FocusEvent): void => {
      const tag = (e.target as Element | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') send({ type: 'seal' })
    }
    window.addEventListener('focusout', onFocusOut)
    return () => window.removeEventListener('focusout', onFocusOut)
  }, [send])

  const api = useMemo(
    () => ({
      setSpecsExternal: (up: SetStateAction<Record<string, ChartSpec>>): void => {
        const f = asUpdater(up)
        send({ type: 'external', update: (doc) => ({ specs: f(doc.specs) }) })
      },
      setPinsExternal: (up: SetStateAction<DashItem[]>): void => {
        const f = asUpdater(up)
        send({ type: 'external', update: (doc) => ({ pins: f(doc.pins) }) })
      },
      setFiltersExternal: (up: SetStateAction<SharedFilters>): void => {
        const f = asUpdater(up)
        send({ type: 'external', update: (doc) => ({ filters: f(doc.filters) }) })
      },
      editSpec: (spec: ChartSpec): void => send({ type: 'editSpec', spec, at: performance.now() }),
      editPins: (update: DashItem[] | ((prev: DashItem[]) => DashItem[])): void => send({ type: 'editPins', update, at: performance.now() }),
      editFilters: (update: SharedFilters | ((prev: SharedFilters) => SharedFilters)): void => send({ type: 'editFilters', update, at: performance.now() }),
      forgetDataset: (datasetId: string): void => send({ type: 'forgetDataset', datasetId }),
      /** A whole new document (a workspace was opened): the history starts empty. The dashboard filters stay as they are. */
      reset: (next: { specs: Record<string, ChartSpec>; pins: DashItem[] }): void => send({ type: 'reset', doc: { ...next, filters: latest.current.doc.filters } }),
      /** Steps back; returns the step's label and where it was made (so the app can show it), or null when there was nothing to undo. */
      undo: (): Applied | null => {
        const entry = peekUndo(latest.current.history)
        if (!entry) return null
        send({ type: 'undo' })
        return { where: entry.where, label: entry.label }
      },
      redo: (): Applied | null => {
        const entry = peekRedo(latest.current.history)
        if (!entry) return null
        send({ type: 'redo' })
        return { where: entry.where, label: entry.label }
      }
    }),
    [send]
  )

  return {
    specs: state.doc.specs,
    pins: state.doc.pins,
    sharedFilters: state.doc.filters,
    ...api,
    canUndo: canUndo(state.history),
    canRedo: canRedo(state.history),
    undoLabel: peekUndo(state.history)?.label,
    redoLabel: peekRedo(state.history)?.label
  }
}

