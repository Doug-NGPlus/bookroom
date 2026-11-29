import { LionMedallion } from '../decor'

interface Action {
  label: string
  onClick(): void
}

/** Illustrated empty state with the Bookroom lion crest. */
export function EmptyState({ title, body, primary, secondary }: { title: string; body: string; primary?: Action; secondary?: Action }) {
  return (
    <section className="empty">
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
        <div className="actionrow">
          {primary && (
            <button type="button" className="btn" onClick={primary.onClick}>
              {primary.label}
            </button>
          )}
          {secondary && (
            <button type="button" className="plain" onClick={secondary.onClick}>
              {secondary.label}
            </button>
          )}
        </div>
      </div>
      <div className="empty-crest">
        <LionMedallion size={180} tone="gilt" />
      </div>
    </section>
  )
}
