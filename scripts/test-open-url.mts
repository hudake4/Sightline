// Open data from a URL (#49): the pure parts. Address validation, file type from path / Content-Type, content sniffing,
// the progress text of a download. node --experimental-strip-types scripts/test-open-url.mts
import assert from 'node:assert/strict'
import { describeImport } from '../src/renderer/src/lib/importProgress.ts'
import type { ImportEvent } from '../src/shared/import.ts'
import {
  describeHttpStatus,
  formatBytes,
  isLoopbackAddress,
  isNonPublicAddress,
  isNonPublicHost,
  isUrlRef,
  normalizeHost,
  parseIPv4,
  resolveFormat,
  sniffContent,
  urlDisplayName,
  validateImportUrl
} from '../src/shared/importUrl.ts'

let checks = 0
const test = (name: string, fn: () => void): void => {
  fn()
  checks++
  console.log('ok  ', name)
}
const bytes = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, 'latin1'))

const good = (raw: string, policy = {}): { url: string; name: string; format: string | null } => {
  const r = validateImportUrl(raw, policy)
  assert.ok(r.ok, `${raw} should be accepted: ${r.ok ? '' : r.error}`)
  return r
}
const bad = (raw: string, pattern: RegExp, policy = {}): void => {
  const r = validateImportUrl(raw, policy)
  assert.ok(!r.ok, `${raw} should be rejected`)
  assert.match(r.error, pattern, raw)
}

// ---- AC-49.1: validateImportUrl ----
test('accepts an https address and trims it', () => {
  const r = good('  https://example.com/data/orders.csv \n')
  assert.equal(r.url, 'https://example.com/data/orders.csv')
  assert.equal(r.name, 'orders.csv')
  assert.equal(r.format, '.csv')
})

test('the address is kept verbatim (case, query, fragment, encoding)', () => {
  const raw = 'https://Example.com/A/Orders%202024.CSV?Token=AbC&x=1#Top'
  assert.equal(good(raw).url, raw)
})

test('rejects http, file, ftp, data, javascript and other schemes', () => {
  bad('http://example.com/a.csv', /https/)
  bad('file:///C:/data/a.csv', /Only https/)
  bad('ftp://example.com/a.csv', /Only https/)
  bad('data:text/csv;base64,YSxiCjEsMg==', /Only https/)
  bad('javascript:alert(1)', /Only https/)
  bad('blob:https://example.com/1234', /Only https/)
  bad('ws://example.com/a.csv', /Only https/)
  bad('HTTP://example.com/a.csv', /https/)
})

test('rejects empty, relative and path-like input with a hint', () => {
  bad('', /Enter a web address/)
  bad('   ', /Enter a web address/)
  bad('data/orders.csv', /Start the address with https/)
  bad('//example.com/a.csv', /Start the address with https/)
  bad('example.com/a.csv', /Start the address with https/)
  bad('C:\\Users\\me\\a.csv', /file on this computer/)
  bad('\\\\server\\share\\a.csv', /file on this computer/)
  bad('/home/me/a.csv', /Start the address with https/)
})

test('rejects embedded credentials, spaces and absurd length', () => {
  bad('https://user:secret@example.com/a.csv', /user name and password/)
  bad('https://user@example.com/a.csv', /user name and password/)
  bad('https://:pw@example.com/a.csv', /user name and password/)
  bad('https://example.com/my file.csv', /spaces/)
  bad(`https://example.com/${'a'.repeat(3000)}.csv`, /too long/)
  bad('https://', /valid web address|host name/)
})

test('rejects this computer and private networks (the test policy allows them)', () => {
  for (const host of ['localhost', 'app.localhost', '127.0.0.1', '127.1.2.3', '10.0.0.5', '192.168.1.1', '172.16.0.1', '172.31.255.255', '169.254.169.254', '0.0.0.0', '100.64.0.1', '[::1]', '[fd00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', '2130706433']) {
    bad(`https://${host}/a.csv`, /this computer or a private network/)
  }
  for (const host of ['example.com', '8.8.8.8', '172.32.0.1', '11.0.0.1', '[2606:4700::1111]', 'data.gov.uk']) good(`https://${host}/a.csv`)
  assert.ok(isNonPublicHost('LOCALHOST') && !isNonPublicHost('localhost.example.com'))
  // The injection point for tests: a loopback server over plain http, and only that.
  good('http://127.0.0.1:8080/a.csv', { allowLoopbackHttp: true })
  good('https://127.0.0.1:8443/a.csv', { allowLoopbackHttp: true })
  bad('http://example.com/a.csv', /https/, { allowLoopbackHttp: true })
})

