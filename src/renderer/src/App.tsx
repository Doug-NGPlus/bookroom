import { useEffect, useRef, useState } from 'react'
import { displayIsbn } from '@shared/isbn'
import { BookArt } from './components/BookArt'
import { AddBookDialog, BookDetailDialog } from './components/BookDetail'
import { Icon, type IconName } from './components/Icon'
import { Filigree } from './components/Ornaments'
import { EmbossedLion, LionMedallion } from './decor'
import { CoversPage } from './pages/Covers'
import { DiscoverPage } from './pages/Discover'
import { LibraryPage } from './pages/Library'
import { ScanPage } from './pages/Scan'
import { SettingsPage } from './pages/Settings'
import { ShelvesPage } from './pages/Shelves'
import { TransferPage } from './pages/Transfer'
import { api } from './lib/api'
import { installGlobalScanner } from './scanner/globalScanner'
import { ScanQueueProvider, useScanQueue } from './scanner/scanQueue'
import { AppProvider, useApp, type Page } from './store'

const NAV: { id: Page; label: string; icon: IconName }[] = [
  { id: 'owned', label: 'My collection', icon: 'owned' },
  { id: 'covers', label: 'Covers', icon: 'covers' },
  { id: 'shelves', label: 'Shelves & sections', icon: 'shelves' },
  { id: 'wishlist', label: 'Wish list', icon: 'wishlist' },
  { id: 'all', label: 'All records', icon: 'all' },
  { id: 'discover', label: 'Discover', icon: 'discover' },
  { id: 'scan', label: 'Scan books', icon: 'scan' },
  { id: 'transfer', label: 'Import & backup', icon: 'transfer' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

function Sidebar() {
  const app = useApp()
  const q = useScanQueue()
  const review = q.items.filter((i) => ['conflict', 'needs-details', 'offline', 'retail', 'error'].includes(i.state)).length
  const counts: Partial<Record<Page, number>> = {
    owned: app.books.filter((b) => b.status === 'owned').length,
    wishlist: app.books.filter((b) => b.status === 'wishlist').length
  }
  return (
    <aside className="side">
      <div className="brand">
        <EmbossedLion size={108} />
        <span className="brand-name">Bookroom</span>
        <Filigree className="brand-filigree" />
      </div>
      <nav aria-label="Main navigation">
        {NAV.map((item) => (
          <button key={item.id} className="navbtn" aria-current={app.page === item.id ? 'page' : undefined} onClick={() => app.navigate(item.id)}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
            {item.id === 'scan' && review > 0 ? (
              <span className="navcount alert" title={`${review} to review`}>
                {review}
              </span>
            ) : counts[item.id] ? (
              <span className="navcount">{counts[item.id]}</span>
            ) : null}
          </button>
        ))}
      </nav>
      <div className={app.loadError ? 'sidefooter bad' : 'sidefooter'}>{app.loadError ? 'Storage needs attention' : 'Saved on this PC'}</div>
    </aside>
  )
}

function TopBar() {
  const app = useApp()
  const crumb = NAV.find((n) => n.id === app.page)?.label
  return (
    <div className="top">
      <span className="crumb">Personal library · {crumb}</span>
      <div className="top-actions">
        {app.activeShelf && app.page !== 'scan' && (
          <span className="activeshelf" title="Scans are saved to this shelf">
            <Icon name="pin" size={15} /> {app.activeShelf.section} · {app.activeShelf.shelf}
          </span>
        )}
        <button className="plain" onClick={() => app.setAddBookOpen(true)}>
          <Icon name="plus" size={16} /> Add a book
        </button>
        {app.page !== 'scan' && (
          <button className="btn scan-primary decor-medal-btn" onClick={() => app.navigate('scan')}>
            <LionMedallion size={36} />
            Scan books
          </button>
        )}
      </div>
    </div>
  )
}

/** Shows the result of a scan made while another screen is open. */
function ScanPopup() {
  const app = useApp()
  const q = useScanQueue()
  const [visibleId, setVisibleId] = useState<number | null>(null)
  const [rejectAt, setRejectAt] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    if (q.lastItemId === null || app.page === 'scan') return
    setVisibleId(q.lastItemId)
    setRejectAt(0)
  }, [q.lastItemId, q.items.find((i) => i.id === q.lastItemId)?.flash]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!q.rejection || app.page === 'scan') return
    setRejectAt(q.rejection.at)
    setVisibleId(null)
  }, [q.rejection]) // eslint-disable-line react-hooks/exhaustive-deps

  const item = q.items.find((i) => i.id === visibleId)
  const show = app.page !== 'scan' && Boolean(item || rejectAt)
  useEffect(() => {
    clearTimeout(timer.current)
    if (!show) return
    if (item && ['looking', 'conflict', 'needs-details', 'retail'].includes(item.state)) return
    timer.current = setTimeout(() => {
      setVisibleId(null)
      setRejectAt(0)
    }, 7000)
    return () => clearTimeout(timer.current)
  }, [show, item?.state]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!show) return null
  const close = () => {
    setVisibleId(null)
    setRejectAt(0)
  }
  if (!item) {
    return (
      <div className="scanpop bad" role="alert">
        <div className="scanpop-body">
          <strong>Couldn’t use that barcode</strong>
          <span>{q.rejection?.message}</span>
        </div>
        <button className="close" aria-label="Dismiss" onClick={close}>
          <Icon name="close" size={16} />
        </button>
      </div>
    )
  }
  const saved = item.savedId ? app.books.find((b) => b.id === item.savedId) : undefined
  return (
    <div className={`scanpop state-${item.state}`} role="status">
      <BookArt book={saved ?? item.book ?? { title: '', author: '' }} size="sm" />
      <div className="scanpop-body">
        <strong>{item.book?.title || (item.isbn ? `ISBN ${displayIsbn(item.isbn)}` : `UPC ${item.upc}`)}</strong>
        <span>{item.message}</span>
        <div className="actionrow">
          {(item.state === 'saved' || item.state === 'already') && (
            <button className="minor" onClick={() => void q.changeStatus(item.id, item.status === 'owned' ? 'wishlist' : 'owned')}>
              {item.status === 'owned' ? 'Move to wish list' : 'I own this'}
            </button>
          )}
          {item.undo && (
            <button className="minor" onClick={() => void q.undo(item.id)}>
              Undo
            </button>
          )}
          <button
            className="minor"
            onClick={() => {
              close()
              app.navigate('scan')
            }}
          >
            Open scan queue
          </button>
        </div>
      </div>
      <button className="close" aria-label="Dismiss" onClick={close}>
        <Icon name="close" size={16} />
      </button>
    </div>
  )
}

