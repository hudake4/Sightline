/// <reference types="vite/client" />
import type { SightlineApi } from '../../shared/types'

declare global {
  interface Window {
    sightline: SightlineApi
  }
}
