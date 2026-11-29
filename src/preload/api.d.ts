import type { AppEvent, BookroomApi } from '../shared/api'

declare global {
  interface Window {
    bookroom: BookroomApi & { events: { on(listener: (event: AppEvent) => void): () => void } }
  }
}

export {}
