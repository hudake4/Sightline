// Runs both test suites and exits non-zero if either failed:
//   1. every Node-only test script (test-*.mts, smoke-*.mts, hostile-*.mts), one process each,
//      keeping going after a failure. These are the source of truth for anything that needs DuckDB.
//   2. Vitest (`vitest run`, config in vitest.config.mts) over src/**/*.test.{ts,tsx}: pure renderer lib and shared
//      code, plus React components in a DOM (happy-dom) environment.
//
// Deliberately not run here:
//   smoke-packaged.mjs   needs a packaged Windows build and Electron
//   make-*.mts / .mjs    generate sample data or the icon, they assert nothing
//   capture-*.cjs        drive Electron to take screenshots
//
// Coverage: `npm run coverage` (scripts/coverage.mjs) runs both suites under V8 coverage and merges the reports.
//
// Usage: npm test [-- <substring> ...]
//   Substrings filter both suites: a script runs when its file name contains one, and Vitest only runs test files
//   whose path contains one (e.g. `npm test -- dash` runs scripts/test-dash-layout.mts and dashLayout.test.ts).
//   Vitest alone: `npm run test:unit [-- <substring> ...]`.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
// `--scripts-only` skips Vitest. scripts/coverage.mjs uses it so the Node scripts can run under V8 coverage on their own.
const args = process.argv.slice(2)
const scriptsOnly = args.includes('--scripts-only')
const filters = args.filter((a) => a !== '--scripts-only')

const isTest = (f) => /^(test-|smoke-|hostile-).+\.mts$/.test(f)
const tests = readdirSync(dir)
  .filter(isTest)
  .filter((f) => filters.length === 0 || filters.some((s) => f.includes(s)))
  .sort()

// With a filter that matches no script, Vitest may still match a test file, so only Vitest decides then
// (it fails with "No test files found" when it matches nothing either).
if (tests.length === 0 && filters.length === 0) {
  console.error('No test scripts found.')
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
if (results.length > 0) console.log(`\n${results.length - failed.length}/${results.length} test scripts passed.`)
else console.log('\nNo test scripts matched.')
if (failed.length > 0) console.log(`Failed: ${failed.map((r) => r.file).join(', ')}`)

// Vitest runs after the scripts, in this process's terminal. Run through node (not npx or a .cmd shim) so it
// behaves the same on Windows and Linux. Filters are passed on as they are; when scripts matched, a filter that
// matches no Vitest file is fine (it was meant for a script).
if (!scriptsOnly) console.log('\nVitest (src/**/*.test.{ts,tsx})')
const vitestBin = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url))
const vitestCode = scriptsOnly ? 0 : await new Promise((resolve) => {
  const args = [vitestBin, 'run', ...(tests.length > 0 ? ['--passWithNoTests'] : []), ...filters]
  const child = spawn(process.execPath, args, { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit' })
  child.on('error', (e) => {
    console.error(`[run-tests] could not start Vitest: ${e}`)
    resolve(1)
  })
  child.on('close', (code) => resolve(code ?? 1))
})
if (vitestCode !== 0) console.log(`\nVitest failed (exit ${vitestCode}).`)

if (failed.length > 0 || vitestCode !== 0) {
  console.log(`\nFAILED: ${[...(failed.length > 0 ? [`${failed.length} test script(s)`] : []), ...(vitestCode !== 0 ? ['Vitest'] : [])].join(' and ')}.`)
  process.exit(1)
}
