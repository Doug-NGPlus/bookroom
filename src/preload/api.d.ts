import type { BookroomApi } from '../shared/api'

declare global {
  interface Window {
    bookroom: BookroomApi
  }
}

export {}
