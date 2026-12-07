import { useEffect, useState } from 'react'
import { updatePrompt, type UpdateState } from '../../../shared/updateState'

/**
 * The non-blocking "update ready" notice (issue #52). It never takes focus and never opens a dialog: it sits with the
 * other notices, is reachable with Tab, and Esc (or Later) hides it until the next launch. Failures never reach it,
 * because the main process only reports 'ready' and 'portable'.
 */
export function UpdatePrompt(): React.JSX.Element | null {
  const [state, setState] = useState<UpdateState | null>(null)
  // The state the user dismissed; a different state (another version, or the prompt going away and coming back) shows again.
  const key = state ? `${state.status}:${'version' in state ? state.version : ''}` : ''
  const [dismissed, setDismissed] = useState<string | null>(null)
  useEffect(() => setDismissed(null), [key])

  useEffect(() => {
    let live = true
    const off = window.sightline.onUpdateState((s) => live && setState(s))
    window.sightline.updateState().then((s) => live && setState((prev) => prev ?? s)).catch(() => undefined)
    return () => {
      live = false
      off()
    }
  }, [])

  const prompt = updatePrompt(state)
  if (!prompt || dismissed === key) return null
  const act = (): void => {
    // The main process owns both actions: it restarts into the downloaded installer, or opens the release page it found.
    const done = prompt.kind === 'ready' ? window.sightline.installUpdate() : window.sightline.openReleasePage()
    done.catch(() => undefined)
  }
  return (
    <div
      className="notice info update-prompt no-print"
      role="status"
      onKeyDown={(e) => {
        if (e.key === 'Escape') setDismissed(key)
      }}
    >
      <span>{prompt.message}</span>
      <button className="btn small primary" onClick={act}>
        {prompt.action}
      </button>
      <button className="btn small" onClick={() => setDismissed(key)}>
        {prompt.dismiss}
      </button>
    </div>
  )
}
