// Open data from a web address (#49): the rules that decide whether an address may be fetched and what its data is.
// Pure functions only (no fs/electron/fetch), so main, renderer and Node test scripts share them.

/** A download is cut off above this size. */
export const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024
/** No answer (headers) within this time, or no data for this long mid-download, ends the download. */
export const DOWNLOAD_TIMEOUT_MS = 60_000
/** Redirects followed; each one is checked like the address the user typed. */
export const MAX_REDIRECTS = 5
export const MAX_URL_LENGTH = 2048

export interface UrlPolicy {
  /**
   * TEST ONLY. Lets `http://` and non-public hosts through, for a loopback server in tests and screenshots. Nothing in the
   * window can set it; the main process enables it only for an unpackaged build started with SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1.
   */
  allowLoopbackHttp?: boolean
}

export type UrlCheck = { ok: true; url: string; name: string; format: string | null } | { ok: false; error: string }

/** File types a web address may deliver (all read by db.importFile). Excel is left out on purpose: see the message below. */
const DATA_EXTENSIONS = ['csv', 'tsv', 'txt', 'parquet', 'json', 'jsonl', 'ndjson']
const EXCEL_EXTENSIONS = ['xlsx', 'xlsm', 'xls']
const ARCHIVE_EXTENSIONS = ['zip', 'gz', 'gzip', 'bz2', 'xz', 'zst', '7z', 'tar', 'rar']
const PAGE_EXTENSIONS = ['html', 'htm', 'xhtml']

const EXCEL_MESSAGE = 'Excel workbooks cannot be opened from a web address. Download the file, then use Open data.'
const SUPPORTED = 'CSV, TSV, Parquet or JSON'

/** True for something that is written as a web address rather than a file path. */
export const isUrlRef = (s: string): boolean => /^https?:\/\/\S/i.test(s)

/** Last part of the address's path, decoded: `https://x.org/a/orders%202024.csv?t=1` is `orders 2024.csv`. Falls back to the host. */
export function urlDisplayName(url: string): string {
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    if (last) {
      try {
        return decodeURIComponent(last)
      } catch {
        return last
      }
    }
    return u.hostname || 'download'
  } catch {
    return url.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? 'download'
  }
}

function ipv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every((n) => n <= 255) ? parts : null
}

/** Loopback, private-network and link-local hosts: an address on your own machine or network, not a public data source. */
export function isNonPublicHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  const v4 = ipv4(host)
  if (v4) {
    const [a, b] = v4
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (host.includes(':')) {
    // IPv6 literal. An IPv4-mapped address (::ffff:127.0.0.1) is judged by the IPv4 part.
    const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(host)
    if (mapped) {
      if (mapped[1]) return isNonPublicHost(mapped[1])
      const hi = parseInt(mapped[2], 16)
      const lo = parseInt(mapped[3], 16)
      return isNonPublicHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)
    }
    return host === '::' || host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)
  }
  return false
}

/**
 * Checks an address typed by the user, a saved one, or the target of a redirect. Trims it, accepts only `https://` with a
 * public host and no embedded user name or password, and works out the file type from the path (the query string and
 * fragment are ignored). `format` is null when the path says nothing: the server's Content-Type then decides
 * (resolveFormat). The text of `error` is meant to be shown as it is.
 */
