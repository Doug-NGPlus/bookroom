import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, nativeImage, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron'
import { API_SHAPE, channel, EVENT_CHANNEL, type BookroomApi } from '@shared/api'
import type { LookupBook } from '@shared/types'
import { LibraryDb } from './db'
import { CoverService, type DecodedImage } from './covers'
import { CachedHttp } from './http'
import { SafeKeyStore } from './keys'
import { LookupService, type FetchLike } from './lookup'
import { RecommendationService } from './recs/service'

const isDev = !app.isPackaged && Boolean(process.env.ELECTRON_RENDERER_URL)

// Tests and portable setups can keep data in a chosen folder.
if (process.env.BOOKROOM_USER_DATA) app.setPath('userData', process.env.BOOKROOM_USER_DATA)

const COVER_SCHEME = 'bookroom-cover'
const COVER_HOSTS = ['covers.openlibrary.org', 'books.google.com', 'books.googleusercontent.com', 'archive.org']
const COVER_TTL = 90 * 24 * 3600_000
const MISSING_COVER_TTL = 3 * 24 * 3600_000

protocol.registerSchemesAsPrivileged([
  { scheme: COVER_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

if (!app.requestSingleInstanceLock()) app.quit()

let db: LibraryDb
let lookup: LookupService
let recs: RecommendationService
let covers: CoverService
let mainWindow: BrowserWindow | null = null

function loadFixtures(): Record<string, LookupBook | null> | undefined {
  const path = process.env.BOOKROOM_LOOKUP_FIXTURES
  if (!path) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

function allowedCoverUrl(raw: string | null): URL | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || !COVER_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))) return null
    return url
  } catch {
    return null
  }
}

