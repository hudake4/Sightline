// Tests the update flow (issue #52) against a real electron-updater (NsisUpdater) talking to a local "generic" feed on
// 127.0.0.1, with a stub in place of Electron's app object. No network, no Electron, nothing installed or published.
// Proves: available / downloaded / error are reported without throwing, a missing feed (a release whose assets are not
// uploaded yet) is silent, the portable variant never downloads, and only one check runs per launch.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, request as httpRequest, type RequestOptions, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { UpdateController, type UpdaterLike } from '../src/main/updateController.ts'
import type { UpdateState } from '../src/shared/updateState.ts'

// electron-updater is CommonJS and its first require of 'electron' is lazy; load it like the app's main bundle does.
const { NsisUpdater } = createRequire(import.meta.url)('electron-updater') as typeof import('electron-updater')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const runtime = createRequire(import.meta.url)('builder-util-runtime') as any

// In the app electron-updater downloads through Electron's `net` (electronHttpExecutor.js); outside Electron it needs a
// plain Node transport. This mirrors that file's download(), minus Electron's session and redirect handling.
class NodeHttpExecutor extends runtime.HttpExecutor {
  createRequest(options: unknown, callback: (response: unknown) => void): unknown {
    return httpRequest(options as RequestOptions, callback)
  }

  addRedirectHandlers(): void {
    // The local feed never redirects.
  }

  download(url: URL, destination: string, options: { headers?: unknown; cancellationToken: { createPromise: (f: (resolve: (v: string) => void, reject: (e: unknown) => void, onCancel: (cb: () => void) => void) => void) => Promise<string> } }): Promise<string> {
    return options.cancellationToken.createPromise((resolve, reject, onCancel) => {
      const requestOptions = { headers: options.headers || undefined, redirect: 'manual' }
      runtime.configureRequestUrl(url, requestOptions)
      runtime.configureRequestOptions(requestOptions)
      ;(this as unknown as { doDownload(o: unknown, h: unknown, n: number): void }).doDownload(
        requestOptions,
        { destination, options, onCancel, callback: (error: unknown) => (error == null ? resolve(destination) : reject(error)), responseHandler: null },
        0
      )
    })
  }
}

const test = async (name: string, fn: () => Promise<void>): Promise<void> => {
  await fn()
  console.log('ok', name)
}

const root = mkdtempSync(join(tmpdir(), 'sightline-updater-'))
const INSTALLER = Buffer.from('MZ-not-a-real-installer-'.repeat(2000))
const sha512 = (b: Buffer): string => createHash('sha512').update(b).digest('base64')

interface Feed {
  server: Server
  url: string
  hits: string[]
  /** What latest.yml says; null makes it a 404 (a release whose assets are not uploaded yet). */
  yml: string | null
  installer: Buffer
}

const ymlFor = (version: string, installer: Buffer, hash = sha512(installer)): string =>
  [`version: ${version}`, 'files:', `  - url: Sightline-Setup-${version}.exe`, `    sha512: ${hash}`, `    size: ${installer.length}`, `path: Sightline-Setup-${version}.exe`, `sha512: ${hash}`, `releaseDate: '2026-12-06T00:00:00.000Z'`, ''].join('\n')

async function feed(yml: string | null): Promise<Feed> {
  const f = { hits: [] as string[], yml, installer: INSTALLER } as Feed
  f.server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0])
    f.hits.push(path)
    if (path === '/latest.yml' && f.yml !== null) {
      res.writeHead(200, { 'content-type': 'text/yaml' })
      res.end(f.yml)
    } else if (path.endsWith('.exe')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': f.installer.length })
      res.end(f.installer)
    } else {
      res.writeHead(404)
      res.end('Not Found')
    }
  })
  await new Promise<void>((r) => f.server.listen(0, '127.0.0.1', r))
  f.url = `http://127.0.0.1:${(f.server.address() as AddressInfo).port}`
  return f
}

const stop = (f: Feed): Promise<void> => new Promise((r) => f.server.close(() => r()))

