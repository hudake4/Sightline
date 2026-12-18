// What the installer registers with Windows (REQ-IMP-004), checked from the build configuration so a change cannot slip by.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '../..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  build: {
    fileAssociations?: { ext: string; name: string; role?: string; icon?: string }[]
    win?: { target: { target: string; arch: string[] }[]; fileAssociations?: unknown }
    nsis?: Record<string, unknown>
    portable?: Record<string, unknown>
  }
}

describe('file associations (REQ-IMP-004)', () => {
  const exts = (pkg.build.fileAssociations ?? []).map((a) => a.ext)

  it('registers the seven data types, and only those', () => {
    expect([...exts].sort()).toEqual(['csv', 'jsonl', 'ndjson', 'parquet', 'tsv', 'xlsm', 'xlsx'])
  })

  it('does not register .sightline workspace files', () => {
    expect(exts).not.toContain('sightline')
    expect((pkg.build.fileAssociations ?? []).map((a) => a.name.toLowerCase().split('.').pop())).not.toContain('sightline')
  })

  it('gives each type its own name and an icon, so Windows does not merge them', () => {
    const list = pkg.build.fileAssociations ?? []
    expect(new Set(list.map((a) => a.name)).size).toBe(list.length)
    for (const a of list) {
      expect(a.icon).toBe('icon.ico')
      expect(a.role).toBe('Editor')
    }
  })

  it('every registered type is one the app opens when launched with it (the open dialog list in main/index.ts)', () => {
    const main = readFileSync(join(__dirname, 'index.ts'), 'utf8')
    const listed = /extensions: \[([^\]]+)\]/.exec(main)![1].match(/'([^']+)'/g)!.map((s) => s.slice(1, -1))
    for (const ext of exts) expect(listed, ext).toContain(ext)
  })

  it('has an installer target (which registers them) and a portable target (which does not)', () => {
    const targets = pkg.build.win!.target.map((t) => t.target)
    expect(targets).toEqual(expect.arrayContaining(['nsis', 'portable']))
    // Associations are written by the installer. The portable build has no section that could add its own.
    expect(Object.keys(pkg.build.portable ?? {})).toEqual(['artifactName'])
    expect(pkg.build.win!.fileAssociations).toBeUndefined()
  })

  it('does not take a single-instance lock, so each "Open with" starts a new window', () => {
    const sources = readdirSync(__dirname)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => readFileSync(join(__dirname, f), 'utf8'))
      .join('\n')
    expect(sources).not.toMatch(/requestSingleInstanceLock/)
  })
})