/** Serve cover images from SQLite, fetching and caching them on first view. */
async function serveCover(request: Request): Promise<Response> {
  const requested = new URL(request.url)
  // bookroom-cover://book/<id>/<thumb|large> — a library cover cached on disk.
  if (requested.hostname === 'book') {
    const [, id, size] = requested.pathname.split('/')
    if (size !== 'thumb' && size !== 'large') return new Response(null, { status: 400 })
    const bytes = covers.readFile(decodeURIComponent(id || ''), size)
    return bytes
      ? new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000, immutable' } })
      : new Response(null, { status: 404 })
  }
  const target = allowedCoverUrl(new URL(request.url).searchParams.get('u'))
  if (!target) return new Response(null, { status: 400 })
  const key = target.href
  const cached = db.getCover(key)
  const fresh = cached && Date.now() - cached.fetchedAt < (cached.bytes ? COVER_TTL : MISSING_COVER_TTL)
  if (cached?.bytes && (fresh || !net.isOnline())) {
    return new Response(Buffer.from(cached.bytes), {
      headers: { 'Content-Type': cached.mime || 'image/jpeg', 'Cache-Control': 'max-age=86400' }
    })
  }
  if (cached && fresh) return new Response(null, { status: 404 })
  try {
    const response = await net.fetch(key, { signal: AbortSignal.timeout(12_000) })
    const type = response.headers.get('content-type') || ''
    if (!response.ok || !type.startsWith('image/')) {
      if (response.status === 404 || response.ok) db.setCover(key, null, null)
      return new Response(null, { status: 404 })
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    // Google returns a tiny placeholder GIF for missing covers.
    if (bytes.byteLength < 1200 && type.includes('gif')) {
      db.setCover(key, null, null)
      return new Response(null, { status: 404 })
    }
    if (bytes.byteLength < 3_000_000) db.setCover(key, type, bytes)
    return new Response(Buffer.from(bytes), { headers: { 'Content-Type': type } })
  } catch {
    if (cached?.bytes) return new Response(Buffer.from(cached.bytes), { headers: { 'Content-Type': cached.mime || 'image/jpeg' } })
    return new Response(null, { status: 504 })
  }
}

function backupName(): string {
  return `bookroom-backup-${new Date().toISOString().slice(0, 10)}.json`
}

const api: BookroomApi = {
  library: {
    snapshot: async () => db.snapshot(),
    commit: async (books, locations) => afterChange(db.commit(books, locations)),
    place: async (book, point, choice) => afterChange(db.place(book, point, choice)),
    update: async (id, patch) => afterChange(db.update(id, patch)),
    remove: async (id) => {
      const token = db.remove(id)
      covers.discard(id)
      return token
    },
    undo: async (token) => {
      db.undo(token)
      for (const entry of token.entries) {
        if (!entry.before) covers.discard(entry.id)
        else if (entry.cover && entry.cover.status === 'ok' && !covers.restore(entry.id)) db.deleteCoverRow(entry.id)
      }
      covers.kick()
    }
  },
  shelves: {
    add: async (point) => db.addShelf(point),
    renameSection: async (from, to) => db.renameSection(from, to),
    renameShelf: async (point, to) => db.renameShelf(point, to),
    moveSection: async (section, delta) => db.moveSection(section, delta),
    moveShelf: async (point, delta) => db.moveShelf(point, delta),
    remove: async (point) => db.removeShelf(point)
  },
  lookup: {
    isbn: (isbn) => lookup.isbn(isbn),
    author: (name, page) => lookup.author(name, page),
    recommend: (books) => lookup.recommend(books)
  },
  recs: {
    state: async () => recs.state(),
    refresh: async () => {
      void recs.refresh()
    },
    hide: async (rec) => {
      recs.hide(rec)
      notify()
    },
    unhide: async (key) => {
      recs.unhide(key)
      notify()
    },
    setSourceEnabled: async (id, on) => {
      recs.setSourceEnabled(id, on)
      notify()
    },
    setKey: async (name, value) => {
      if (name !== 'nyt' && name !== 'anthropic') throw new Error('Unknown key.')
      recs.setKey(name, typeof value === 'string' ? value : null)
      notify()
    },
    bibliography: async (author) => recs.bibliography(String(author || '').slice(0, 200)),
    checklistSummaries: async (authors) => recs.checklistSummaries((Array.isArray(authors) ? authors : []).map((a) => String(a).slice(0, 200))),
    prefetchChecklists: async (authors) => {
      if (process.env.BOOKROOM_OFFLINE === '1') return
      recs.prefetchBibliographies((Array.isArray(authors) ? authors : []).map((a) => String(a).slice(0, 200)), () =>
        mainWindow?.webContents.send(EVENT_CHANNEL, { type: 'checklists-updated', progress: recs.prefetchProgress })
      )
    }
  },
  covers: {
    status: async () => covers.status(),
    findMissing: async () => covers.start(),
    choices: async (bookId) => {
      const book = db.getBook(String(bookId))
      return book ? covers.choices(book) : []
    },
    useUrl: async (bookId, url) => {
      const book = db.getBook(String(bookId))
      if (!book) throw new Error('That book is no longer in your library.')
      await covers.useUrl(book, String(url))
      notifyCovers()
    },
    usePhoto: async (bookId) => {
      const book = db.getBook(String(bookId))
      if (!book) throw new Error('That book is no longer in your library.')
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: `Choose a photo for “${book.title}”`,
        properties: ['openFile'],
        filters: [{ name: 'Pictures', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }]
      })
      if (result.canceled || !result.filePaths[0]) return false
      covers.usePhoto(book, result.filePaths[0])
      notifyCovers()
      return true
    },
    reset: async (bookId) => {
      covers.reset(String(bookId))
      covers.kick(500)
      notifyCovers()
    }
  },
  files: {
    exportBackup: async () => {
      const result = await dialog.showSaveDialog(mainWindow!, {
        title: 'Save a Bookroom backup',
        defaultPath: join(app.getPath('documents'), backupName()),
        filters: [{ name: 'Bookroom backup', extensions: ['json'] }]
      })
      if (result.canceled || !result.filePath) return { saved: false }
      const backup = db.exportBackup()
      writeFileSync(result.filePath, JSON.stringify(backup, null, 2), 'utf8')
      return { saved: true, path: result.filePath, count: backup.books.length }
    },
    open: async (kind) => {
      const result = await dialog.showOpenDialog(mainWindow!, {
        title: kind === 'goodreads' ? 'Choose your Goodreads export' : 'Choose a Bookroom backup',
        properties: ['openFile'],
        filters:
          kind === 'goodreads'
            ? [{ name: 'Goodreads CSV', extensions: ['csv'] }]
            : [{ name: 'Bookroom backup', extensions: ['json', 'txt'] }]
      })
      const path = result.filePaths[0]
      if (result.canceled || !path) return null
      if (statSync(path).size > 80 * 1024 * 1024) throw new Error('That file is too large to be a library export.')
      return { name: basename(path), text: readFileSync(path, 'utf8') }
    }
  },
  settings: {
    get: async <T>(key: string) => db.getSetting<T>(key),
    set: async (key, value) => db.setSetting(key, value)
  },
  app: {
    info: async () => ({
      version: app.getVersion(),
      dataPath: app.getPath('userData'),
      dbPath: join(app.getPath('userData'), 'bookroom.db'),
      platform: process.platform
    }),
    openDataFolder: async () => {
      await shell.openPath(app.getPath('userData'))
    },
    openExternal: async (url) => {
      if (/^https:\/\//i.test(url)) await shell.openExternal(url)
    },
    toggleFullScreen: async () => {
      if (!mainWindow) return false
      mainWindow.setFullScreen(!mainWindow.isFullScreen())
      return mainWindow.isFullScreen()
    }
  }
}

