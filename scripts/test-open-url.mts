// Open data from a URL (#49): the pure parts. Address validation, file type from path / Content-Type, content sniffing,
// the progress text of a download. node --experimental-strip-types scripts/test-open-url.mts
import assert from 'node:assert/strict'
import { describeImport } from '../src/renderer/src/lib/importProgress.ts'
import type { ImportEvent } from '../src/shared/import.ts'
import {
  describeHttpStatus,
  formatBytes,
  isLoopbackAddress,
  isLoopbackHost,
  isNonPublicAddress,
  isNonPublicHost,
  isRestrictedPort,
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

test('the test policy excuses loopback hosts only, nothing else that is private', () => {
  const policy = { allowLoopbackHttp: true }
  for (const host of ['localhost', 'LOCALHOST.', 'a.localhost', '127.0.0.1', '127.1', '0x7f.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]']) {
    good(`http://${host}:8080/a.csv`, policy)
    good(`https://${host}:8443/a.csv`, policy)
    assert.ok(isLoopbackHost(host), host)
  }
  // Private, link-local and reserved hosts stay refused whatever the scheme (the old policy let every one of these through).
  for (const host of ['10.0.0.7', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '[fd00::1]', '[fe80::1]', '[::ffff:10.0.0.1]', 'router', 'printer.local', 'db.internal']) {
    bad(`http://${host}/a.csv`, /https|private network/, policy)
    bad(`https://${host}/a.csv`, /private network/, policy)
    assert.ok(!isLoopbackHost(host), host)
  }
  // Public names are not loopback: http stays refused, https needs no policy.
  bad('http://example.com/a.csv', /https/, policy)
  bad('http://localhost.example.com/a.csv', /https/, policy)
  good('https://example.com/a.csv', policy)
  assert.ok(!isLoopbackHost('example.com') && !isLoopbackHost('localhost.example.com') && !isLoopbackHost('1.2.3.4') && !isLoopbackHost('128.0.0.1'))
  // Without the policy nothing changes.
  bad('http://127.0.0.1/a.csv', /https/)
  bad('https://127.0.0.1/a.csv', /private network/)
})

test('restricted ("bad") ports are refused as fetch refused them; ordinary ports stay allowed', () => {
  // The 82 ports node's fetch refuses with "bad port" (found by trying every port 1-65535 with Node 22), plus Chromium's X11 range 6000-6063.
  const fetchList = [
    1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135,
    137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719,
    1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080
  ]
  assert.equal(fetchList.length, 82)
  const refused = [...fetchList, ...Array.from({ length: 64 }, (_, i) => 6000 + i)]
  for (const port of refused) {
    bad(`https://data.example.org:${port}/a.csv`, /^Port \d+ is used by other services/)
    assert.ok(isRestrictedPort(port), String(port))
  }
  // Every spelling that names the same port, a redirect target included (it goes through the same check).
  bad('https://data.example.org:0025/a.csv', /^Port 25 /)
  bad('https://data.example.org:6666/x?a=b#c', /^Port 6666 /)
  bad('https://data.example.org:6063/a.csv', /^Port 6063 /)
  bad('http://127.0.0.1:6666/a.csv', /^Port 6666 /, { allowLoopbackHttp: true })
  for (const port of [80, 81, 443, 5999, 6064, 8000, 8008, 8080, 8081, 8443, 9000, 9443, 3000, 5432, 10079, 10081, 65535]) {
    good(`https://data.example.org:${port}/a.csv`)
    assert.ok(!isRestrictedPort(port), String(port))
  }
  good('https://data.example.org/a.csv')
  good('https://data.example.org:443/a.csv') // the default port is dropped by the URL parser
  good('https://data.example.org:80/a.csv') // https on port 80 is odd but not a restricted port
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
