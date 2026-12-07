// Pure decisions for the auto-updater (issue #52), shared by the main process and the renderer so both can be tested
// without Electron: whether to look for an update at all, what the update state is, and what the prompt says.

/** The repository releases come from; the same one `build.publish` in package.json names. */
export const RELEASES_REPO = { owner: 'hudake4', repo: 'Sightline' } as const
const RELEASES_BASE = `https://github.com/${RELEASES_REPO.owner}/${RELEASES_REPO.repo}/releases`

/**
 * - `off`: do nothing (development, or a platform there is no build for).
 * - `installed`: the NSIS installer build; it downloads an update and installs it on restart.
 * - `portable`: the portable exe cannot replace itself, so it only learns that a newer release exists.
 */
export type UpdateMode = 'off' | 'installed' | 'portable'

export interface UpdateEnv {
  isPackaged: boolean
  platform: string
  /** `process.env`; the portable launcher sets PORTABLE_EXECUTABLE_FILE (see electron-builder's portable.nsi). */
  env: Record<string, string | undefined>
}

export function updateMode({ isPackaged, platform, env }: UpdateEnv): UpdateMode {
  if (!isPackaged || platform !== 'win32') return 'off'
  return env['PORTABLE_EXECUTABLE_FILE'] ? 'portable' : 'installed'
}

/** One check per launch, in a packaged Windows build, whichever variant it is. */
export function shouldCheckForUpdates(input: UpdateEnv): boolean {
  return updateMode(input) !== 'off'
}

/** What the main process knows. Errors carry no message on purpose: they are logged, never shown. */
export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'current' }
  | { status: 'downloading'; version: string }
  | { status: 'ready'; version: string }
  | { status: 'portable'; version: string }
  | { status: 'error' }

export const IDLE: UpdateState = { status: 'idle' }

/** Release versions are plain semver; anything else from a feed is not allowed into a message or a URL. */
export function safeVersion(v: unknown): string | null {
  return typeof v === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9A-Za-z.]{1,40})?$/.test(v) ? v : null
}

/** The release page for a version; falls back to the list of releases. Built in the main process, never by the renderer. */
export function releasePageUrl(version?: unknown): string {
  const v = safeVersion(version)
  return v ? `${RELEASES_BASE}/tag/v${v}` : `${RELEASES_BASE}/latest`
}

/** Only this project's own release pages may be opened in the browser. */
export function isReleasePage(url: unknown): boolean {
  if (typeof url !== 'string') return false
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'github.com' && !u.username && !u.password && u.pathname.startsWith(`/${RELEASES_REPO.owner}/${RELEASES_REPO.repo}/releases/`)
  } catch {
    return false
  }
}

/** What the renderer shows, or null for every state that needs no UI (idle, checking, current, downloading, error). */
export interface UpdatePrompt {
  kind: 'ready' | 'portable'
  message: string
  /** The main button: restart into the new version, or open the release page. */
  action: string
  /** The dismiss button; the prompt comes back only on the next launch. */
  dismiss: string
}

export function updatePrompt(state: UpdateState | null | undefined): UpdatePrompt | null {
  if (!state) return null
  if (state.status === 'ready') {
    const v = safeVersion(state.version)
    return { kind: 'ready', message: `Update ready${v ? `: Sightline ${v}` : ''}. It installs when you restart.`, action: 'Restart now', dismiss: 'Later' }
  }
  if (state.status === 'portable') {
    const v = safeVersion(state.version)
    return {
      kind: 'portable',
      message: `${v ? `Sightline ${v} is available` : 'A newer version is available'}. The portable version cannot update itself.`,
      action: 'Open release page',
      dismiss: 'Dismiss'
    }
  }
  return null
}

/** Whether an incoming state should replace what the controller shows (a late "checking" must not hide "ready"). */
export function nextState(current: UpdateState, incoming: UpdateState): UpdateState {
  if (current.status === 'ready' || current.status === 'portable') return current
  return incoming
}
