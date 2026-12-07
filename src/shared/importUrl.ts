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
   * TEST ONLY. Lets `http://` and the host checks excuse LOOPBACK hosts (`localhost`, `*.localhost`, 127.0.0.0/8, ::1: see
   * isLoopbackHost), for a loopback server in tests and screenshots. Nothing else is relaxed: every other private, link-local or
   * reserved host (10.x, 192.168.x, 169.254.169.254, fd00::, `router`, ...) is refused as in production, https is still needed
   * for a public host, and a name's resolved addresses are still vetted (loopback only is excused there, src/main/hostGuard.ts).
   * Nothing in the window can set it; the main process enables it only for an unpackaged build started with
   * SIGHTLINE_TEST_ALLOW_LOOPBACK_HTTP=1 (src/main/openUrlIpc.ts).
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

/**
 * Ports a web address may not use: the "bad ports" every browser (and `fetch`, which this download used before it moved to node's
 * https client) refuses, because they belong to other protocols (mail, chat, file sharing, X11, ...) and a GET there only
 * pokes at those services. The WHATWG fetch list, plus Chromium's X11 range 6000-6063. 443, 8080, 8443 and the like are fine.
 */
const BAD_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135,
  137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719,
  1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
  ...Array.from({ length: 64 }, (_, i) => 6000 + i)
])

/** True for a port the address may not use (a number, or the text of one). */
export const isRestrictedPort = (port: number | string): boolean => BAD_PORTS.has(Number(port))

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

/** What the person sees when an address, or what its name resolves to, is on this computer or a private network. */
export const PRIVATE_HOST_MESSAGE = 'That address points to this computer or a private network. Only public web addresses can be opened.'

/**
 * The host as it is compared: lower case, without IPv6 brackets, a zone (`%eth0`) or trailing dots (`localhost.` is the same
 * host as `localhost`).
 */
export function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.+$/, '')
}

/**
 * An IPv4 address in any form an address bar or the DNS resolver accepts: 127.0.0.1, 127.1, 0x7f.1, 0177.0.0.1, 2130706433,
 * 0x7f000001. Null when the text is not one (an ordinary host name).
 */
export function parseIPv4(host: string): number[] | null {
  const labels = host.split('.')
  if (labels.length > 4) return null
  const nums: number[] = []
  for (const label of labels) {
    let n: number
    if (/^0x[0-9a-f]*$/i.test(label)) n = label.length === 2 ? 0 : parseInt(label.slice(2), 16)
    else if (/^0[0-7]*$/.test(label)) n = label.length === 1 ? 0 : parseInt(label, 8)
    else if (/^[1-9][0-9]*$/.test(label)) n = parseInt(label, 10)
    else return null
    nums.push(n)
  }
  const last = nums.pop() as number
  if (nums.some((n) => n > 255) || last >= 256 ** (4 - nums.length)) return null
  let value = last
  nums.forEach((n, i) => (value += n * 256 ** (3 - i)))
  return [Math.floor(value / 2 ** 24) % 256, Math.floor(value / 2 ** 16) % 256, Math.floor(value / 256) % 256, value % 256]
}

