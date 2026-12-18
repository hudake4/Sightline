// A stand-in for the `window.sightline` bridge that the preload script exposes, for tests that render components.
// Every method is a Vitest mock that resolves to a harmless empty value; a test replaces the ones it cares about:
//
//   const api = installSightline({ profile: vi.fn().mockResolvedValue(profile) })
//   ...
//   expect(api.cancelQueries).toHaveBeenCalledWith('chart')
import { vi, type Mock } from 'vitest'
import type { SightlineApi } from '../../../shared/types'

export type MockSightline = { [K in keyof SightlineApi]: Mock<SightlineApi[K]> }

const exportSaved = { status: 'saved', file: 'C:\\out\\file', rows: 0, notes: [] } as const

/** Fresh mocks for the whole bridge. */
export function makeSightline(overrides: Partial<MockSightline> = {}): MockSightline {
  const api: MockSightline = {
    openDialog: vi.fn().mockResolvedValue({ datasets: [], errors: [] }),
    launchPaths: vi.fn().mockResolvedValue([]),
    openPaths: vi.fn().mockResolvedValue({ datasets: [], errors: [] }),
    openUrl: vi.fn().mockResolvedValue({ datasets: [], errors: [] }),
    dbTables: vi.fn().mockResolvedValue({ ok: true, tables: [] }),
    dbOpen: vi.fn().mockResolvedValue({ datasets: [], errors: [] }),
    dbSession: vi.fn().mockResolvedValue(false),
    dbPickFile: vi.fn().mockResolvedValue(null),
    openSheets: vi.fn().mockResolvedValue({ datasets: [], errors: [] }),
    pathForFile: vi.fn().mockReturnValue(''),
    profile: vi.fn().mockResolvedValue({ rowCount: 0, duplicateRows: 0, columns: [] }),
    chart: vi.fn().mockResolvedValue({ rows: [], truncated: false, matched: 0 }),
    cancelQueries: vi.fn(),
    distinctValues: vi.fn().mockResolvedValue([]),
    insights: vi.fn().mockResolvedValue({ insights: [], notes: [], rows: 0, columns: 0, ms: 0 }),
    drivers: vi.fn().mockResolvedValue([]),
    preview: vi.fn().mockResolvedValue([]),
    dataPage: vi.fn().mockResolvedValue({ rows: [], total: 0, offset: 0, limit: 100, sort: null, search: '' }),
    exportPdf: vi.fn().mockResolvedValue(null),
    exportDashboard: vi.fn().mockResolvedValue({ status: 'canceled' }),
    closeDataset: vi.fn().mockResolvedValue(undefined),
    workspaceOpen: vi.fn().mockResolvedValue({}),
    workspaceStartup: vi.fn().mockResolvedValue({}),
    workspaceSave: vi.fn().mockResolvedValue({}),
    sessionSave: vi.fn().mockResolvedValue(undefined),
    locateFile: vi.fn().mockResolvedValue(null),
    checkCalculatedField: vi.fn().mockResolvedValue({ ok: false, error: 'not available in this test', target: 'expression' }),
    setCalculatedFields: vi.fn().mockResolvedValue({ ok: false, error: 'not available in this test', field: '' }),
    previewCleaning: vi.fn().mockResolvedValue({ ok: false, error: 'not available in this test' }),
    setCleaningSteps: vi.fn().mockResolvedValue({ ok: false, error: 'not available in this test' }),
    joinPreview: vi.fn().mockResolvedValue({ columns: [], rows: [], matched: 0, leftRows: 0, rightRows: 0 }),
    createJoin: vi.fn().mockRejectedValue(new Error('not available in this test')),
    runSql: vi.fn().mockResolvedValue({ ok: false, error: 'not available in this test' }),
    saveSql: vi.fn().mockRejectedValue(new Error('not available in this test')),
    exportSql: vi.fn().mockResolvedValue(exportSaved),
    exportTable: vi.fn().mockResolvedValue(exportSaved),
    exportDataset: vi.fn().mockResolvedValue(exportSaved),
    updateState: vi.fn().mockResolvedValue({ status: 'idle' }),
    onUpdateState: vi.fn().mockReturnValue(() => undefined),
    installUpdate: vi.fn().mockResolvedValue(true),
    openReleasePage: vi.fn().mockResolvedValue(true),
    onImportProgress: vi.fn().mockReturnValue(() => undefined),
    cancelImport: vi.fn(),
    refreshDataset: vi.fn().mockResolvedValue({ ok: false, canceled: false, error: 'not available in this test' })
  } as unknown as MockSightline
  return Object.assign(api, overrides)
}

/** Installs fresh mocks as `window.sightline` and returns them. */
export function installSightline(overrides: Partial<MockSightline> = {}): MockSightline {
  const api = makeSightline(overrides)
  ;(window as unknown as { sightline: SightlineApi }).sightline = api as unknown as SightlineApi
  return api
}