// ---- D-16a: the host is judged in every spelling (the name is also resolved and vetted: test-open-url-download.mts) ----
test('private and loopback hosts are refused in every spelling', () => {
  const spellings = [
    'localhost', 'localhost.', 'localhost..', 'LocalHost.', 'LOCALHOST', 'sub.localhost.', // names and the trailing dot
    '127.0.0.1', '127.0.0.1.', '127.1', '127.0.1', '0x7f.1', '0x7f.0.0.1', '0x7f000001', '0177.0.0.1', '017700000001', '2130706433', // IPv4 notations
    '0', '0.0.0.0', '[::]', '[::1]', '[0:0:0:0:0:0:0:1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::7f00:1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::]', // IPv6 forms
    '169.254.169.254', '[fe80::1]', '[fd12:3456::1]', '[fc00::1]', '[ff02::1]', // link-local and cloud metadata, ULA, multicast
    '10.0.0.5', '10.255.255.255', '172.16.0.1', '172.31.0.9', '192.168.0.1', '100.64.0.1', '100.127.255.255', // private, carrier-grade NAT
    '198.18.0.1', '192.0.0.8', '224.0.0.1', '239.255.255.250', '255.255.255.255', // benchmarking, multicast, broadcast
    'router', 'printer.local', 'metadata.google.internal', 'nas.home.arpa', 'host.localdomain' // names that exist only on a local network
  ]
  for (const host of spellings) {
    assert.ok(isNonPublicHost(host), `${host} is non-public`)
    bad(`https://${host}/a.csv`, /this computer or a private network/)
  }
  for (const host of ['example.com', 'example.com.', 'EXAMPLE.COM', '8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1', '169.253.0.1', '192.167.0.1', '198.17.0.1', '198.20.0.1', '223.255.255.255', '[2606:4700::1111]', '[2001:4860:4860::8888]', 'data.gov.uk', 'localhost.example.com', 'my-local.example.org']) {
    assert.ok(!isNonPublicHost(host), `${host} is public`)
    good(`https://${host}/a.csv`)
  }
})

