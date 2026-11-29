import { displayLocation, listLocations, readStatusOf, sameEdition, sameWork } from '@shared/records'
import { STATUS_LABELS, type Book, type SavedBook } from '@shared/types'
import { useApp } from '../store'
import { BookArt } from './BookArt'
import { Icon } from './Icon'

export function useSavedMatch() {
  const { books } = useApp()
  return (book: Partial<Book>): { exact?: SavedBook; work?: SavedBook } => {
    const exact =
      (book.id && books.find((b) => b.id === book.id)) || books.find((b) => sameEdition(b, book)) || undefined
    return { exact, work: exact ?? books.find((b) => sameWork(b, book)) }
  }
}

export function BookCard({ book, showStatus, layout = 'grid' }: { book: Partial<Book>; showStatus?: boolean; layout?: 'grid' | 'list' }) {
  const { openBook } = useApp()
  const match = useSavedMatch()
  const { exact, work } = match(book)
  const locations = exact ? listLocations(exact) : []
  const tag = work
    ? showStatus || !book.id
      ? STATUS_LABELS[work.status] + (exact ? '' : ' · other edition')
      : ''
    : (book.format as string) || ''
  return (
    <button type="button" className={`record record-${layout}`} onClick={() => openBook(exact ?? book)}>
      <BookArt book={exact ?? book} size={layout === 'list' ? 'sm' : 'md'} />
      <span className="recbody">
        <strong>
          {book.title}
          {exact?.favorite && (
            <span className="fav-mark" title="A favourite">
              <Icon name="heart" size={16} fill />
            </span>
          )}
        </strong>
        <span className="by">{book.author || 'Unknown author'}</span>
        {(tag || (exact && readStatusOf(exact) !== 'unread')) && (
          <span className="tags">
            {tag && <span className={`tag tag-${work?.status ?? 'plain'}`}>{tag}</span>}
            {exact && readStatusOf(exact) === 'read' && <span className="tag tag-read">Read</span>}
            {exact && readStatusOf(exact) === 'reading' && <span className="tag tag-reading">Reading now</span>}
          </span>
        )}
        {locations.length > 0 && (
          <span className="rec-location">
            {displayLocation(locations[0])}
            {locations.length > 1 && ` · +${locations.length - 1} more`}
          </span>
        )}
        {book.reason && <span className="reason">{book.reason}</span>}
      </span>
      {layout === 'list' && (
        <span className="rec-extra">
          {book.year && <span>{String(book.year)}</span>}
          {Number(book.rating) > 0 && <span className="stars">{'★'.repeat(Number(book.rating))}</span>}
        </span>
      )}
    </button>
  )
}

export function BookGrid({ books, showStatus, layout = 'grid' }: { books: Partial<Book>[]; showStatus?: boolean; layout?: 'grid' | 'list' }) {
  if (!books.length) return null
  return (
    <div className={layout === 'list' ? 'cards cards-list' : 'cards'}>
      {books.map((b, i) => (
        <BookCard key={(b.id as string) || `${b.title}-${b.author}-${i}`} book={b} showStatus={showStatus} layout={layout} />
      ))}
    </div>
  )
}
