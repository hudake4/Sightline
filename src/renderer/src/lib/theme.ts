import { useEffect, useState } from 'react'

/** Categorical slots in fixed order. Dark values are the same hues re-stepped for the dark surface. */
export const CATEGORICAL = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#008300', '#9085e9', '#e66767']
}

export const SEQUENTIAL = {
  light: ['#cde2fb', '#9ec5f4', '#5598e7', '#256abf', '#104281'],
  dark: ['#0d366b', '#184f95', '#2a78d6', '#6da7ec', '#b7d3f6']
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

export const CHROME: Record<'light' | 'dark', Chrome> = {
  light: { surface: '#fcfcfb', ink: '#0b0b0b', ink2: '#52514e', muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7', other: '#898781' },
  dark: { surface: '#1a1a19', ink: '#f0efec', ink2: '#c3c2b7', muted: '#898781', grid: '#2c2c2a', axis: '#383835', other: '#898781' }
}

export function useDark(): boolean {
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