test('addresses (what a name resolves to) are judged by isNonPublicAddress', () => {
  for (const ip of ['127.0.0.1', '127.255.255.254', '10.1.2.3', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', '::', '::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:0:127.0.0.1', 'fe80::abcd', 'fd00::1', 'fc12::1', 'ff0e::1', '2001:db8::1', '2002:a00:1::1', '64:ff9b::a00:1', 'garbage', '']) {
    assert.ok(isNonPublicAddress(ip), `${ip} is non-public`)
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946', '::ffff:8.8.8.8', '2002:808:808::1', '64:ff9b::808:808']) {
    assert.ok(!isNonPublicAddress(ip), `${ip} is public`)
  }
  assert.ok(isLoopbackAddress('127.0.0.1') && isLoopbackAddress('::1') && isLoopbackAddress('::ffff:127.0.0.1'))
  assert.ok(!isLoopbackAddress('10.0.0.1') && !isLoopbackAddress('fe80::1') && !isLoopbackAddress('93.184.216.34') && !isLoopbackAddress('nonsense'))
  assert.equal(normalizeHost('[FE80::1%eth0]'), 'fe80::1')
  assert.equal(normalizeHost('LocalHost..'), 'localhost')
  assert.deepEqual(parseIPv4('0x7f.1'), [127, 0, 0, 1])
  assert.deepEqual(parseIPv4('2130706433'), [127, 0, 0, 1])
  assert.equal(parseIPv4('1.2.3.4.5'), null)
  assert.equal(parseIPv4('256.1.1.1'), null)
  assert.equal(parseIPv4('example.com'), null)
})

test('file type comes from the path, ignoring query string and fragment', () => {
  assert.equal(good('https://x.org/a.CSV').format, '.csv')
  assert.equal(good('https://x.org/a.tsv?download=1').format, '.tsv')
  assert.equal(good('https://x.org/a.parquet#frag').format, '.parquet')
  assert.equal(good('https://x.org/dir.csv/file.json').format, '.json')
  assert.equal(good('https://x.org/a.jsonl').format, '.jsonl')
  assert.equal(good('https://x.org/a.ndjson').format, '.ndjson')
  assert.equal(good('https://x.org/a.txt').format, '.txt')
  assert.equal(good('https://x.org/export?format=csv').format, null, 'a query string says nothing about the type')
  assert.equal(good('https://x.org/download').format, null)
  assert.equal(good('https://x.org/api/data.php?f=a.csv').format, null)
  assert.equal(good('https://x.org/').format, null)
})

test('Excel, archives and web pages are refused with a reason', () => {
  bad('https://x.org/book.xlsx', /Excel workbooks cannot be opened from a web address/)
  bad('https://x.org/book.XLSM?x=1', /Excel workbooks/)
  bad('https://x.org/old.xls', /Excel workbooks/)
  bad('https://x.org/a.csv.gz', /Compressed files \(\.gz\)/)
  bad('https://x.org/a.zip', /Compressed files \(\.zip\)/)
  bad('https://x.org/index.html', /web page/)
})

test('display name is the last path segment, decoded; the host when there is none', () => {
  assert.equal(urlDisplayName('https://x.org/a/b/orders.csv?x=1#y'), 'orders.csv')
  assert.equal(urlDisplayName('https://x.org/a/Orders%202024.csv'), 'Orders 2024.csv')
  assert.equal(urlDisplayName('https://x.org/a/%E0%A4%A.csv'), '%E0%A4%A.csv', 'a broken escape is shown as it is')
  assert.equal(urlDisplayName('https://x.org/dir/'), 'dir')
  assert.equal(urlDisplayName('https://data.example.org/'), 'data.example.org')
  assert.equal(good('https://x.org/export?format=csv').name, 'export')
})

test('isUrlRef tells addresses from file paths', () => {
  assert.ok(isUrlRef('https://x.org/a.csv') && isUrlRef('HTTP://x.org/a'))
  assert.ok(!isUrlRef('C:\\data\\a.csv') && !isUrlRef('/home/a.csv') && !isUrlRef('https://') && !isUrlRef('data/https://a'))
})

// ---- type from Content-Type (the fallback) ----
test('Content-Type decides when the path does not', () => {
  const f = (ct: string | null): string => {
    const r = resolveFormat(null, ct)
    return r.ok ? r.format : `ERR ${r.error}`
  }
  assert.equal(f('text/csv'), '.csv')
  assert.equal(f('text/csv; charset=utf-8'), '.csv')
  assert.equal(f('application/csv'), '.csv')
  assert.equal(f('text/tab-separated-values'), '.tsv')
  assert.equal(f('application/json'), '.json')
  assert.equal(f('application/x-ndjson'), '.jsonl')
  assert.equal(f('application/vnd.apache.parquet'), '.parquet')
  assert.equal(f('application/x-parquet'), '.parquet')
  // Vague or missing: no guessing, a clear message.
  for (const vague of ['text/plain', 'application/octet-stream', 'binary/octet-stream', '', null]) assert.match(f(vague), /cannot tell what kind of file/)
})

test('a web page, workbook, archive or media is refused whatever the address says', () => {
  for (const ct of ['text/html', 'text/html; charset=utf-8', 'application/xhtml+xml']) {
    const r = resolveFormat('.csv', ct)
    assert.ok(!r.ok && /web page/.test(r.error), ct)
  }
  const excel = resolveFormat(null, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  assert.ok(!excel.ok && /Excel workbooks/.test(excel.error))
  assert.ok(!resolveFormat('.csv', 'application/vnd.ms-excel').ok)
  for (const ct of ['application/zip', 'application/gzip', 'application/pdf', 'image/png', 'video/mp4']) {
    const r = resolveFormat('.csv', ct)
    assert.ok(!r.ok && /not a data file/.test(r.error), ct)
  }
})

test('the address wins over a vague Content-Type', () => {
  for (const ct of ['text/plain', 'application/octet-stream', 'application/x-download', null, 'application/json']) {
    const r = resolveFormat('.csv', ct)
    assert.ok(r.ok && r.format === '.csv', String(ct))
  }
})

// ---- content sniffing ----
test('sniffing catches web pages, wrong formats, binary and compressed data', () => {
  assert.match(sniffContent('.csv', bytes('<!DOCTYPE html><html><body>Sign in</body></html>'))!, /web page/)
  assert.match(sniffContent('.json', bytes('\n  <html lang="en">'))!, /web page/)
  assert.match(sniffContent('.csv', bytes('\u00ef\u00bb\u00bf<!doctype HTML>'))!, /web page/)
  assert.match(sniffContent('.parquet', bytes('a,b\n1,2\n'))!, /not a Parquet file/)
  assert.equal(sniffContent('.parquet', bytes('PAR1xxxx')), null)
  assert.match(sniffContent('.json', bytes('id,name\n1,a\n'))!, /does not look like JSON/)
  assert.equal(sniffContent('.json', bytes('  [{"a":1}]')), null)
  assert.equal(sniffContent('.jsonl', bytes('{"a":1}\n{"a":2}\n')), null)
  assert.match(sniffContent('.csv', Uint8Array.from([0x1f, 0x8b, 8, 0]))!, /gzip/)
  assert.match(sniffContent('.csv', Uint8Array.from([0x50, 0x4b, 3, 4, 0]))!, /zip/)
  assert.match(sniffContent('.csv', Uint8Array.from([0x61, 0x2c, 0x00, 0x01, 0x02]))!, /binary/)
  assert.equal(sniffContent('.csv', bytes('a,b\n1,2\n')), null)
  assert.equal(sniffContent('.tsv', bytes('a\tb\n1\t2\n')), null)
  assert.equal(sniffContent('.csv', bytes('<id>,name\n1,a\n')), null, 'a header that starts with < is still text')
})

// ---- messages and progress text ----
test('status codes become sentences that name the host but not the address', () => {
  assert.match(describeHttpStatus(404, 'x.org'), /not found \(404\).*x\.org/)
  assert.match(describeHttpStatus(403, 'x.org'), /does not allow access \(403\).*no passwords or cookies/)
  assert.match(describeHttpStatus(401, 'x.org'), /sign-in/)
  assert.match(describeHttpStatus(429, 'x.org'), /limiting requests/)
  assert.match(describeHttpStatus(503, 'x.org'), /had a problem \(503\)/)
  assert.match(describeHttpStatus(418, 'x.org'), /unexpected status \(418\)/)
})

test('formatBytes', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2 KB')
  assert.equal(formatBytes(1.5 * 1024 * 1024), '1.5 MB')
  assert.equal(formatBytes(40 * 1024 * 1024), '40 MB')
  assert.equal(formatBytes(500 * 1024 * 1024), '500 MB')
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), '2.5 GB')
})

