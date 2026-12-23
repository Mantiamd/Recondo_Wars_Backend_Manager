/// <reference types="vite/client" />
import type { RwbmApi } from '../shared/api'

declare global {
  interface Window {
    rwbm: RwbmApi
  }
}

export {}
