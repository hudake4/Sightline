// Small layout choices the person makes (a collapsed panel) and the window sizes the layout reacts to. They are
// conveniences: without storage they are simply not remembered, and nothing here is saved in a workspace.

/** Below this window width (px) the Explore view starts with the Drivers panel closed: the chart needs the room. */
export const NARROW_WINDOW = 1200

/** Whether the Drivers panel starts open: on a wide window yes, on a narrow one no. An explicit choice made earlier wins. */
export function driversOpenByDefault(windowWidth: number, saved?: boolean): boolean {
  return saved ?? windowWidth >= NARROW_WINDOW
}

/** Below this window width (px) the Explore field list starts folded away too: at about 1000 px the chart is cramped beside it. */
export const COMPACT_WINDOW = 1100

/** Below this width (px) the sidebar starts as the icon rail: the 248 px sidebar would leave under 650 px for the tabs and content. */
export const TINY_WINDOW = 900

/** Whether the Explore field list starts folded away: on a narrow window yes. An explicit choice made earlier wins. */
export function fieldsHiddenByDefault(windowWidth: number, saved?: boolean): boolean {
  return saved ?? windowWidth < COMPACT_WINDOW
}

/** Whether the sidebar starts as the icon rail: on a very narrow window yes. An explicit choice made earlier wins. */
export function railedByDefault(windowWidth: number, saved?: boolean): boolean {
  return saved ?? windowWidth < TINY_WINDOW
}

/** A saved yes/no, or `undefined` when nothing was saved (or storage is unavailable). */
export function readFlag(key: string): boolean | undefined {
  try {
    const v = localStorage.getItem(key)
    return v === '1' ? true : v === '0' ? false : undefined
  } catch {
    return undefined
  }
}

export function saveFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0')
  } catch {
    // Not remembered, which is fine.
  }
}

export const PREF = {
  /** The sidebar is folded to an icon rail. */
  sidebarRail: 'sightline.sidebarRail',
  /** The Explore field list is folded away. */
  fieldsHidden: 'sightline.exploreFieldsHidden',
  /** The Explore Drivers panel is open (absent: decided by the window width). */
  driversOpen: 'sightline.exploreDriversOpen',
  /** The Data tab uses compact rows. */
  dataCompact: 'sightline.dataCompactRows'
} as const
