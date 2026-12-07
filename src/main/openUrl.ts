// Open data from a web address (#49): download to a temp file, then import it through the one import pipeline.
//
// Why a download and not DuckDB's httpfs: httpfs is an extension DuckDB fetches at run time (it would need network access
// just to start, and a packaged app cannot rely on it), and a plain download gives progress, a size limit and a cancel for
// free. The file is read by db.importFile like any local file, under the address's identity (`origin`): the dataset's path
// is the address, so pins, shared filters and the workspace treat it as they treat a file path.
//
// This module has no Electron imports so Node test scripts can run it (the window-facing part is openUrlIpc.ts).
//
// What a request carries: GET, `User-Agent: Sightline`, `Accept: */*`, `Accept-Encoding: identity`. No cookies (node's
// http client has no cookie jar), no Authorization, no Referer, nothing about this computer. Redirects are followed by hand so
// every hop is checked like the address the user typed (https only, public host, no credentials), at most MAX_REDIRECTS.
// Every hop is also judged by what its host name RESOLVES to (hostGuard.ts): any loopback/private/link-local/... address
// refuses the hop, and the connection goes to the addresses that were vetted, so DNS cannot change its answer in between.
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { mkdtemp, open, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline, type Duplex, type Readable } from 'node:stream'
import { ReadableStream as NodeWebStream } from 'node:stream/web'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import * as db from './db.ts'
import { isBlockedHostError, vettedLookup, type ResolveHost } from './hostGuard.ts'
import { ImportCanceledError, isImportCanceled, type ImportProgress } from '../shared/import.ts'
import {
  describeHttpStatus,
  DOWNLOAD_TIMEOUT_MS,
  formatBytes,
  isLoopbackHost,
  MAX_DOWNLOAD_BYTES,
  PRIVATE_HOST_MESSAGE,
  MAX_REDIRECTS,
  resolveFormat,
  sniffContent,
  validateImportUrl,
  type UrlPolicy
} from '../shared/importUrl.ts'
import type { DatasetInfo, SheetChoice } from '../shared/types'

/** An address that cannot be opened, a server problem, or a file that is not data. The message is shown to the user as it is. */
export class UrlImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UrlImportError'
  }
}

const UNEXPECTED_MESSAGE = 'The server sent an unexpected response.'

/** The server answered with something that is not a usable HTTP answer: a status outside 200-599, a protocol switch, or bytes that are not HTTP. */
class UnexpectedResponseError extends UrlImportError {
  constructor() {
    super(UNEXPECTED_MESSAGE)
  }
}

export interface DownloadLimits {
  maxBytes: number
  /** Time to the first answer, and the longest pause between two pieces of data. */
  timeoutMs: number
  maxRedirects: number
}

const DEFAULT_LIMITS: DownloadLimits = { maxBytes: MAX_DOWNLOAD_BYTES, timeoutMs: DOWNLOAD_TIMEOUT_MS, maxRedirects: MAX_REDIRECTS }
const REQUEST_HEADERS = { 'User-Agent': 'Sightline', Accept: '*/*', 'Accept-Encoding': 'identity' }
/** Temp folders of downloads carry this prefix, so a leftover from a crash can be recognised and swept. */
export const TEMP_PREFIX = 'sightline-url-'
const SNIFF_BYTES = 512
const PROGRESS_EVERY_MS = 120

export interface DownloadOptions extends UrlPolicy {
  signal?: AbortSignal
  onProgress?: (p: { bytes: number; totalBytes: number | null }) => void
  /** Tests only: the shipped code never passes limits. */
  limits?: Partial<DownloadLimits>
  /** Tests only: replaces the DNS lookup (see hostGuard.ts). The window cannot pass options; main never sets this. */
  resolve?: ResolveHost
}

export interface Downloaded {
  file: string
  /** Extension to import it as: ".csv", ".parquet", ... */
  format: string
  bytes: number
}

const span = (ms: number): string => (ms >= 1000 ? `${Math.round(ms / 1000)} seconds` : `${ms} ms`)

const hostOf = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return 'the server'
  }
}

const CERT_MESSAGE = "The server's certificate could not be verified, so the connection was refused."

