// Code coverage across BOTH test suites, merged into one number.
//
//   npm run coverage            run everything, print the report, write coverage/summary.md
//   npm run coverage -- --check also fail if coverage fell below scripts/coverage-threshold.json
//
// Why a script: most of src/main is only reachable through DuckDB, so it is exercised by the Node scripts
// (scripts/test-*.mts etc.), not by Vitest. Vitest's own coverage would show those files as untested.
//   1. the Node scripts run under c8 (V8 coverage collected through NODE_V8_COVERAGE),
//   2. Vitest runs with its V8 coverage provider (which also lists files no test loads, at 0%),
//   3. a source line counts as covered if EITHER run executed it. The set of lines that count comes from Vitest's
//      report (statements found by parsing the source), so comments and braces do not pad the total.
//
// Output: coverage/summary.md (also appended to the GitHub Actions step summary), coverage/scripts and coverage/unit
// (raw Istanbul JSON), and a table on stdout.
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const check = process.argv.includes('--check')
const cov = resolve(root, 'coverage')

rmSync(cov, { recursive: true, force: true })
mkdirSync(cov, { recursive: true })

function run(label, args) {
  console.log(`\n=== ${label} ===`)
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' })
  if (r.status !== 0) console.error(`[coverage] ${label} exited with ${r.status ?? r.signal}`)
  return r.status ?? 1
}

const c8 = resolve(root, 'node_modules/c8/bin/c8.js')
const vitest = resolve(root, 'node_modules/vitest/vitest.mjs')

const scriptsCode = run('Node test scripts under c8', [
  c8,
  '--clean',
  '--temp-directory', resolve(cov, 'tmp'),
  '--reports-dir', resolve(cov, 'scripts'),
  '--reporter', 'json',
  '--include', 'src/**',
  '--exclude', 'src/**/*.test.*',
  process.execPath,
  'scripts/run-tests.mjs',
  '--scripts-only'
])
const unitCode = run('Vitest with coverage', [vitest, 'run', '--coverage'])

// ---------- merge ----------

const key = (p) => resolve(root, p).toLowerCase()
const rel = (p) => relative(root, p).split(sep).join('/')

/** Istanbul JSON -> Map(lowercased abs path -> { file, lines: Map(line -> hits) }) using statement start lines. */
function lineHits(jsonPath) {
  const out = new Map()
  if (!existsSync(jsonPath)) return out
  const data = JSON.parse(readFileSync(jsonPath, 'utf8'))
  for (const [file, f] of Object.entries(data)) {
    const lines = new Map()
    for (const [id, loc] of Object.entries(f.statementMap)) {
      const line = loc.start.line
      lines.set(line, Math.max(lines.get(line) ?? 0, f.s[id] ?? 0))
    }
    out.set(key(file), { file: resolve(root, f.path ?? file), lines })
  }
  return out
}

const unit = lineHits(resolve(cov, 'unit/coverage-final.json'))
const scripts = lineHits(resolve(cov, 'scripts/coverage-final.json'))

const files = []
for (const [k, u] of unit) {
  const s = scripts.get(k)
  let total = 0
  let covered = 0
  let coveredByScripts = 0
  for (const [line, hits] of u.lines) {
    total++
    const viaScripts = (s?.lines.get(line) ?? 0) > 0
    if (hits > 0 || viaScripts) covered++
    if (viaScripts && hits === 0) coveredByScripts++
  }
  files.push({ path: rel(u.file), total, covered, coveredByScripts })
}
files.sort((a, b) => a.path.localeCompare(b.path))

const pct = (c, t) => (t === 0 ? 100 : (100 * c) / t)
const fmt = (c, t) => `${pct(c, t).toFixed(1)}%`
const sum = (list) => list.reduce((a, f) => ({ total: a.total + f.total, covered: a.covered + f.covered }), { total: 0, covered: 0 })

