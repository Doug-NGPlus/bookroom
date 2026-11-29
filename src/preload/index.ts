import { contextBridge, ipcRenderer } from 'electron'
import { API_SHAPE, channel, type BookroomApi } from '@shared/api'

/** Build `window.bookroom` from the API shape: one invoke per method, nothing else exposed. */
const api = Object.fromEntries(
  Object.entries(API_SHAPE).map(([group, methods]) => [
    group,
    Object.fromEntries(
      (methods as string[]).map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(channel(group, method), ...args)])
    )
  ])
) as unknown as BookroomApi

contextBridge.exposeInMainWorld('bookroom', api)
