// @vitest-environment happy-dom
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChartColorsDialog, ThemeSwitch } from '../components/Appearance'
import { CATEGORICAL, CHROME, DEFAULT_APPEARANCE, PRESETS, SLOTS, initAppearance, mix, resolveColors, setAppearance, useAppearance, useDark, useThemeSync } from './theme'

const HEX = /^#[0-9a-f]{6}$/i

beforeEach(() => {
  localStorage.clear()
  initAppearance() // back to the defaults
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.style.removeProperty('--bar')
})

describe('mix', () => {
  it('blends two colors by the given share of the second', () => {
    expect(mix('#000000', '#ffffff', 0)).toBe('#000000')
    expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff')
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#ff0000', '#0000ff', 0.5)).toBe('#800080')
  })
})

// REQ-A11Y-008 Color
describe('palettes', () => {
  it('offers a colorblind-safe palette next to the default', () => {
    expect(PRESETS.map((p) => p.id)).toContain('colorblind')
    expect(PRESETS.find((p) => p.id === 'colorblind')?.name).toBe('Colorblind-safe')
  })

  it('gives every preset eight valid colors for light and dark mode', () => {
    for (const p of PRESETS) {
      for (const scheme of ['light', 'dark'] as const) {
        expect(p[scheme], `${p.id} ${scheme}`).toHaveLength(SLOTS)
        for (const c of p[scheme]) expect(c).toMatch(HEX)
      }
    }
  })

  it('has no repeated color within a preset, so series stay tellable apart', () => {
    for (const p of PRESETS) for (const scheme of ['light', 'dark'] as const) expect(new Set(p[scheme]).size, `${p.id} ${scheme}`).toBe(SLOTS)
  })

  it('keeps the colorblind-safe palette on the Okabe–Ito hues (blue, orange, green, vermilion, purple)', () => {
    const light = PRESETS.find((p) => p.id === 'colorblind')!.light
    expect(light.slice(0, 5)).toEqual(['#0072b2', '#e69f00', '#009e73', '#d55e00', '#cc79a7'])
  })

  it('lets the dark default differ from the light one', () => {
    expect(CATEGORICAL.dark).not.toEqual(CATEGORICAL.light)
  })

  it('has a five-step heatmap ramp for every preset and scheme', () => {
    for (const p of PRESETS) for (const scheme of ['light', 'dark'] as const) expect(resolveColors({ ...DEFAULT_APPEARANCE, palette: p.id }, scheme).sequential, `${p.id} ${scheme}`).toHaveLength(5)
  })

  it('uses a custom palette in both schemes, and builds the ramp from its first color', () => {
    const custom = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666', '#777777', '#888888']
    const light = resolveColors({ mode: 'system', palette: 'custom', custom }, 'light')
    const dark = resolveColors({ mode: 'system', palette: 'custom', custom }, 'dark')
    expect(light.categorical).toEqual(custom)
    expect(dark.categorical).toEqual(custom)
    expect(light.sequential).toHaveLength(5)
    expect(light.sequential).not.toEqual(dark.sequential)
  })

  it('falls back to the default colors for a custom palette of the wrong size', () => {
    expect(resolveColors({ mode: 'system', palette: 'custom', custom: ['#111111'] }, 'light').categorical).toEqual(PRESETS[0].light)
  })

  it('has chart chrome (text, grid) for both schemes', () => {
    for (const scheme of ['light', 'dark'] as const) for (const v of Object.values(CHROME[scheme])) expect(v).toMatch(HEX)
  })
})