/** A readable sentence for a failed connection (the reason is in `error.code`, or in `error.cause.code`). Exported for the test. */
export function networkMessage(e: unknown, host: string): string {
  const cause = (e as { cause?: { code?: string; message?: string } } | null)?.cause
  const code = cause?.code ?? (e as { code?: string } | null)?.code ?? ''
  if (code.startsWith('HPE_')) return UNEXPECTED_MESSAGE // node's HTTP parser: the bytes are not HTTP
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `Could not find ${host}. Check the address and your internet connection.`
  if (code === 'ECONNREFUSED') return `${host} refused the connection.`
  if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return `Could not connect to ${host}: the connection timed out.`
  // Certificate verification failures, in node's and OpenSSL's spellings (Electron's node reports an untrusted server as UNABLE_TO_VERIFY_LEAF_SIGNATURE).
  if (/CERT|SELF_SIGNED|ALTNAME|ISSUER|UNABLE_TO_(VERIFY|GET)|CHAIN/i.test(code) || /certificate|altnames/i.test(`${cause?.message ?? ''} ${(e as Error | null)?.message ?? ''}`)) return CERT_MESSAGE
  if (/TLS|SSL|EPROTO/i.test(code)) return `Could not make a secure connection to ${host}.`
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' || code === 'EPIPE') return `The connection to ${host} was closed before the file arrived.`
  return `Could not connect to ${host}.`
}

/** The response body, undone from any Content-Encoding the server applied although we asked for identity (decoded bytes are what the size limit counts). */
function decoded(res: IncomingMessage): Readable {
  const encoding = String(res.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
  const decoder = /^(x-)?gzip$/.test(encoding) ? createGunzip() : encoding === 'deflate' ? createInflate() : encoding === 'br' ? createBrotliDecompress() : null
  if (!decoder) return res
  pipeline(res, decoder, () => undefined) // a failed or abandoned download destroys both ends
  return decoder
}

/**
 * One GET, answered as a fetch `Response` (so the caller reads status, headers and body as before). It is node's own client
 * and not `fetch` because only here the DNS lookup can be replaced: the name is resolved and vetted by `vettedLookup` and the
 * connection goes to the addresses that were vetted (hostGuard.ts). No redirects are followed, no cookies, no proxy.
 */
function httpGet(url: string, signal: AbortSignal, lookup: ReturnType<typeof vettedLookup>): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    // The promise must settle on EVERY path (an answer, a refusal, an error, a close, an upgrade, the abort of Cancel or of the
    // timer), and nothing may throw out of a socket or response callback: an exception there would be uncaught in the main
    // process and leave the download, and with it the import dialog, waiting forever. After the first settle later events are ignored.
    let settled = false
    let req: ClientRequest | undefined
    const fail = (e: unknown): void => {
      if (settled) return
      settled = true
      reject(e)
      req?.destroy()
    }
    const settle = (answer: () => Response): void => {
      if (settled) return
      settled = true
      try {
        resolve(answer())
      } catch (e) {
        reject(e) // building the Response failed: nothing was resolved yet
        req?.destroy()
      }
    }
    const guard =
      <A extends unknown[]>(handler: (...args: A) => void) =>
      (...args: A): void => {
        try {
          handler(...args)
        } catch (e) {
          fail(e)
        }
      }
    // Cancel and the timers: settle if still waiting for the answer, and in any case destroy the socket (after the answer this
    // ends the body, which the reader sees as an error).
    const onAbort = guard((): void => {
      fail(Object.assign(new Error('The download was aborted.'), { code: 'ABORT_ERR' }))
      req?.destroy()
    })
    try {
      const u = new URL(url)
      const send = u.protocol === 'https:' ? httpsRequest : httpRequest
      req = send(
        u,
        { method: 'GET', headers: REQUEST_HEADERS, lookup, agent: false },
        guard((res: IncomingMessage) => {
          res.on('error', () => undefined) // a failure of the body reaches the reader; this keeps a refused answer from being uncaught
          const status = res.statusCode ?? 0
          // fetch cannot represent a status outside 200-599 (new Response throws); 1xx other than 101 never get here (node reads on).
          if (status < 200 || status > 599) {
            res.destroy()
            return fail(new UnexpectedResponseError())
          }
          const headers = new Headers()
          for (const [name, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) value.forEach((v) => headers.append(name, v))
            else if (value !== undefined) headers.set(name, value)
          }
          if (status === 204 || status === 205 || status === 304) {
            res.resume()
            return settle(() => new Response(null, { status, headers }))
          }
          // ReadableStream.from (not Readable.toWeb): after a cancel it stops reading instead of enqueueing into a closed controller.
          settle(() => new Response(NodeWebStream.from(decoded(res)) as unknown as BodyInit, { status, headers }))
        })
      )
      req.on('error', guard(fail)) // stays attached: an abort after the answer must not become an uncaught error
      req.on('upgrade', guard((_res: IncomingMessage, socket: Duplex) => {
        socket.on('error', () => undefined)
        socket.destroy() // 101: a protocol switch is never a download
        fail(new UnexpectedResponseError())
      }))
      // Closed before any answer (the server hung up mid-headers): no-op once the answer was resolved.
      req.on('close', guard(() => fail(Object.assign(new Error('The connection was closed before the answer.'), { code: 'ECONNRESET' }))))
      req.on('close', () => signal.removeEventListener('abort', onAbort))
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
      req.end()
    } catch (e) {
      fail(e)
    }
  })
}

