/// <reference types="vite/client" />

import type { FilmFloraApi } from '@shared/ipc'

declare global {
  interface Window {
    filmflora: FilmFloraApi
  }
}

export {}
