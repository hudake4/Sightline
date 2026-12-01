// Generates the app icon (build/icon.png and build/icon.ico) with no dependencies:
// a dark rounded square holding three bars and a trend line in the app's accent blue.
// Run with: node scripts/make-icon.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'build')
mkdirSync(outDir, { recursive: true })

const BG = [13, 13, 13]
const EDGE = [42, 120, 214]
const BAR = [42, 120, 214]
const LINE = [240, 239, 236]

const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}
const distToSegment = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Colour at (x, y) in a unit square, or null outside the icon. */
function sample(x, y) {
  if (!inRoundRect(x, y, 0.03, 0.03, 0.97, 0.97, 0.2)) return null
  if (!inRoundRect(x, y, 0.07, 0.07, 0.93, 0.93, 0.16)) return EDGE
  const bars = [[0.2, 0.5], [0.4, 0.38], [0.6, 0.55], [0.8, 0.26]]
  const tops = [0.58, 0.46, 0.64, 0.3]
  for (let i = 0; i < bars.length; i++) {
    const cx = bars[i][0]
    if (x >= cx - 0.065 && x <= cx + 0.065 && y >= tops[i] && y <= 0.8) return BAR
  }
  // trend line through the bar tops
  const pts = [[0.2, 0.46], [0.4, 0.34], [0.6, 0.5], [0.8, 0.2]]
  for (let i = 0; i < pts.length - 1; i++) {
    if (distToSegment(x, y, ...pts[i], ...pts[i + 1]) <= 0.022) return LINE
  }
  for (const [px, py] of pts) if (Math.hypot(x - px, y - py) <= 0.04) return LINE
  return BG
}

/** RGBA pixels at the given size, 4x4 supersampled for smooth edges. */
function render(size) {
  const px = Buffer.alloc(size * size * 4)
  const n = 4
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const c = sample((i + (sx + 0.5) / n) / size, (j + (sy + 0.5) / n) / size)
          if (c) { r += c[0]; g += c[1]; b += c[2]; a++ }
        }
      }
      const o = (j * size + i) * 4
      if (a) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a }
      px[o + 3] = Math.round((a / (n * n)) * 255)
    }
  }
  return px
}

const crcTable = Array.from({ length: 256 }, (_, k) => {
  let c = k
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function png(size) {
  const px = render(size)
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

// ICO container with PNG-compressed entries (Vista+).
const sizes = [16, 24, 32, 48, 64, 128, 256]
const images = sizes.map(png)
const header = Buffer.alloc(6)
header.writeUInt16LE(1, 2) // type: icon
header.writeUInt16LE(sizes.length, 4)
let offset = 6 + 16 * sizes.length
const dir = sizes.map((s, i) => {
  const e = Buffer.alloc(16)
  e[0] = s === 256 ? 0 : s
  e[1] = s === 256 ? 0 : s
  e.writeUInt16LE(1, 4) // planes
  e.writeUInt16LE(32, 6) // bits per pixel
  e.writeUInt32LE(images[i].length, 8)
  e.writeUInt32LE(offset, 12)
  offset += images[i].length
  return e
})
writeFileSync(join(outDir, 'icon.ico'), Buffer.concat([header, ...dir, ...images]))
writeFileSync(join(outDir, 'icon.png'), png(512))
console.log(`wrote ${join(outDir, 'icon.ico')} and icon.png`)
