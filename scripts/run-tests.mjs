// Runs every Node-only test script (test-*.mts, smoke-*.mts, hostile-calc.mts),
// keeps going after a failure, and exits non-zero if any of them failed.
//
// Deliberately not run here:
//   smoke-packaged.mjs   needs a packaged Windows build and Electron
//   make-*.mts / .mjs    generate sample data or the icon, they assert nothing
//   capture-*.cjs        drive Electron to take screenshots
//
// Usage: npm test [-- <substring> ...]   (only run scripts whose name contains a substring)
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
const filters = process.argv.slice(2)

const isTest = (f) => /^(test-|smoke-).+\.mts$/.test(f) || f === 'hostile-calc.mts'
const tests = readdirSync(dir)
  .filter(isTest)
  .filter((f) => filters.length === 0 || filters.some((s) => f.includes(s)))
  .sort()

if (tests.length === 0) {
  console.error('No test scripts matched.')
  process.exit(1)
}

const TIMEOUT_MS = 5 * 60 * 1000

function run(file) {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', `scripts/${file}`], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    const timer = setTimeout(() => {
      output += `\n[run-tests] timed out after ${TIMEOUT_MS / 1000}s\n`
      child.kill()
    }, TIMEOUT_MS)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ file, ok: false, output: output + String(e), ms: Date.now() - started })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ file, ok: code === 0, output: output + (code === 0 ? '' : `\n[exit ${code ?? signal}]`), ms: Date.now() - started })
    })
  })
}

const results = []
for (const file of tests) {
  const r = await run(file)
  results.push(r)
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${file}  (${(r.ms / 1000).toFixed(1)}s)`)
  if (!r.ok) {
    // GitHub Actions folds a group, so a failure's output is easy to find without drowning the log.
    const grouped = process.env.GITHUB_ACTIONS === 'true'
    if (grouped) console.log(`::group::${file} output`)
    console.log(r.output.trimEnd().split('\n').map((l) => `    ${l}`).join('\n'))
    if (grouped) console.log('::endgroup::')
  }
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} test scripts passed.`)
if (failed.length > 0) {
  console.log(`Failed: ${failed.map((r) => r.file).join(', ')}`)
  process.exit(1)
}
