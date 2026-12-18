// Runs before every Vitest file. Component tests (a `// @vitest-environment happy-dom` first line) get a clean DOM after
// each test; tests in the plain `node` environment have no document and skip all of it.
import { afterEach } from 'vitest'

if (typeof document !== 'undefined') {
  const { cleanup } = await import('@testing-library/react')
  afterEach(() => {
    cleanup()
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-theme')
    try {
      localStorage.clear()
    } catch {
      // storage can be unavailable
    }
  })

  // happy-dom has no layout engine; the app only needs these to exist.
  const g = globalThis as Record<string, unknown>
  g.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  g.IntersectionObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): [] {
      return []
    }
  }
  Element.prototype.scrollIntoView ??= function () {}
}