/**
 * One read of the body, raced with the abort (Cancel, the stall timer): the loop ends even if the body stream itself never
 * reports the abort. The abort listener lives for this one read and is always removed after it, so nothing long-lived holds on
 * to the chunks (a promise shared by every read would keep every chunk reachable until the download ends).
 */
async function readUnlessAborted(reader: ReadableStreamDefaultReader<Uint8Array>, signal: AbortSignal): Promise<ReadableStreamReadResult<Uint8Array>> {
  let off = (): void => undefined
  const stop = new Promise<never>((_resolve, reject) => {
    if (signal.aborted) return reject(new Error('aborted'))
    const onAbort = (): void => reject(new Error('aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    off = () => signal.removeEventListener('abort', onAbort)
  })
  try {
    return await Promise.race([reader.read(), stop])
  } finally {
    off()
  }
}

/**
 * Downloads `rawUrl` into `dir` (which the caller created and removes). Resolves with the file and the type to import it as.
 * Rejects with UrlImportError (readable) or ImportCanceledError (the signal was aborted).
 */
export async function downloadUrl(rawUrl: string, dir: string, opts: DownloadOptions = {}): Promise<Downloaded> {
  const policy: UrlPolicy = { allowLoopbackHttp: opts.allowLoopbackHttp }
  const limits = { ...DEFAULT_LIMITS, ...opts.limits }
  const first = validateImportUrl(rawUrl, policy)
  if (!first.ok) throw new UrlImportError(first.error)
  if (opts.signal?.aborted) throw new ImportCanceledError()

  const ctrl = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, limits.timeoutMs)
  }
  const onAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  let current = first.url
  let previous: string | null = null // the host that sent us to `current`, once a redirect was followed
  const lookup = vettedLookup(opts.resolve, policy.allowLoopbackHttp === true)
  const stopped = (during: 'answer' | 'data'): Error =>
    opts.signal?.aborted
      ? new ImportCanceledError()
      : new UrlImportError(
          timedOut
            ? during === 'answer'
              ? `${hostOf(current)} did not answer within ${span(limits.timeoutMs)}.`
              : `The download stalled: no data from ${hostOf(current)} for ${span(limits.timeoutMs)}.`
            : 'The download was interrupted.'
        )

  try {
    arm()
    let res: Response
    for (let hops = 0; ; hops++) {
      try {
        res = await httpGet(current, ctrl.signal, lookup)
      } catch (e) {
        if (opts.signal?.aborted || timedOut) throw stopped('answer')
        if (e instanceof UrlImportError) throw e
        // The name resolved to a non-public address: judged, like every hop, on what it resolves to.
        if (isBlockedHostError(e)) throw new UrlImportError(previous ? `${previous} redirected to an address that cannot be opened: ${PRIVATE_HOST_MESSAGE}` : PRIVATE_HOST_MESSAGE)
        throw new UrlImportError(networkMessage(e, hostOf(current)))
      }
      if (![301, 302, 303, 307, 308].includes(res.status)) break
      void res.body?.cancel().catch(() => undefined) // not awaited: the abort in `finally` frees the connection either way
      const location = res.headers.get('location')
      if (!location) throw new UrlImportError(`${hostOf(current)} redirected without saying where.`)
      if (hops >= limits.maxRedirects) throw new UrlImportError(`Too many redirects (more than ${limits.maxRedirects}); the address may be in a loop.`)
      let next: URL
      try {
        next = new URL(location, current)
      } catch {
        throw new UrlImportError(`${hostOf(current)} redirected to an invalid address.`)
      }
      // The target is held to the same rules as a typed address.
      const check = validateImportUrl(next.href, policy)
      if (!check.ok) {
        if (next.protocol !== 'https:' && !(policy.allowLoopbackHttp && next.protocol === 'http:' && isLoopbackHost(next.hostname))) {
          throw new UrlImportError(`${hostOf(current)} redirected to a non-https address (${next.host ? `${next.protocol}//${next.host}` : next.protocol}), which Sightline will not follow.`)
        }
        throw new UrlImportError(`${hostOf(current)} redirected to an address that cannot be opened: ${check.error}`)
      }
      previous = hostOf(current)
      current = check.url
    }
    arm()

    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined) // not awaited: the abort in `finally` frees the connection either way
      throw new UrlImportError(describeHttpStatus(res.status, hostOf(current)))
    }
    // The type named by the address the user gave wins; else the one named by where a redirect led.
    const finalCheck = validateImportUrl(current, policy)
    const decided = resolveFormat(first.format ?? (finalCheck.ok ? finalCheck.format : null), res.headers.get('content-type'))
    if (!decided.ok) {
      void res.body?.cancel().catch(() => undefined) // not awaited: the abort in `finally` frees the connection either way
      throw new UrlImportError(decided.error)
    }
    const { format } = decided
    const encoded = (res.headers.get('content-encoding') ?? 'identity').toLowerCase() !== 'identity'
    const announced = Number(res.headers.get('content-length'))
    // With a content encoding the announced length is the compressed size, so it says nothing about what we will receive.
    const total = !encoded && Number.isFinite(announced) && announced > 0 ? announced : null
    if (total !== null && total > limits.maxBytes) {
      void res.body?.cancel().catch(() => undefined) // not awaited: the abort in `finally` frees the connection either way
      throw new UrlImportError(`The file is too large: ${formatBytes(total)} (the limit is ${formatBytes(limits.maxBytes)}).`)
    }
    if (!res.body) throw new UrlImportError('The server sent an empty file.')

    const file = join(dir, `download${format}`)
    const handle = await open(file, 'w')
    try {
      const reader = res.body.getReader()
      let bytes = 0
      let head = new Uint8Array(0)
      let sniffed = false
      let lastEmit = 0
      const sniff = (): void => {
        sniffed = true
        const why = sniffContent(format, head)
        if (why) throw new UrlImportError(why)
      }
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await readUnlessAborted(reader, ctrl.signal)
        } catch {
          throw stopped('data')
        }
        if (chunk.done) break
        arm()
        const value = chunk.value
        bytes += value.byteLength
        if (bytes > limits.maxBytes) {
          await reader.cancel().catch(() => undefined)
          throw new UrlImportError(`The file is too large: more than ${formatBytes(limits.maxBytes)} (the limit).`)
        }
        if (!sniffed) {
          const joined = new Uint8Array(head.length + value.length)
          joined.set(head)
          joined.set(value, head.length)
          head = joined
          if (head.length >= SNIFF_BYTES) sniff() // enough to tell a web page or the wrong format; later bytes are not kept
        }
        await handle.write(value)
        const now = performance.now()
        if (opts.onProgress && now - lastEmit >= PROGRESS_EVERY_MS) {
          lastEmit = now
          opts.onProgress({ bytes, totalBytes: total })
        }
      }
      if (bytes === 0) throw new UrlImportError('The server sent an empty file.')
      if (!sniffed) sniff()
      opts.onProgress?.({ bytes, totalBytes: total })
      return { file, format, bytes }
    } finally {
      await handle.close().catch(() => undefined)
    }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
    ctrl.abort() // releases the connection if we stopped early
  }
}

