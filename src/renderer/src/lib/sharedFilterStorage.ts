import { parseSharedFilters, type SharedFilters } from './sharedFilters'

// Shared filters are remembered per file path in localStorage, the same way pins are today.
const KEY = 'sightline.sharedFilters'

export function loadSharedFilters(): SharedFilters {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? parseSharedFilters(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

export function saveSharedFilters(filters: SharedFilters): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(filters))
  } catch {
    /* storage unavailable: filters last for this session only */
  }
}
