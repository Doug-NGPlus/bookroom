/**
 * Window-level keyboard-wedge listener. Every keystroke goes to the burst
 * detector; ordinary typing is never blocked. When a burst turns out to be a
 * scan, we swallow its suffix key and restore any text field the digits were
 * typed into, then hand the code to `onScan`.
 */
import { parseBarcode } from '@shared/isbn'
import { ScanBurstDetector } from '@shared/scanDetector'
import type { ScannerSettings } from '@shared/types'

interface FieldSnapshot {
  el: HTMLInputElement | HTMLTextAreaElement
  value: string
  start: number | null
  end: number | null
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password', ''])

function editableField(target: EventTarget | null): HTMLInputElement | HTMLTextAreaElement | null {
  if (target instanceof HTMLTextAreaElement) return target
  if (target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type)) return target
  return null
}

function restore(snapshot: FieldSnapshot | null): void {
  if (!snapshot || !snapshot.el.isConnected) return
  const { el, value, start, end } = snapshot
  if (el.value === value) return
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  try {
    if (start !== null && end !== null) el.setSelectionRange(start, end)
  } catch {
    /* number inputs have no selection */
  }
}

export interface ScanEventInfo {
  code: string
  averageGapMs: number
  /** The scan arrived while a text field had focus. */
  fromField: boolean
}

export function installGlobalScanner(settings: ScannerSettings, onScan: (info: ScanEventInfo) => void): () => void {
  // Only real barcodes may be re-joined after a stall, so typing is never mistaken for a scan.
  const detector = new ScanBurstDetector({ ...settings, isValid: (code) => parseBarcode(code).kind !== 'invalid' })
  let snapshot: FieldSnapshot | null = null
  let previousSnapshot: FieldSnapshot | null = null
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const finish = (code: string, averageGapMs: number, joined = false) => {
    // A re-joined scan started in the earlier burst, so restore the field from there.
    const from = joined && previousSnapshot ? previousSnapshot : snapshot
    const fromField = Boolean(from)
    restore(from)
    snapshot = null
    previousSnapshot = null
    onScan({ code, averageGapMs, fromField })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!settings.enabled || event.isComposing) return
    if (event.ctrlKey || event.metaKey || (event.altKey && event.key !== 'AltGraph')) {
      detector.reset()
      return
    }
    // The scanner test panel runs its own detector.
    if ((event.target as Element | null)?.closest?.('[data-scan-ignore]')) return

    const decision = detector.handleKey(event.key, event.timeStamp)
    if (decision.type === 'char') {
      if (decision.startsBurst) {
        previousSnapshot = snapshot
        const el = editableField(event.target)
        snapshot = el ? { el, value: el.value, start: el.selectionStart, end: el.selectionEnd } : null
      }
      if (settings.suffix === 'none') {
        clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          const scan = detector.flush(performance.now())
          if (scan) finish(scan.code, scan.averageGapMs, scan.joined)
        }, settings.idleMs + 5)
      }
    } else if (decision.type === 'scan') {
      event.preventDefault()
      event.stopImmediatePropagation()
      finish(decision.code, decision.averageGapMs, decision.joined)
    }
  }

  window.addEventListener('keydown', onKeyDown, true)
  return () => {
    clearTimeout(idleTimer)
    window.removeEventListener('keydown', onKeyDown, true)
  }
}
