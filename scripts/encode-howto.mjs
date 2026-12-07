// Dev tool: encodes the frames written by scripts/record-howto.cjs into an H.264 MP4.
// Usage: node scripts/encode-howto.mjs <frames-dir> <out.mp4>
// Needs ffmpeg with libx264: put it on PATH or set SIGHTLINE_FFMPEG to its full path. It is not a project
// dependency; the MP4 is built once and committed (see docs/media/).
import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [framesArg, outArg] = process.argv.slice(2)
if (!framesArg || !outArg) {
  console.error('Usage: node scripts/encode-howto.mjs <frames-dir> <out.mp4>')
  process.exit(2)
}
const frames = resolve(framesArg)
const out = resolve(outArg)
const list = join(frames, 'frames.txt')
if (!existsSync(list)) {
  console.error(`No frames.txt in ${frames}; run scripts/record-howto.cjs first.`)
  process.exit(2)
}
const ffmpeg = process.env.SIGHTLINE_FFMPEG || 'ffmpeg'
const args = [
  '-y', '-hide_banner', '-loglevel', 'error', '-stats',
  '-f', 'concat', '-safe', '0', '-i', list,
  // The list has real timings (a cut in the tour is a gap); resample to a steady 30 fps.
  '-vf', 'fps=30,scale=1440:900:flags=lanczos,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-movflags', '+faststart',
  out
]
const res = spawnSync(ffmpeg, args, { stdio: 'inherit' })
if (res.status !== 0) {
  console.error('ffmpeg failed', res.error ?? '')
  process.exit(res.status ?? 1)
}
console.log(`${out}: ${(statSync(out).size / 1048576).toFixed(1)} MB`)
