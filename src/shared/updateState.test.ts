import { describe, expect, it } from 'vitest'
import { isReleasePage, nextState, releasePageUrl, safeVersion, shouldCheckForUpdates, updateMode, updatePrompt, type UpdateState } from './updateState.ts'

const win = { isPackaged: true, platform: 'win32', env: {} }

describe('updateMode / shouldCheckForUpdates', () => {
  it('does nothing in development', () => {
    expect(updateMode({ ...win, isPackaged: false })).toBe('off')
    expect(shouldCheckForUpdates({ ...win, isPackaged: false })).toBe(false)
  })

  it('does nothing in development even for a portable-looking environment', () => {
    expect(updateMode({ isPackaged: false, platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'C:\\x\\Sightline.exe' } })).toBe('off')
  })

  it('does nothing outside Windows, where there is no build', () => {
    expect(updateMode({ ...win, platform: 'linux' })).toBe('off')
    expect(updateMode({ ...win, platform: 'darwin' })).toBe('off')
  })

  it('checks an installed Windows build', () => {
    expect(updateMode(win)).toBe('installed')
    expect(shouldCheckForUpdates(win)).toBe(true)
  })

  it('treats the portable launcher environment as the portable variant, and still checks', () => {
    const env = { PORTABLE_EXECUTABLE_FILE: 'C:\\Users\\a\\Downloads\\Sightline-Portable-0.8.0.exe', PORTABLE_EXECUTABLE_DIR: 'C:\\Users\\a\\Downloads' }
    expect(updateMode({ ...win, env })).toBe('portable')
    expect(shouldCheckForUpdates({ ...win, env })).toBe(true)
  })

  it('ignores an empty PORTABLE_EXECUTABLE_FILE', () => {
    expect(updateMode({ ...win, env: { PORTABLE_EXECUTABLE_FILE: '' } })).toBe('installed')
  })
})

describe('updatePrompt', () => {
  it('asks to restart when an update is ready', () => {
    const p = updatePrompt({ status: 'ready', version: '0.9.0' })
    expect(p).toEqual({ kind: 'ready', message: 'Update ready: Sightline 0.9.0. It installs when you restart.', action: 'Restart now', dismiss: 'Later' })
  })

  it('links to the release page for the portable build, and says why', () => {
    const p = updatePrompt({ status: 'portable', version: '0.9.0' })
    expect(p?.kind).toBe('portable')
    expect(p?.message).toBe('Sightline 0.9.0 is available. The portable version cannot update itself.')
    expect(p?.action).toBe('Open release page')
  })

  it('shows nothing while checking, downloading, current, idle or after an error', () => {
    const quiet: UpdateState[] = [{ status: 'idle' }, { status: 'checking' }, { status: 'current' }, { status: 'downloading', version: '0.9.0' }, { status: 'error' }]
    for (const s of quiet) expect(updatePrompt(s), s.status).toBeNull()
    expect(updatePrompt(null)).toBeNull()
    expect(updatePrompt(undefined)).toBeNull()
  })

  it('never puts an unvalidated version in the message', () => {
    const p = updatePrompt({ status: 'ready', version: '<img src=x onerror=alert(1)>' })
    expect(p?.message).toBe('Update ready. It installs when you restart.')
    expect(updatePrompt({ status: 'portable', version: 'x' })?.message).toContain('A newer version is available')
  })
})

describe('safeVersion', () => {
  it('accepts release and pre-release versions', () => {
    expect(safeVersion('0.8.1')).toBe('0.8.1')
    expect(safeVersion('1.0.0-beta.2')).toBe('1.0.0-beta.2')
  })

  it('rejects anything else', () => {
    for (const v of ['', 'v1.0.0', '1.0', '1.0.0/../x', '1.0.0?x=1', '1.0.0 ', '../1.0.0', null, undefined, 5, {}]) expect(safeVersion(v), String(v)).toBeNull()
  })
})

describe('releasePageUrl / isReleasePage', () => {
  it('points at the tag of the version', () => {
    expect(releasePageUrl('0.9.0')).toBe('https://github.com/hudake4/Sightline/releases/tag/v0.9.0')
  })

  it('falls back to the latest release for an unusable version', () => {
    expect(releasePageUrl('not a version')).toBe('https://github.com/hudake4/Sightline/releases/latest')
    expect(releasePageUrl(undefined)).toBe('https://github.com/hudake4/Sightline/releases/latest')
  })

  it('opens only this project\'s release pages over https', () => {
    expect(isReleasePage(releasePageUrl('0.9.0'))).toBe(true)
    expect(isReleasePage(releasePageUrl())).toBe(true)
    const bad = [
      'http://github.com/hudake4/Sightline/releases/latest',
      'https://github.com.evil.test/hudake4/Sightline/releases/latest',
      'https://evil.test/hudake4/Sightline/releases/latest',
      'https://github.com/other/Sightline/releases/latest',
      'https://github.com/hudake4/Sightline/issues',
      'https://user:pw@github.com/hudake4/Sightline/releases/latest',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'not a url',
      '',
      null,
      undefined
    ]
    for (const u of bad) expect(isReleasePage(u), String(u)).toBe(false)
  })
})

describe('nextState', () => {
  it('lets a late event replace a transient state', () => {
    expect(nextState({ status: 'checking' }, { status: 'error' })).toEqual({ status: 'error' })
    expect(nextState({ status: 'downloading', version: '0.9.0' }, { status: 'ready', version: '0.9.0' })).toEqual({ status: 'ready', version: '0.9.0' })
  })

  it('keeps a ready or portable result: a later error or "current" must not hide it', () => {
    const ready: UpdateState = { status: 'ready', version: '0.9.0' }
    expect(nextState(ready, { status: 'error' })).toBe(ready)
    expect(nextState(ready, { status: 'checking' })).toBe(ready)
    const portable: UpdateState = { status: 'portable', version: '0.9.0' }
    expect(nextState(portable, { status: 'current' })).toBe(portable)
  })
})
