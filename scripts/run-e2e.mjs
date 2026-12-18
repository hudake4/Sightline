// Runs scripts/e2e-smoke.cjs under Electron and turns its printed verdict into an exit code. The script prints
// `E2E-RESULT: PASS` or `E2E-RESULT: FAIL`; Electron's own exit code is not used because DuckDB's native teardown can
// end the process with a crash code (0xC0000409 on Windows) after a run in which every check passed.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE // set by some harnesses; Electron would then start as plain Node and have no app
const child = spawn(electron, [fileURLToPath(new URL('./e2e-smoke.cjs', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'inherit'] })
let out = ''
child.stdout.on('data', (d) => {
  process.stdout.write(d)
  out += d
})
child.on('exit', () => {
  const pass = /^E2E-RESULT: PASS$/m.test(out) && !/^FAIL /m.test(out)
  console.log(pass ? '\nEnd-to-end smoke test passed.' : '\nEnd-to-end smoke test FAILED.')
  process.exit(pass ? 0 : 1)
})
child.on('error', (e) => {
  console.error(`could not start Electron: ${e}`)
  process.exit(1)
})