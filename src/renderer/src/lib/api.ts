import type { BookroomApi } from '@shared/api'

export const api: BookroomApi = window.bookroom

/** Strip Electron's "Error invoking remote method …: Error:" wrapper. */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, '').trim()
  return cleaned || fallback
}