/** How the window's import operation (importIpc.ts `beginImport`) looks to this module: only what is used. */
export interface UrlImportRunner {
  readonly signal: AbortSignal
  importFile(path: string, sheet?: SheetChoice, options?: db.ImportOptions & { label?: string; afterDownload?: boolean }): Promise<DatasetInfo>
  report?(progress: ImportProgress, label: string, startsFile?: boolean): void
}

export interface OpenUrlOptions extends UrlPolicy {
  /** The window's import operation: progress goes to the window and its Cancel stops the download and the import. */
  run?: UrlImportRunner
  /** Without `run`: cancels, and receives progress of the download and of the import. */
  signal?: AbortSignal
  onProgress?: (p: ImportProgress) => void
  /** Passed to `importFile` (see ImportOptions.prepare): Refresh restores calculated fields with it. */
  prepare?: db.ImportOptions['prepare']
  /** Tests only. */
  limits?: Partial<DownloadLimits>
  /** Tests only: replaces the DNS lookup (see hostGuard.ts). */
  resolve?: ResolveHost
}

const cleanups = new Set<Promise<unknown>>()

/** Resolves once the temp folders of cancelled downloads are gone (they wait for DuckDB to let go of the file). */
export async function urlCleanupsSettled(): Promise<void> {
  while (cleanups.size > 0) await Promise.allSettled([...cleanups])
}