export function validateImportUrl(raw: string, policy: UrlPolicy = {}): UrlCheck {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { ok: false, error: 'Enter a web address, for example https://example.com/data.csv.' }
  if (/^[a-z]:[\\/]/i.test(text) || text.startsWith('\\\\')) return { ok: false, error: 'That looks like a file on this computer. Use Open data for local files.' }
  if (/[\s<>"]/.test(text)) return { ok: false, error: 'The address contains spaces or other characters that cannot be part of a web address.' }
  if (text.length > MAX_URL_LENGTH) return { ok: false, error: `The address is too long (over ${MAX_URL_LENGTH} characters).` }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)?.[1].toLowerCase()
  if (!scheme) return { ok: false, error: 'Start the address with https:// (a full address is needed, not a relative one).' }
  if (scheme !== 'https' && scheme !== 'http') return { ok: false, error: `Only https:// addresses can be opened (this one starts with ${scheme}:).` }
  let u: URL
  try {
    u = new URL(text)
  } catch {
    return { ok: false, error: 'That is not a valid web address.' }
  }
  if (u.protocol === 'http:' && !(policy.allowLoopbackHttp && isNonPublicHost(u.hostname))) return { ok: false, error: 'Only https:// addresses can be opened. http:// is not secure.' }
  if (!u.hostname) return { ok: false, error: 'The address has no host name.' }
  if (u.username || u.password) return { ok: false, error: 'Remove the user name and password from the address. Sightline never sends credentials.' }
  if (isNonPublicHost(u.hostname) && !policy.allowLoopbackHttp) return { ok: false, error: 'That address points to this computer or a private network. Only public web addresses can be opened.' }

  const ext = /\.([a-z0-9]+)$/i.exec(decodeSafe(u.pathname))?.[1].toLowerCase()
  let format: string | null = null
  if (ext && DATA_EXTENSIONS.includes(ext)) format = `.${ext}`
  else if (ext && EXCEL_EXTENSIONS.includes(ext)) return { ok: false, error: EXCEL_MESSAGE }
  else if (ext && ARCHIVE_EXTENSIONS.includes(ext)) return { ok: false, error: `Compressed files (.${ext}) are not supported. Use a link to the ${SUPPORTED} file itself.` }
  else if (ext && PAGE_EXTENSIONS.includes(ext)) return { ok: false, error: 'That address is a web page, not a data file. Use a link to a ' + SUPPORTED + ' file.' }
  // Anything else (no extension, .php, .aspx, ...) is decided by what the server says it sends.
  return { ok: true, url: text, name: urlDisplayName(text), format }
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

type ContentKind = { kind: 'data'; format: string } | { kind: 'ambiguous' } | { kind: 'reject'; error: string }

function classifyContentType(contentType: string | null | undefined): ContentKind {
  const type = (contentType ?? '').split(';')[0].trim().toLowerCase()
  if (!type) return { kind: 'ambiguous' }
  if (type === 'text/html' || type === 'application/xhtml+xml') return { kind: 'reject', error: 'The server sent a web page instead of a data file (a login or error page, perhaps).' }
  if (/spreadsheetml|ms-excel|ms-office/.test(type)) return { kind: 'reject', error: EXCEL_MESSAGE }
  if (/^(image|audio|video|font)\//.test(type) || /\b(zip|gzip|x-tar|x-7z|rar|pdf|msword|wordprocessingml)\b/.test(type)) {
    return { kind: 'reject', error: `The server sent ${type}, which is not a data file. Use a link to a ${SUPPORTED} file.` }
  }
  if (type === 'text/csv' || type === 'application/csv' || type === 'text/comma-separated-values') return { kind: 'data', format: '.csv' }
  if (type === 'text/tab-separated-values') return { kind: 'data', format: '.tsv' }
  if (type === 'application/json' || type === 'text/json') return { kind: 'data', format: '.json' }
  if (/^application\/(x-)?(nd-?json|jsonl|jsonlines|json-lines)$/.test(type)) return { kind: 'data', format: '.jsonl' }
  if (/^application\/(vnd\.apache\.|x-)?parquet$/.test(type)) return { kind: 'data', format: '.parquet' }
  return { kind: 'ambiguous' } // text/plain, application/octet-stream, unknown: portals use these for everything
}

/**
 * The file type to import, from the address (`urlFormat`, see validateImportUrl) and the server's Content-Type. A page, an
 * Excel workbook or an archive is refused whatever the address says. The address wins over a vague Content-Type.
 */
export function resolveFormat(urlFormat: string | null, contentType: string | null | undefined): { ok: true; format: string } | { ok: false; error: string } {
  const c = classifyContentType(contentType)
  if (c.kind === 'reject') return { ok: false, error: c.error }
  if (urlFormat) return { ok: true, format: urlFormat }
  if (c.kind === 'data') return { ok: true, format: c.format }
  return {
    ok: false,
    error: `Sightline cannot tell what kind of file this is: the address has no .csv, .parquet or .json ending and the server did not say. Use a link that ends in the file name (${SUPPORTED}).`
  }
}

/** Looks at the first bytes of a download. Returns why it is not the kind of file it should be, or null when it looks right. */
export function sniffContent(format: string, head: Uint8Array): string | null {
  const text = Array.from(head.subarray(0, 512), (b) => String.fromCharCode(b)).join('').replace(/^ï»¿/, '')
  const start = text.trimStart().toLowerCase()
  if (start.startsWith('<!doctype html') || start.startsWith('<html') || start.startsWith('<head') || start.startsWith('<body')) {
    return 'The server sent a web page instead of a data file (a login or error page, perhaps).'
  }
  if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) return 'The file is compressed (gzip), which is not supported. Use a link to the uncompressed file.'
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return 'The file is a zip archive (or an Excel workbook), which is not supported here.'
  if (format === '.parquet') {
    const magic = head.length >= 4 && head[0] === 0x50 && head[1] === 0x41 && head[2] === 0x52 && head[3] === 0x31
    return magic ? null : 'The file is not a Parquet file (it does not start with the Parquet marker).'
  }
  if (format === '.json' || format === '.jsonl' || format === '.ndjson') {
    return /^[[{]/.test(start) ? null : 'The file does not look like JSON (it should start with { or [).'
  }
  // CSV / TSV / text: real text has no NUL bytes.
  return head.subarray(0, 4096).includes(0) ? 'The file looks binary, not text. Use a link to a CSV or TSV file.' : null
}

/** "532 KB", "12.4 MB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

/** What the server answered, as a sentence a person can act on. `host` is only the host name: the full address may hold a token. */
export function describeHttpStatus(status: number, host: string): string {
  if (status === 404 || status === 410) return `The file was not found (${status}). Check the address; ${host} says it does not exist.`
  if (status === 401 || status === 403) return `${host} does not allow access (${status}): the file needs a sign-in or is not public. Sightline sends no passwords or cookies.`
  if (status === 429) return `${host} is limiting requests (429). Try again in a while.`
  if (status >= 500) return `${host} had a problem (${status}). Try again later.`
  if (status === 204 || status === 205) return `${host} answered without any data (${status}).`
  return `${host} answered with an unexpected status (${status}).`
}
