import { useId } from 'react'
import { rovingKeyDown, useDialog } from '../lib/a11y'
import { DEFAULT_APPEARANCE, PRESETS, SLOTS, resolveColors, setAppearance, useAppearance, useDark, type Mode } from '../lib/theme'
import './sheet-picker.css'
import './appearance.css'

const MODES: { id: Mode; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' }
]

/** Sidebar control: follow the system, or pin light or dark. */
export function ThemeSwitch(): React.JSX.Element {
  const { mode } = useAppearance()
  return (
    <div className="segmented theme-switch" role="radiogroup" aria-label="Theme" onKeyDown={(e) => rovingKeyDown(e, '[role=radio]', true)}>
      {MODES.map((m) => (
        <button key={m.id} role="radio" aria-checked={mode === m.id} tabIndex={mode === m.id ? 0 : -1} className={mode === m.id ? 'active' : ''} onClick={() => setAppearance({ mode: m.id })}>
          {m.label}
        </button>
      ))}
    </div>
  )
}

/** Pick a palette for chart series, or set each of the eight colors yourself. Changes apply to every chart straight away. */
export function ChartColorsDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const appearance = useAppearance()
  const scheme = useDark() ? 'dark' : 'light'
  const shown = resolveColors(appearance, scheme)
  const custom = appearance.palette === 'custom'

  const dialog = useDialog(onClose)
  const titleId = useId()
  // The radio group is one Tab stop: the chosen palette, or the first when a custom one is in use.
  const tabStop = PRESETS.some((p) => p.id === appearance.palette) ? appearance.palette : PRESETS[0].id

  // Editing a swatch of a preset starts a custom palette from the colors on screen.
  const edit = (i: number, color: string): void => {
    const base = custom ? appearance.custom : shown.categorical
    setAppearance({ palette: 'custom', custom: base.map((c, j) => (j === i ? color : c)) })
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="modal chart-colors" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <h2 id={titleId}>Chart colors</h2>
        <p className="muted">The first color is used for single-series charts; split a chart by a field and the rest follow in order. Changes apply to every chart straight away.</p>

        <div className="palette-list" role="radiogroup" aria-label="Palette" onKeyDown={(e) => rovingKeyDown(e, '[role=radio]', true)}>
          {PRESETS.map((p) => (
            <button key={p.id} role="radio" aria-checked={appearance.palette === p.id} tabIndex={p.id === tabStop ? 0 : -1} className={`palette-card${appearance.palette === p.id ? ' selected' : ''}`} onClick={() => setAppearance({ palette: p.id })}>
              <span className="palette-name">{p.name}</span>
              <span className="swatches" aria-hidden>
                {p[scheme].map((c, i) => (
                  <i key={i} style={{ background: c }} />
                ))}
              </span>
            </button>
          ))}
        </div>

        <div className={`palette-card custom${custom ? ' selected' : ''}`}>
          <span className="palette-name">Custom {custom ? '' : <span className="muted small-text">(click a color to edit)</span>}</span>
          <span className="swatches editable">
            {Array.from({ length: SLOTS }, (_, i) => (
              <input key={i} type="color" aria-label={`Series color ${i + 1}`} value={shown.categorical[i]} onChange={(e) => edit(i, e.target.value)} />
            ))}
          </span>
        </div>
        {custom && <p className="muted small-text">Custom colors are used in both light and dark mode.</p>}

        <div className="ramp-row">
          <span className="small-text muted">Heatmap ramp (from the first color)</span>
          <span className="ramp" aria-hidden>
            {shown.sequential.map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
        </div>

        <div className="modal-actions">
          <button className="btn" onClick={() => setAppearance({ palette: DEFAULT_APPEARANCE.palette, custom: DEFAULT_APPEARANCE.custom })} disabled={appearance.palette === 'default'}>
            Reset to default
          </button>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