/** A real NsisUpdater whose app/config come from a temp folder instead of Electron, as in an installed build. */
function makeUpdater(f: Feed, version = '0.8.0') {
  const dir = mkdtempSync(join(root, 'app-'))
  mkdirSync(join(dir, 'user'), { recursive: true })
  const config = join(dir, 'app-update.yml')
  writeFileSync(config, `provider: generic\nurl: ${f.url}\nupdaterCacheDirName: sightline-updater\n`)
  const app = {
    version,
    name: 'Sightline',
    isPackaged: true,
    appUpdateConfigPath: config,
    userDataPath: join(dir, 'user'),
    baseCachePath: join(dir, 'cache'),
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined
  }
  const updater = new NsisUpdater(undefined, app) as unknown as Record<string, unknown>
  updater.httpExecutor = new NodeHttpExecutor()
  updater._testOnlyOptions = { platform: 'win32' } // the channel file is latest.yml whatever OS runs this test
  // A failed differential download only falls back to a full one on Windows ("during test (developer machine mac or
  // linux) we must throw", NsisUpdater.js), and CI runs this test on Linux; the packaged smoke covers that fallback.
  updater.disableDifferentialDownload = true
  const log: string[] = []
  updater.logger = { info: (m: unknown) => log.push(String(m)), warn: (m: unknown) => log.push(String(m)), error: (m: unknown) => log.push(String(m)) }
  const calls: unknown[][] = []
  updater.quitAndInstall = (...args: unknown[]) => void calls.push(args) // never really quit and install in a test
  return { updater: updater as unknown as UpdaterLike, log, calls, cache: join(dir, 'cache') }
}

function controller(f: Feed, mode: 'installed' | 'portable', opts: { version?: string; emit?: (s: UpdateState) => void } = {}) {
  const { updater, log, calls, cache } = makeUpdater(f, opts.version)
  const emitted: UpdateState[] = []
  const lines: string[] = []
  const c = new UpdateController(updater, {
    mode,
    emit: (s) => {
      emitted.push(s)
      opts.emit?.(s)
    },
    log: (l) => lines.push(l)
  })
  return { c, emitted, lines, updaterLog: log, calls, cache }
}

const statuses = (s: UpdateState[]): string[] => s.map((x) => x.status)

await test('installed: a newer release is detected, downloaded and reported ready', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER))
  const { c, emitted, calls, cache } = controller(f, 'installed')
  await c.start()
  assert.deepEqual(statuses(emitted), ['checking', 'downloading', 'ready'])
  assert.deepEqual(emitted[2], { status: 'ready', version: '0.9.0' })
  assert.deepEqual(c.state, { status: 'ready', version: '0.9.0' })
  assert.ok(f.hits.includes('/latest.yml') && f.hits.includes('/Sightline-Setup-0.9.0.exe'), f.hits.join(','))
  // The installer really landed in the cache, byte for byte (sha512 was verified by electron-updater).
  const file = join(cache, 'sightline-updater', 'pending', 'Sightline-Setup-0.9.0.exe')
  assert.ok(existsSync(file), `missing ${file}`)
  // Restart now: silent install, run the app again afterwards.
  assert.equal(c.install(), true)
  assert.deepEqual(calls, [[true, true]])
  assert.equal(c.install(), false, 'a second click does not install twice')
  await stop(f)
})

await test('installed: the same version is "current" and downloads nothing', async () => {
  const f = await feed(ymlFor('0.8.0', INSTALLER))
  const { c, emitted } = controller(f, 'installed')
  await c.start()
  assert.deepEqual(statuses(emitted), ['checking', 'current'])
  assert.ok(!f.hits.some((h) => h.endsWith('.exe')))
  await stop(f)
})

await test('installed: an older feed is ignored (no downgrade)', async () => {
  const f = await feed(ymlFor('0.7.0', INSTALLER))
  const { c, emitted } = controller(f, 'installed')
  await c.start()
  assert.deepEqual(statuses(emitted), ['checking', 'current'])
  await stop(f)
})

