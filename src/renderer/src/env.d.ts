/// <reference types="vite/client" />
import type { SightlineApi } from '../../shared/types'

declare global {
  /** The app's version, from package.json (injected by electron.vite.config.ts). */
  const __APP_VERSION__: string

  interface Window {
    sightline: SightlineApi
  }
}