const removeDir = (dir: string): Promise<void> => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)

/** DuckDB's message with our temp path taken out. */
function tidy(e: unknown, paths: string[]): string {
  let text = (e instanceof Error ? e.message : String(e)).split('\n')[0].replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  for (const p of paths) text = text.split(p).join('the downloaded file')
  return text.length > 300 ? `${text.slice(0, 300)}…` : text
}

/**
 * Downloads the file at `url` and imports it as a dataset whose path is the address and whose name is the last part of
 * the address's path. The temp file is removed whatever happens (after a cancel, once DuckDB has stopped reading it).
 *
 * `replaceId` re-imports into an existing dataset (see db.importFile): this one call is what Refresh (#50) uses for a
 * dataset that came from a URL: `openUrlDataset(ds.path, { run }, ds.id)`.
 * Rejects with UrlImportError (message fit for the user) or ImportCanceledError.
 */
export async function openUrlDataset(url: string, opts: OpenUrlOptions = {}, replaceId?: string): Promise<DatasetInfo> {
  const check = validateImportUrl(url, opts)
  if (!check.ok) throw new UrlImportError(check.error)
  const signal = opts.run?.signal ?? opts.signal
  const t0 = performance.now()
  const dir = await mkdtemp(join(tmpdir(), TEMP_PREFIX))
  let importing = false
  let canceled = false
  let announced = false
  const report = (p: ImportProgress): void => {
    opts.onProgress?.(p)
    opts.run?.report?.(p, check.name, !announced)
    announced = true
  }
  try {
    // Tells the window at once that something started (and under which operation id to cancel it).
    report({ phase: 'downloading', fraction: null, rows: null, elapsedMs: 0, bytes: 0, totalBytes: null })
    const got = await downloadUrl(check.url, dir, {
      allowLoopbackHttp: opts.allowLoopbackHttp,
      limits: opts.limits,
      resolve: opts.resolve,
      signal,
      onProgress: ({ bytes, totalBytes }) =>
        report({ phase: 'downloading', fraction: totalBytes ? Math.min(bytes / totalBytes, 1) : null, rows: null, elapsedMs: performance.now() - t0, bytes, totalBytes })
    })
    importing = true
    const options: db.ImportOptions = { signal, replaceId, format: got.format, origin: { path: check.url, name: check.name }, onProgress: opts.onProgress, prepare: opts.prepare }
    try {
      return await (opts.run ? opts.run.importFile(got.file, undefined, { ...options, afterDownload: true }) : db.importFile(got.file, undefined, options))
    } catch (e) {
      if (isImportCanceled(e)) throw e
      throw new UrlImportError(`The file was downloaded but could not be read as ${got.format.slice(1).toUpperCase()}: ${tidy(e, [got.file, dir])}`)
    }
  } catch (e) {
    canceled = isImportCanceled(e)
    throw e
  } finally {
    // After a cancel DuckDB may still be scanning the file for a moment (importFile has already returned): wait for it.
    if (canceled && importing) {
      const done = db.importsSettled().then(() => removeDir(dir))
      cleanups.add(done)
      void done.finally(() => cleanups.delete(done))
    } else await removeDir(dir)
  }
}

/** Removes temp folders that downloads left behind (the app was killed mid-download). Only our own, only old ones. */
export async function sweepStaleDownloads(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  let removed = 0
  const root = tmpdir()
  for (const name of await readdir(root).catch(() => [] as string[])) {
    if (!name.startsWith(TEMP_PREFIX)) continue
    const dir = join(root, name)
    try {
      if (Date.now() - (await stat(dir)).mtimeMs < maxAgeMs) continue
      await rm(dir, { recursive: true, force: true })
      removed++
    } catch {
      // In use or already gone: leave it.
    }
  }
  return removed
}
