/**
 * Window-level keyboard-wedge listener. Every keystroke goes to the burst
 * detector; ordinary typing is never blocked. When a burst turns out to be a
 * scan, we swallow its suffix key and put any text field the digits were typed
 * into back the way it was, then hand the code(s) to `onScan`.
 */
import { parseBarcode } from '@shared/isbn'
import { ScanBurstDetector, type ScanDecision } from '@shared/scanDetector'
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

function restore(snapshot: FieldSnapshot | null | undefined): void {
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

/** Fired on window when a burst looked like a scan but didn't qualify (suggests calibration). */
export const NEAR_MISS_EVENT = 'bookroom:scan-near-miss'

export function installGlobalScanner(settings: ScannerSettings, onScan: (info: ScanEventInfo) => void): () => void {
  // Only real barcodes may use the stall / missing-Enter allowances, so typing is never mistaken for a scan.
  const detector = new ScanBurstDetector({ ...settings, isValid: (code) => parseBarcode(code).kind !== 'invalid' })
  /** What the focused field looked like before each keystroke, by absolute keystroke number. */
  const snapshots = new Map<number, FieldSnapshot | null>()
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const finish = (scan: ScanDecision) => {
    clearTimeout(idleTimer)
    const snapshot = snapshots.get(scan.start)
    restore(snapshot)
    snapshots.clear()
    for (const code of scan.codes ?? [scan.code]) onScan({ code, averageGapMs: scan.averageGapMs, fromField: Boolean(snapshot) })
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
      const el = editableField(event.target)
      const snapshot = el ? { el, value: el.value, start: el.selectionStart, end: el.selectionEnd } : null
      snapshots.set(decision.index, snapshot)
      // Keep only recent keystrokes (the detector's buffer never holds more than ~100).
      for (const k of snapshots.keys()) if (k < decision.index - 256) snapshots.delete(k)
      clearTimeout(idleTimer)
      const wait = settings.suffix === 'none' ? settings.idleMs : (detector.options.suffixTimeoutMs ?? 450)
      idleTimer = setTimeout(() => {
        const scan = detector.flush(performance.now())
        if (scan) finish(scan)
      }, wait + 10)
    } else if (decision.type === 'scan') {
      event.preventDefault()
      event.stopImmediatePropagation()
      finish(decision)
    } else if (decision.type === 'swallow') {
      event.preventDefault()
      event.stopImmediatePropagation()
    } else if (decision.nearMiss && !editableField(event.target)) {
      window.dispatchEvent(new CustomEvent(NEAR_MISS_EVENT))
    }
  }

  window.addEventListener('keydown', onKeyDown, true)
  return () => {
    clearTimeout(idleTimer)
    window.removeEventListener('keydown', onKeyDown, true)
  }
}