/** Groups for the table: the directory a file lives in, with the renderer split into lib/components/other. */
function area(p) {
  if (p.startsWith('src/main/charts/')) return 'src/main/charts'
  if (p.startsWith('src/main/')) return 'src/main'
  if (p.startsWith('src/shared/geo/')) return 'src/shared/geo'
  if (p.startsWith('src/shared/charts/')) return 'src/shared/charts'
  if (p.startsWith('src/shared/')) return 'src/shared'
  if (p.startsWith('src/preload/')) return 'src/preload'
  if (p.startsWith('src/renderer/src/lib/charts/')) return 'src/renderer/lib/charts'
  if (p.startsWith('src/renderer/src/lib/')) return 'src/renderer/lib'
  if (p.startsWith('src/renderer/src/components/')) return 'src/renderer/components'
  return 'src/renderer (app, hooks, other)'
}

const areas = new Map()
for (const f of files) {
  const a = area(f.path)
  if (!areas.has(a)) areas.set(a, [])
  areas.get(a).push(f)
}

const all = sum(files)
const lines = []
lines.push('## Code coverage (Node scripts + Vitest, merged by line)', '')
lines.push(`**${fmt(all.covered, all.total)}** of ${all.total} source lines run by at least one test (${files.length} files).`, '')
lines.push('| Area | Files | Lines | Covered |', '|---|---:|---:|---:|')
for (const [a, list] of [...areas].sort((x, y) => x[0].localeCompare(y[0]))) {
  const s = sum(list)
  lines.push(`| ${a} | ${list.length} | ${s.total} | ${fmt(s.covered, s.total)} |`)
}
const untested = files.filter((f) => f.covered === 0 && f.total > 0)
lines.push('', `### Files no test runs at all (${untested.length})`, '')
lines.push(untested.length === 0 ? 'None.' : untested.map((f) => `- \`${f.path}\` (${f.total} lines)`).join('\n'))
const weakest = files.filter((f) => f.covered > 0 && f.total >= 20).sort((a, b) => pct(a.covered, a.total) - pct(b.covered, b.total)).slice(0, 15)
lines.push('', '### Lowest coverage among files that have some (at least 20 lines)', '')
lines.push('| File | Lines | Covered |', '|---|---:|---:|')
for (const f of weakest) lines.push(`| \`${f.path}\` | ${f.total} | ${fmt(f.covered, f.total)} |`)

const report = lines.join('\n') + '\n'
writeFileSync(resolve(cov, 'summary.md'), report)
writeFileSync(resolve(cov, 'files.json'), JSON.stringify(files, null, 2))
console.log('\n' + report)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)

// ---------- threshold ----------

let failed = scriptsCode !== 0 || unitCode !== 0
if (scriptsCode !== 0 || unitCode !== 0) console.error('[coverage] a test suite failed, so these numbers are incomplete.')

const thresholdFile = resolve(root, 'scripts/coverage-threshold.json')
if (check) {
  const t = JSON.parse(readFileSync(thresholdFile, 'utf8'))
  const actual = pct(all.covered, all.total)
  if (actual + 1e-9 < t.lines) {
    console.error(`[coverage] FAILED: ${actual.toFixed(2)}% of lines is below the ${t.lines}% threshold in scripts/coverage-threshold.json.`)
    failed = true
  } else {
    console.log(`[coverage] ${actual.toFixed(2)}% meets the ${t.lines}% threshold.`)
    if (actual - t.lines > 2) console.log('[coverage] Coverage is more than 2 points above the threshold: consider raising it in scripts/coverage-threshold.json.')
  }
  for (const [dir, min] of Object.entries(t.areas ?? {})) {
    const list = areas.get(dir)
    if (!list) continue
    const s = sum(list)
    if (pct(s.covered, s.total) + 1e-9 < min) {
      console.error(`[coverage] FAILED: ${dir} is at ${pct(s.covered, s.total).toFixed(2)}%, below its ${min}% threshold.`)
      failed = true
    }
  }
}
process.exit(failed ? 1 : 0)
