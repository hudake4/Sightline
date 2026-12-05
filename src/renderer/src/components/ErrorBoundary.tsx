import { Component, type ErrorInfo, type ReactNode } from 'react'
import './error-boundary.css'

interface Props {
  children: ReactNode
  /** Headline of the fallback, e.g. "This chart couldn't be drawn". */
  title?: string
  /**
   * The boundary clears itself when this changes (a chart's spec, a dataset id, ...). An array is compared
   * element by element, so pass `[a, b]` instead of building a string from large values.
   */
  resetKey?: unknown
  /** Use for a card or panel: a shorter fallback that fills its parent instead of centering in the window. */
  compact?: boolean
}

interface State {
  error: Error | null
}

function sameKey(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  return Object.is(a, b)
}

/**
 * Keeps an exception thrown while rendering (or in an effect) of one part of the UI from unmounting the whole app.
 * It only catches synchronous render-time errors; errors in event handlers and promises have to be handled where they happen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }
  /** The resetKey in force when the error was caught, so a key that changed in the same update does not retry twice. */
  private failedKey: unknown

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.failedKey = this.props.resetKey
    console.error(`[ErrorBoundary] ${this.props.title ?? 'A part of the app'} failed:`, error, info.componentStack)
  }

  componentDidUpdate(): void {
    if (this.state.error && !sameKey(this.failedKey, this.props.resetKey)) this.reset()
  }

  reset = (): void => this.setState({ error: null })

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className={`error-fallback${this.props.compact ? ' compact' : ''}`} role="alert">
        <strong>{this.props.title ?? 'Something went wrong'}</strong>
        <p className="error-fallback-message">{error.message || String(error)}</p>
        <button type="button" className="btn small" onClick={this.reset}>
          Retry
        </button>
      </div>
    )
  }
}