await test('portable: reports the newer version but never downloads', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER))
  const { c, emitted, cache } = controller(f, 'portable')
  await c.start()
  assert.deepEqual(emitted.at(-1), { status: 'portable', version: '0.9.0' })
  assert.ok(!statuses(emitted).includes('downloading') && !statuses(emitted).includes('ready'))
  assert.ok(!f.hits.some((h) => h.endsWith('.exe')), f.hits.join(','))
  assert.ok(!existsSync(cache))
  assert.equal(c.releaseUrl, 'https://github.com/hudake4/Sightline/releases/tag/v0.9.0')
  assert.equal(c.install(), false, 'nothing to install in the portable build')
  await stop(f)
})

await test('a release without latest.yml (assets not uploaded yet) is silent: error state, no throw', async () => {
  const f = await feed(null)
  const { c, emitted, lines } = controller(f, 'installed')
  await c.start() // must not reject
  assert.equal(c.state.status, 'error')
  assert.deepEqual(emitted.at(-1), { status: 'error' }, 'an error carries no message the UI could show')
  assert.ok(lines.some((l) => l.startsWith('error:')), 'it is logged')
  assert.ok(!f.hits.some((h) => h.endsWith('.exe')))
  await stop(f)
})

await test('an unreachable feed is silent too', async () => {
  const f = await feed(null)
  const { c, emitted } = controller(f, 'installed')
  await stop(f) // nothing listens on that port any more
  await c.start()
  assert.equal(c.state.status, 'error')
  assert.deepEqual(emitted.at(-1), { status: 'error' })
})

await test('a corrupt installer (sha512 mismatch) is an error, never "ready"', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER, sha512(Buffer.from('something else'))))
  const { c, emitted, lines } = controller(f, 'installed')
  await c.start()
  assert.ok(lines.some((l) => /sha512/i.test(l)), `expected a checksum error, got: ${lines.join(' | ').slice(0, 300)}`)
  assert.ok(!statuses(emitted).includes('ready'), statuses(emitted).join(','))
  assert.equal(c.state.status, 'error')
  assert.equal(c.install(), false)
  await stop(f)
})

await test('an unusable feed (not yaml, or a version that is not semver) is an error', async () => {
  for (const yml of ['<html>nope</html>', ymlFor('banana', INSTALLER), 'version: 0.9.0\nfiles: []\n']) {
    const f = await feed(yml)
    const { c, emitted } = controller(f, 'installed')
    await c.start()
    assert.equal(c.state.status, 'error', yml.slice(0, 30))
    assert.ok(!statuses(emitted).includes('ready'))
    await stop(f)
  }
})

await test('one check per launch: a second start() does nothing', async () => {
  const f = await feed(ymlFor('0.8.0', INSTALLER))
  const { c } = controller(f, 'installed')
  await c.start()
  await c.start()
  assert.equal(f.hits.filter((h) => h === '/latest.yml').length, 1)
  await stop(f)
})

await test('a failing emit or log never breaks the update', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER))
  const { updater } = makeUpdater(f)
  const c = new UpdateController(updater, {
    mode: 'installed',
    emit: () => {
      throw new Error('window gone')
    },
    log: () => {
      throw new Error('disk full')
    }
  })
  await c.start()
  assert.equal(c.state.status, 'ready')
  await stop(f)
})

await test('an error after "ready" does not hide the ready update', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER))
  const { c, emitted } = controller(f, 'installed')
  await c.start()
  const before = emitted.length
  ;(c as unknown as { fail(e: unknown): void }).fail(new Error('late failure'))
  assert.equal(c.state.status, 'ready')
  assert.equal(emitted.length, before)
  await stop(f)
})

await test('quitAndInstall throwing is swallowed', async () => {
  const f = await feed(ymlFor('0.9.0', INSTALLER))
  const { updater } = makeUpdater(f)
  ;(updater as unknown as { quitAndInstall: () => void }).quitAndInstall = () => {
    throw new Error('installer missing')
  }
  const c = new UpdateController(updater, { mode: 'installed', emit: () => undefined })
  await c.start()
  assert.equal(c.install(), false)
  assert.equal(c.state.status, 'ready', 'the prompt stays; the user may try again')
  assert.equal(c.install(), false, 'a retry is allowed after a failed attempt (and fails the same way here)')
  await stop(f)
})

rmSync(root, { recursive: true, force: true })
console.log('all updater tests passed')
