import { useEffect, useRef, type ReactNode } from 'react'
import { VictorianCorners } from '../decor'
import { Icon } from './Icon'

/** A native modal <dialog> (focus trapping, Esc and backdrop for free). */
export function Dialog({
  open,
  title,
  onClose,
  children,
  wide
}: {
  open: boolean
  title: string
  onClose(): void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : undefined}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose()
      }}
      aria-labelledby="dialog-title"
    >
      {open && <VictorianCorners size={62} />}
      {open && (
        <div className="dialogbody">
          <div className="dhead">
            <h2 id="dialog-title">{title}</h2>
            <button type="button" className="close" aria-label="Close" onClick={onClose}>
              <Icon name="close" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}

export function Confirm({
  open,
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose
}: {
  open: boolean
  title: string
  message: ReactNode
  confirmLabel: string
  danger?: boolean
  onConfirm(): void
  onClose(): void
}) {
  return (
    <Dialog open={open} title={title} onClose={onClose}>
      <div className="confirm-body">{message}</div>
      <div className="actionrow">
        <button
          type="button"
          className={danger ? 'btn danger-btn' : 'btn'}
          onClick={() => {
            onClose()
            onConfirm()
          }}
        >
          {confirmLabel}
        </button>
        <button type="button" className="plain" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}