describe('appearance store', () => {
  it('starts on the system theme with the default palette', () => {
    expect(DEFAULT_APPEARANCE).toMatchObject({ mode: 'system', palette: 'default' })
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('applies a pinned mode to the page, and removes it for the system mode', () => {
    setAppearance({ mode: 'dark' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    setAppearance({ mode: 'light' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    setAppearance({ mode: 'system' })
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
  })

  it('remembers the choice on this computer and restores it at start-up', () => {
    setAppearance({ mode: 'dark', palette: 'colorblind' })
    expect(JSON.parse(localStorage.getItem('sightline.appearance')!)).toMatchObject({ mode: 'dark', palette: 'colorblind' })
    document.documentElement.removeAttribute('data-theme')
    initAppearance()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    const { result } = renderHook(() => useAppearance())
    expect(result.current.palette).toBe('colorblind')
  })

  it('ignores saved garbage: unknown modes and palettes, malformed colors, broken JSON', () => {
    localStorage.setItem('sightline.appearance', JSON.stringify({ mode: 'neon', palette: 'nope', custom: ['red'] }))
    initAppearance()
    expect(renderHook(() => useAppearance()).result.current).toEqual(DEFAULT_APPEARANCE)
    localStorage.setItem('sightline.appearance', '{not json')
    initAppearance()
    expect(renderHook(() => useAppearance()).result.current).toEqual(DEFAULT_APPEARANCE)
  })

  it('keeps working when storage is unavailable', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => setAppearance({ mode: 'dark' })).not.toThrow()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    set.mockRestore()
  })

  it('tells subscribed components when the choice changes', () => {
    const { result } = renderHook(() => useAppearance())
    expect(result.current.mode).toBe('system')
    act(() => setAppearance({ mode: 'light' }))
    expect(result.current.mode).toBe('light')
  })
})

describe('useDark and useThemeSync', () => {
  it('follows the system in system mode and the choice otherwise', () => {
    // happy-dom's matchMedia reports no match, i.e. a light system
    const { result } = renderHook(() => useDark())
    expect(result.current).toBe(false)
    act(() => setAppearance({ mode: 'dark' }))
    expect(result.current).toBe(true)
    act(() => setAppearance({ mode: 'light' }))
    expect(result.current).toBe(false)
  })

  it('keeps the --bar color of the profile meters on the first chart color, and removes it when it goes away', () => {
    const { unmount } = renderHook(() => useThemeSync())
    expect(document.documentElement.style.getPropertyValue('--bar')).toBe(PRESETS[0].light[0])
    act(() => setAppearance({ palette: 'colorblind' }))
    expect(document.documentElement.style.getPropertyValue('--bar')).toBe(PRESETS.find((p) => p.id === 'colorblind')!.light[0])
    unmount()
    expect(document.documentElement.style.getPropertyValue('--bar')).toBe('')
  })
})

describe('ThemeSwitch', () => {
  it('is a radio group of System, Light and Dark with the current mode checked and one tab stop', () => {
    render(<ThemeSwitch />)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(['System', 'Light', 'Dark'])
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1'])
  })

  it('switches the theme when one is chosen, also with the arrow keys', () => {
    render(<ThemeSwitch />)
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Dark' }), { key: 'ArrowLeft' })
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })
})

describe('ChartColorsDialog', () => {
  it('offers every preset, the colorblind-safe one included, and marks the one in use', () => {
    render(<ChartColorsDialog onClose={() => undefined} />)
    const radios = screen.getAllByRole('radio', { name: /Default|Colorblind-safe|Vivid|Earth|Ocean/ })
    expect(radios).toHaveLength(PRESETS.length)
    expect(screen.getByRole('radio', { name: /Colorblind-safe/ })).toBeTruthy()
    expect(radios.find((r) => r.getAttribute('aria-checked') === 'true')?.textContent).toContain('Default')
  })

  it('applies a palette at once and remembers it', () => {
    render(<ChartColorsDialog onClose={() => undefined} />)
    fireEvent.click(screen.getByRole('radio', { name: /Colorblind-safe/ }))
    expect(screen.getByRole('radio', { name: /Colorblind-safe/ }).getAttribute('aria-checked')).toBe('true')
    expect(JSON.parse(localStorage.getItem('sightline.appearance')!).palette).toBe('colorblind')
  })

  it('starts a custom palette from the colors on screen when one swatch is edited', () => {
    render(<ChartColorsDialog onClose={() => undefined} />)
    const first = screen.getByLabelText('Series color 1') as HTMLInputElement
    expect(first.value).toBe(PRESETS[0].light[0])
    fireEvent.change(first, { target: { value: '#123456' } })
    const saved = JSON.parse(localStorage.getItem('sightline.appearance')!)
    expect(saved.palette).toBe('custom')
    expect(saved.custom[0]).toBe('#123456')
    expect(saved.custom.slice(1)).toEqual(PRESETS[0].light.slice(1))
    expect(screen.getByText('Custom colors are used in both light and dark mode.')).toBeTruthy()
  })

  it('resets to the default palette, and the button is off while the default is in use', () => {
    render(<ChartColorsDialog onClose={() => undefined} />)
    const reset = screen.getByRole('button', { name: 'Reset to default' }) as HTMLButtonElement
    expect(reset.disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Vivid/ }))
    expect(reset.disabled).toBe(false)
    fireEvent.click(reset)
    expect(JSON.parse(localStorage.getItem('sightline.appearance')!).palette).toBe('default')
  })

  it('shows the heatmap ramp, and closes with Done, Escape and a click on the backdrop', () => {
    const onClose = vi.fn()
    render(<ChartColorsDialog onClose={onClose} />)
    expect(screen.getByText(/Heatmap ramp/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByRole('presentation'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