/** Library writes may need new covers: look for them shortly after. */
function afterChange<T>(result: T): T {
  covers.kick()
  return result
}

function notifyCovers(): void {
  mainWindow?.webContents.send(EVENT_CHANNEL, { type: 'covers-progress', progress: covers.status() })
}

function decodeImage(bytes: Buffer): DecodedImage | null {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  return {
    width,
    height,
    jpeg: (max, quality) => (width > max ? image.resize({ width: max, quality: 'best' }) : image).toJPEG(quality)
  }
}

function notify(): void {
  mainWindow?.webContents.send(EVENT_CHANNEL, { type: 'recs-updated' })
}

function trustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  if (isDev) return url.startsWith(process.env.ELECTRON_RENDERER_URL!)
  return url.startsWith('file://')
}

function registerIpc(): void {
  for (const [group, methods] of Object.entries(API_SHAPE)) {
    for (const method of methods as string[]) {
      const impl = (api as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>)[group][method]
      ipcMain.handle(channel(group, method), async (event, ...args) => {
        if (!trustedSender(event)) throw new Error('Blocked request from an untrusted page.')
        return impl(...args)
      })
    }
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    show: false,
    title: 'Bookroom',
    backgroundColor: '#f7f5ee',
    autoHideMenuBar: true,
    // Packaged builds use the icon embedded in the .exe.
    icon: app.isPackaged ? undefined : join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })
  mainWindow.setMenuBarVisibility(false)
  mainWindow.once('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(process.env.ELECTRON_RENDERER_URL!) : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
      if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    }
  })
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key === 'I'))) {
      mainWindow?.webContents.toggleDevTools()
    }
  })

  if (isDev) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL!)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.whenReady().then(() => {
  db = new LibraryDb(join(app.getPath('userData'), 'bookroom.db'))
  lookup = new LookupService({
    fetch: net.fetch as unknown as FetchLike,
    cache: db,
    fixtures: loadFixtures(),
    offline: process.env.BOOKROOM_OFFLINE === '1'
  })

  // Bookroom needs no browser permissions (camera, mic, notifications, geolocation…).
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  const http = new CachedHttp({ fetch: net.fetch as unknown as FetchLike, cache: db, offline: process.env.BOOKROOM_OFFLINE === '1' })
  recs = new RecommendationService(db, http, new SafeKeyStore(db), notify)
  covers = new CoverService({
    db,
    dir: join(app.getPath('userData'), 'covers'),
    fetch: (url, init) => net.fetch(url, init),
    decode: decodeImage,
    emit: (progress) => mainWindow?.webContents.send(EVENT_CHANNEL, { type: 'covers-progress', progress }),
    isOnline: () => process.env.BOOKROOM_OFFLINE !== '1' && net.isOnline()
  })
  if (process.env.BOOKROOM_OFFLINE !== '1') covers.kick(8000)
  // Refresh suggestions in the background when they are more than a day old.
  if (!process.env.BOOKROOM_LOOKUP_FIXTURES) {
    setTimeout(() => recs.isStale() && void recs.refresh(), 20_000)
    setInterval(() => recs.isStale() && void recs.refresh(), 3 * 3600_000)
  }

  protocol.handle(COVER_SCHEME, serveCover)
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  try {
    db?.close()
  } catch {
    /* already closed */
  }
})