function Toasts() {
  const { toasts, dismissToast } = useApp()
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={t.tone === 'error' ? 'toast error' : 'toast'}>
          <span>{t.message}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run()
                dismissToast(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="toast-x" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

function GlobalScanner() {
  const { scanner } = useApp()
  const q = useScanQueue()
  const enqueue = useRef(q.enqueue)
  useEffect(() => {
    enqueue.current = q.enqueue
  }, [q.enqueue])
  useEffect(() => installGlobalScanner(scanner, ({ code }) => enqueue.current(code)), [scanner])
  return null
}

function Shell() {
  const app = useApp()
  // Finishing a scan session refreshes suggestions (they are based on the whole library).
  useEffect(() => {
    const onFinish = () => void api.recs.refresh()
    window.addEventListener('bookroom:scan-session-finished', onFinish)
    return () => window.removeEventListener('bookroom:scan-session-finished', onFinish)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        app.setAddBookOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [app])

  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        <div className="main-inner">
          <TopBar />
          {app.loadError && (
            <div className="msg error" role="alert">
              {app.loadError}
            </div>
          )}
          <div id="view" key={app.page}>
            {app.page === 'owned' || app.page === 'wishlist' || app.page === 'all' ? (
              <LibraryPage page={app.page} />
            ) : app.page === 'covers' ? (
              <CoversPage />
            ) : app.page === 'shelves' ? (
              <ShelvesPage />
            ) : app.page === 'discover' ? (
              <DiscoverPage />
            ) : app.page === 'scan' ? (
              <ScanPage />
            ) : app.page === 'transfer' ? (
              <TransferPage />
            ) : (
              <SettingsPage />
            )}
          </div>
        </div>
      </main>
      <BookDetailDialog />
      <AddBookDialog />
      <ScanPopup />
      <Toasts />
      <GlobalScanner />
    </div>
  )
}

export function App() {
  return (
    <AppProvider>
      <ScanQueueProvider>
        <Shell />
      </ScanQueueProvider>
    </AppProvider>
  )
}