const event = (over: Partial<ImportEvent>): ImportEvent => ({ op: 'op1', file: 'orders.csv', index: 1, count: 1, phase: 'downloading', fraction: null, rows: null, elapsedMs: 4200, ...over })

test('download progress: known size shows bytes, percent and a determinate bar', () => {
  const v = describeImport(event({ bytes: 3 * 1024 * 1024, totalBytes: 40 * 1024 * 1024, fraction: 0.075 }), false)!
  assert.equal(v.percent, 7)
  assert.equal(v.indeterminate, false)
  assert.equal(v.detail, 'Downloading… 3.0 MB of 40 MB · 7% · 4 s')
  assert.equal(v.spoken, 'Downloading orders.csv')
  assert.equal(v.title, 'orders.csv')
})

test('download progress: unknown size is indeterminate and never invents a percentage', () => {
  const v = describeImport(event({ bytes: 2048 }), false)!
  assert.equal(v.percent, null)
  assert.equal(v.indeterminate, true)
  assert.equal(v.detail, 'Downloading… 2 KB · 4 s')
  const first = describeImport(event({ bytes: 0 }), false)!
  assert.equal(first.detail, 'Downloading… 0 B · 4 s')
})

test('download progress: canceling and "2 of 3" in a workspace restore', () => {
  const v = describeImport(event({ index: 2, count: 3, bytes: 10 }), true)!
  assert.equal(v.title, 'orders.csv (2 of 3)')
  assert.match(v.detail, /^Canceling…/)
  assert.equal(v.indeterminate, true)
})

console.log(`\n${checks} checks passed`)
