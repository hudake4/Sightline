import { useEffect, useState, useSyncExternalStore } from 'react'

export type Mode = 'system' | 'light' | 'dark'
export type Scheme = 'light' | 'dark'

/** The user's look-and-feel choices. Saved on this computer, not in workspace files. */
export interface Appearance {
  mode: Mode
  /** A preset id, or 'custom' to use `custom`. */
  palette: string
  /** Eight hex colors, used in both light and dark mode when palette is 'custom'. */
  custom: string[]
}

export const SLOTS = 8

export interface Preset {
  id: string
  name: string
  light: string[]
  /** Same hues re-stepped for the dark surface. */
  dark: string[]
  sequential?: { light: string[]; dark: string[] }
}

/** Mixes two #rrggbb colors; t is how much of `b` to use (0–1). */
export function mix(a: string, b: string, t: number): string {
  const p = (hex: string, i: number): number => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const ch = (i: number): string =>
    Math.round(p(a, i) + (p(b, i) - p(a, i)) * t)
      .toString(16)
      .padStart(2, '0')
  return `#${ch(0)}${ch(1)}${ch(2)}`
}

const brighten = (colors: string[]): string[] => colors.map((c) => mix(c, '#ffffff', 0.18))

function preset(id: string, name: string, light: string[], dark?: string[]): Preset {
  return { id, name, light, dark: dark ?? brighten(light) }
}

export const PRESETS: Preset[] = [
  {
    id: 'default',
    name: 'Default',
    light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767'],
    sequential: {
      light: ['#cde2fb', '#9ec5f4', '#5598e7', '#256abf', '#104281'],
      dark: ['#0d366b', '#184f95', '#2a78d6', '#6da7ec', '#b7d3f6']
    }
  },
  preset(
    'colorblind',
    'Colorblind-safe',
    ['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7', '#56b4e9', '#c9bd00', '#7a7a7a'],
    ['#3a9ad9', '#e69f00', '#18b88b', '#e8743a', '#d98fb8', '#6cc3f0', '#f0e442', '#b3b3b3']
  ),
  preset('vivid', 'Vivid', ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#0aa5a5', '#c9a800', '#f032e6']),
  preset('earth', 'Earth', ['#8c5a2b', '#5b7f3a', '#c08a2e', '#a34a3a', '#4f7a82', '#7a5c8c', '#8a8a4a', '#6b6b6b']),
  preset('ocean', 'Ocean', ['#1f5fa8', '#2a9d9d', '#5b8fd6', '#1b7f6f', '#7a6fd0', '#4aa3c8', '#2b4c8c', '#8ab4a0'])
]

/** The default palette by scheme. Charts read the user's palette from their context; this is what they use when it has none. */
export const CATEGORICAL = { light: PRESETS[0].light, dark: PRESETS[0].dark }
export const SEQUENTIAL = { light: PRESETS[0].sequential!.light, dark: PRESETS[0].sequential!.dark }

export const DEFAULT_APPEARANCE: Appearance = { mode: 'system', palette: 'default', custom: PRESETS[0].light }

/** Five steps for heatmaps, built from one color: light to strong on a light surface, the reverse on a dark one. */
function ramp(base: string, scheme: Scheme): string[] {
  return scheme === 'dark'
    ? [mix(base, '#000000', 0.62), mix(base, '#000000', 0.32), base, mix(base, '#ffffff', 0.35), mix(base, '#ffffff', 0.7)]
    : [mix(base, '#ffffff', 0.8), mix(base, '#ffffff', 0.55), mix(base, '#ffffff', 0.2), mix(base, '#000000', 0.2), mix(base, '#000000', 0.5)]
}

export interface ChartColors {
  /** Categorical slots in fixed order. */
  categorical: string[]
  sequential: string[]
}

export function resolveColors(a: Appearance, scheme: Scheme): ChartColors {
  const p = PRESETS.find((x) => x.id === a.palette)
  if (p) return { categorical: p[scheme], sequential: p.sequential?.[scheme] ?? ramp(p[scheme][0], scheme) }
  const custom = a.custom.length === SLOTS ? a.custom : PRESETS[0].light
  return { categorical: custom, sequential: ramp(custom[0], scheme) }
}

export interface Chrome {
  surface: string
  ink: string
  ink2: string
  muted: string
  grid: string
  axis: string
  other: string
}

export const CHROME: Record<Scheme, Chrome> = {
  light: { surface: '#fcfcfb', ink: '#0b0b0b', ink2: '#52514e', muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7', other: '#898781' },
  dark: { surface: '#1a1a19', ink: '#f0efec', ink2: '#c3c2b7', muted: '#898781', grid: '#2c2c2a', axis: '#383835', other: '#898781' }
}

// --- Store -----------------------------------------------------------------------------------------------------

const KEY = 'sightline.appearance'
const HEX = /^#[0-9a-f]{6}$/i

function sanitize(raw: unknown): Appearance {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Appearance>
  const mode: Mode = o.mode === 'light' || o.mode === 'dark' ? o.mode : 'system'
  const palette = o.palette === 'custom' || PRESETS.some((p) => p.id === o.palette) ? (o.palette as string) : DEFAULT_APPEARANCE.palette
  const custom = Array.isArray(o.custom) && o.custom.length === SLOTS && o.custom.every((c) => typeof c === 'string' && HEX.test(c)) ? o.custom : DEFAULT_APPEARANCE.custom
  return { mode, palette, custom }
}

function load(): Appearance {
  try {
    const text = localStorage.getItem(KEY)
    return sanitize(text ? JSON.parse(text) : null)
  } catch {
    return DEFAULT_APPEARANCE
  }
}

let current: Appearance = DEFAULT_APPEARANCE
const listeners = new Set<() => void>()

function applyMode(mode: Mode): void {
  const root = document.documentElement
  if (mode === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', mode)
}

/** Reads the saved choices and applies the mode. Call once before the first render so there is no flash. */
export function initAppearance(): void {
  current = load()
  applyMode(current.mode)
}

export function setAppearance(patch: Partial<Appearance>): void {
  current = sanitize({ ...current, ...patch })
  applyMode(current.mode)
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // Storage can be unavailable; the choice then lasts until the app closes.
  }
  listeners.forEach((l) => l())
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => current
  )
}

function useSystemDark(): boolean {
  const query = '(prefers-color-scheme: dark)'
  const [dark, setDark] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = (): void => setDark(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return dark
}

/** True when the interface is showing the dark theme, whether chosen or following the system. */
export function useDark(): boolean {
  const { mode } = useAppearance()
  const system = useSystemDark()
  return mode === 'system' ? system : mode === 'dark'
}

/** Keeps CSS that is not part of a chart (profile meters, sparklines) in step with the first chart color. */
export function useThemeSync(): void {
  const appearance = useAppearance()
  const dark = useDark()
  const first = resolveColors(appearance, dark ? 'dark' : 'light').categorical[0]
  useEffect(() => {
    document.documentElement.style.setProperty('--bar', first)
    return () => {
      document.documentElement.style.removeProperty('--bar')
    }
  }, [first])
}
