// Open data from a URL (#49): a big download must stream. Memory stays flat while ~160 MB arrives (it must not grow with the
// body: an earlier read loop kept every chunk reachable until the download ended, ~1 byte of RSS per byte received), and the
// file on disk is byte for byte what the server sent. The server runs in its own process so its memory is not counted.
// Only a server on 127.0.0.1 is ever contacted. node --experimental-strip-types scripts/test-open-url-memory.mts
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadUrl } from '../src/main/openUrl.ts'

const MB = 1024 * 1024
const BLOCK = Buffer.from('a,b\n' + '1,xxxxxxxxxxxxxxxxxxxxxxxxxxx\n'.repeat(2200)) // ~64 KB: the header line, then rows
const ROW_BLOCK = Buffer.from('1,xxxxxxxxxxxxxxxxxxxxxxxxxxx\n'.repeat(2200))
const BLOCKS = 2600 // ~160 MB in total
const SIZE = BLOCK.length + (BLOCKS - 1) * ROW_BLOCK.length

const root = await mkdtemp(join(tmpdir(), 'sl-open-url-mem-'))

// What the server must send, as a hash.
const expected = createHash('sha256')
expected.update(BLOCK)
for (let i = 1; i < BLOCKS; i++) expected.update(ROW_BLOCK)
const expectedHash = expected.digest('hex')

// The server: a finite body of BLOCKS pieces, with a Content-Length (/sized) or chunked (/chunked).
const serverCode = `
const http = require('node:http')
const row = Buffer.from('1,xxxxxxxxxxxxxxxxxxxxxxxxxxx\\n'.repeat(2200))
const first = Buffer.concat([Buffer.from('a,b\\n'), row])
http.createServer((req, res) => {
  const sized = req.url.startsWith('/sized')
  res.writeHead(200, { 'Content-Type': 'text/csv', ...(sized ? { 'Content-Length': String(${SIZE}) } : {}) })
  let i = 0
  const pump = () => {
    while (i < ${BLOCKS}) {
      if (!res.write(i++ === 0 ? first : row)) return void res.once('drain', pump)
    }
    res.end()
  }
  pump()
}).listen(0, '127.0.0.1', function () { console.log(this.address().port) })
`
const child = spawn(process.execPath, ['-e', serverCode], { stdio: ['ignore', 'pipe', 'inherit'] })
const port = await new Promise<number>((resolve, reject) => {
  child.once('error', reject)
  child.stdout.once('data', (d: Buffer) => resolve(Number(String(d).trim())))
})

const hashOf = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
  })

let failure: unknown
try {
  for (const kind of ['sized', 'chunked'] as const) {
    const dir = await mkdtemp(join(root, `${kind}-`))
    // Warm up and settle the heap, then measure the growth of the process while the body streams in.
    globalThis.gc?.()
    await new Promise((r) => setTimeout(r, 200))
    const before = process.memoryUsage().rss
    let peak = before
    const sampler = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss)
    }, 10)
    let got
    try {
      got = await downloadUrl(`http://127.0.0.1:${port}/${kind}.csv`, dir, { allowLoopbackHttp: true })
    } finally {
      clearInterval(sampler)
    }
    peak = Math.max(peak, process.memoryUsage().rss)
    const growth = peak - before
    assert.equal(got.bytes, SIZE, `${kind}: every byte was received`)
    assert.equal((await stat(got.file)).size, SIZE, `${kind}: the file has every byte`)
    assert.equal(await hashOf(got.file), expectedHash, `${kind}: the file is byte for byte what the server sent`)
    assert.ok(growth < SIZE / 3, `${kind}: memory must not grow with the body: RSS grew ${Math.round(growth / MB)} MB while ${Math.round(SIZE / MB)} MB arrived (limit ${Math.round(SIZE / 3 / MB)} MB)`)
    console.log('ok  ', `${kind}: ${Math.round(SIZE / MB)} MB streamed, identical on disk, peak RSS grew ${Math.round(growth / MB)} MB (limit ${Math.round(SIZE / 3 / MB)} MB)`)
    await rm(dir, { recursive: true, force: true })
  }
} catch (e) {
  failure = e
} finally {
  child.kill()
  await rm(root, { recursive: true, force: true })
}
if (failure) {
  console.error('\nFAILED:', failure instanceof Error ? failure.message : String(failure))
  process.exit(1)
}
console.log('\nall download-memory checks passed')
process.exit(0)