/** An IPv6 address as eight 16-bit groups, or null. Understands `::` and a dotted IPv4 tail (`::ffff:127.0.0.1`). */
export function parseIPv6(host: string): number[] | null {
  if (!host.includes(':')) return null
  let text = host
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (tail) {
    const v4 = parseIPv4(tail[1])
    if (!v4) return null
    text = `${text.slice(0, -tail[1].length)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const groups = (s: string): string[] => (s === '' ? [] : s.split(':'))
  const head = groups(halves[0])
  const rest = halves.length === 2 ? groups(halves[1]) : []
  const fill = 8 - head.length - rest.length
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null
  const all = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest]
  if (all.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null
  return all.map((g) => parseInt(g, 16))
}

/** Loopback, private, link-local (incl. cloud metadata 169.254.169.254), carrier-grade NAT, benchmarking, multicast and reserved IPv4. */
function isNonPublicV4([a, b, c]: number[]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

function isNonPublicV6(g: number[]): boolean {
  const v4 = (hi: number, lo: number): number[] => [hi >> 8, hi & 255, lo >> 8, lo & 255]
  if (g.slice(0, 5).every((x) => x === 0)) {
    // ::, ::1, IPv4-mapped (::ffff:a.b.c.d) and the old IPv4-compatible form (::a.b.c.d): judged by the IPv4 part.
    if (g[5] === 0xffff || g[5] === 0) return isNonPublicV4(v4(g[6], g[7]))
  }
  if (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0) return isNonPublicV4(v4(g[6], g[7])) // IPv4-translated (SIIT)
  if (g[0] === 0x64 && g[1] === 0xff9b) return g.slice(2, 6).every((x) => x === 0) ? isNonPublicV4(v4(g[6], g[7])) : true // NAT64
  if (g[0] === 0x2002) return isNonPublicV4(v4(g[1], g[2])) // 6to4 carries an IPv4 address
  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g[0] & 0xffc0) === 0xfec0 || // site-local (deprecated)
    (g[0] & 0xff00) === 0xff00 || // multicast
    (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) || // Teredo, documentation
    (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) // discard-only
  )
}

/** True when this IP address (IPv4 in any form, or IPv6) is not a public internet address. An unparseable text counts as non-public. */
export function isNonPublicAddress(ip: string): boolean {
  const host = normalizeHost(ip)
  const v4 = parseIPv4(host)
  if (v4) return isNonPublicV4(v4)
  const v6 = parseIPv6(host)
  return v6 ? isNonPublicV6(v6) : true
}

/** 127.0.0.0/8, ::1 and ::ffff:127.x: this computer itself (what the test policy lets a loopback server stand in for). */
export function isLoopbackAddress(ip: string): boolean {
  const host = normalizeHost(ip)
  const v4 = parseIPv4(host)
  if (v4) return v4[0] === 127
  const g = parseIPv6(host)
  if (!g) return false
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true
  return g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff && g[6] >> 8 === 127
}

/** `localhost`, `*.localhost` and the loopback IP literals (127.0.0.0/8 in any spelling, ::1): this computer itself, nothing else non-public. */
export function isLoopbackHost(hostname: string): boolean {
  const host = normalizeHost(hostname)
  return host === 'localhost' || host.endsWith('.localhost') || isLoopbackAddress(host)
}

/**
 * Hosts that are not a public data source judged by the text alone: IP literals in a non-public range (every notation: trailing
 * dot, decimal/hex/octal/short IPv4, IPv6 brackets, IPv4-mapped IPv6), `localhost`, names under the reserved local suffixes and
 * single-label names (`router`), which only exist on a local network. A name that looks public may still resolve to a private
 * address: the connection code resolves it and applies isNonPublicAddress to every result (src/main/hostGuard.ts).
 */
export function isNonPublicHost(hostname: string): boolean {
  const host = normalizeHost(hostname)
  if (!host) return true
  if (host.includes(':')) return isNonPublicAddress(host)
  if (parseIPv4(host)) return isNonPublicAddress(host)
  if (!host.includes('.')) return true
  return /\.(localhost|local|localdomain|internal|home\.arpa)$/.test(host)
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
  const testLoopback = policy.allowLoopbackHttp === true && isLoopbackHost(u.hostname)
  if (u.protocol === 'http:' && !testLoopback) return { ok: false, error: 'Only https:// addresses can be opened. http:// is not secure.' }
  if (!u.hostname) return { ok: false, error: 'The address has no host name.' }
  if (u.username || u.password) return { ok: false, error: 'Remove the user name and password from the address. Sightline never sends credentials.' }
  if (u.port && isRestrictedPort(u.port)) return { ok: false, error: `Port ${u.port} is used by other services (mail, chat, file sharing, ...) and cannot be used to open data. Use the port the web server publishes, usually the standard one.` }
  if (isNonPublicHost(u.hostname) && !testLoopback) return { ok: false, error: PRIVATE_HOST_MESSAGE }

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
