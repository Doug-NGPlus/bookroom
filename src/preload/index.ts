import { contextBridge, ipcRenderer } from 'electron'
import { API_SHAPE, channel, EVENT_CHANNEL, type AppEvent, type BookroomApi } from '@shared/api'

/** Build `window.bookroom` from the API shape: one invoke per method, nothing else exposed. */
const api = Object.fromEntries(
  Object.entries(API_SHAPE).map(([group, methods]) => [
    group,
    Object.fromEntries(
      (methods as string[]).map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(channel(group, method), ...args)])
    )
  ])
) as unknown as BookroomApi

/** Main → renderer notifications (e.g. recommendations refreshed). */
const events = {
  on(listener: (event: AppEvent) => void): () => void {
    const handler = (_: unknown, event: AppEvent) => listener(event)
    ipcRenderer.on(EVENT_CHANNEL, handler)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, handler)
  }
}

contextBridge.exposeInMainWorld('bookroom', { ...api, events })
