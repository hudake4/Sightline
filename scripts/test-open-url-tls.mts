// Open data from a URL (#49): a server whose certificate cannot be verified is refused with one clear sentence.
// The certificate is generated here (ECDSA P-256, built with node:crypto only), so no key file is committed and no openssl is needed.
// node --experimental-strip-types scripts/test-open-url-tls.mts
import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { generateKeyPairSync, sign, X509Certificate, type KeyObject } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { networkMessage, openUrlDataset, UrlImportError } from '../src/main/openUrl.ts'

const ok = (label: string): void => console.log('ok  ', label)
const CERT_MESSAGE = "The server's certificate could not be verified, so the connection was refused."

const root = await mkdtemp(join(tmpdir(), 'sl-open-url-tls-'))
const scratch = join(root, 'tmp')
await mkdir(scratch)
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = scratch

try {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const cert = selfSignedPem(privateKey, publicKey)
  assert.equal(new X509Certificate(cert).subject, 'CN=localhost', 'the generated certificate parses')
  const server = createServer({ key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert }, (_req, res) => res.end('a,b\n1,2\n'))
  server.on('tlsClientError', () => undefined)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    // The test policy lets a loopback https server stand in for a real one; the certificate check itself is the production one.
    const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/data.csv`
    const error = await openUrlDataset(url, { allowLoopbackHttp: true }).then(
      () => undefined,
      (e: unknown) => e
    )
    assert.ok(error instanceof UrlImportError, `a UrlImportError, got ${String(error)}`)
    assert.equal(error.message, CERT_MESSAGE)
    assert.deepEqual(await readdir(scratch), [], 'no temp folder left')
    ok(`a self-signed https server is refused: "${error.message}"`)
  } finally {
    await new Promise((r) => server.close(r))
  }

  // The other failures need a certificate authority that a test cannot install: they are checked by the error code node reports.
  const codes = [
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'CERT_HAS_EXPIRED',
    'CERT_NOT_YET_VALID',
    'CERT_REVOKED',
    'ERR_TLS_CERT_ALTNAME_INVALID',
    'ERR_SSL_CERTIFICATE_VERIFY_FAILED'
  ]
  for (const code of codes) assert.equal(networkMessage(Object.assign(new Error('x'), { code }), 'example.com'), CERT_MESSAGE, code)
  assert.equal(networkMessage(Object.assign(new Error('x'), { cause: { code: 'CERT_HAS_EXPIRED' } }), 'example.com'), CERT_MESSAGE, 'the code may sit on error.cause')
  assert.equal(networkMessage(Object.assign(new Error("Hostname/IP does not match certificate's altnames"), { code: 'ERR_X' }), 'example.com'), CERT_MESSAGE, 'by message')
  ok(`${codes.length} certificate failure codes (expired, not yet valid, revoked, untrusted root, missing issuer, wrong name, self-signed) all read "${CERT_MESSAGE}"`)

  // Everything else keeps its own sentence.
  assert.equal(networkMessage(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), 'example.com'), 'example.com refused the connection.')
  assert.match(networkMessage(Object.assign(new Error('x'), { code: 'ENOTFOUND' }), 'example.com'), /Could not find example\.com/)
  assert.equal(networkMessage(Object.assign(new Error('x'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }), 'example.com'), 'Could not make a secure connection to example.com.', 'a TLS failure that is not about the certificate')
  assert.equal(networkMessage(new Error('x'), 'example.com'), 'Could not connect to example.com.')
  ok('other failures (refused, not found, a non-certificate TLS failure, unknown) keep their own sentences')
} finally {
  await rm(root, { recursive: true, force: true })
}
console.log('\nall tls checks passed')
process.exit(0)

// --- a minimal self-signed X.509 certificate: CN=localhost, SAN localhost + 127.0.0.1, ECDSA with SHA-256 ----------------------------
function selfSignedPem(privateKey: KeyObject, publicKey: KeyObject): string {
  const len = (n: number): Buffer => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]))
  const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
    const body = Buffer.concat(parts)
    return Buffer.concat([Buffer.from([tag]), len(body.length), body])
  }
  const oid = (text: string): Buffer => {
    const n = text.split('.').map(Number)
    const out: number[] = [n[0] * 40 + n[1]]
    for (const v of n.slice(2)) {
      const bytes = [v & 127]
      for (let x = v >> 7; x > 0; x >>= 7) bytes.unshift((x & 127) | 128)
      out.push(...bytes)
    }
    return tlv(0x06, Buffer.from(out))
  }
  const name = tlv(0x30, tlv(0x31, tlv(0x30, oid('2.5.4.3'), tlv(0x0c, Buffer.from('localhost')))))
  const utc = (d: Date): Buffer => tlv(0x17, Buffer.from(d.toISOString().replace(/^\d\d(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d).*$/, '$1$2$3$4$5$6Z')))
  const sigAlg = tlv(0x30, oid('1.2.840.10045.4.3.2')) // ecdsa-with-SHA256
  const san = tlv(0x30, oid('2.5.29.17'), tlv(0x04, tlv(0x30, tlv(0x82, Buffer.from('localhost')), tlv(0x87, Buffer.from([127, 0, 0, 1])))))
  const tbs = tlv(
    0x30,
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.from([1])),
    sigAlg,
    name,
    tlv(0x30, utc(new Date(Date.now() - 3600_000)), utc(new Date(Date.now() + 24 * 3600_000))),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, tlv(0x30, san))
  )
  const signature = sign('sha256', tbs, { key: privateKey, dsaEncoding: 'der' })
  const der = tlv(0x30, tbs, sigAlg, tlv(0x03, Buffer.from([0]), signature))
  return `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`
}
