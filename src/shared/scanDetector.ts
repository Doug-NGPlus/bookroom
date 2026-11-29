/**
 * Distinguishes a USB/Bluetooth "keyboard wedge" barcode scanner from a person
 * typing. Scanners emit the whole code in a burst — typically 2–20 ms between
 * keystrokes — followed by a suffix key (usually Enter). People rarely sustain
 * gaps under ~60 ms for more than a couple of keys, never for 8+ digits.
 *
 * The detector is pure: feed it keys with timestamps and it reports when a
 * complete scan has arrived. DOM wiring lives in the renderer.
 */
import type { ScanSuffix } from './types'

export interface DetectorOptions {
  maxGapMs: number
  minLength: number
  suffix: ScanSuffix
  idleMs: number
  /**
   * Optional barcode check. When given, a burst that a single stall split in
   * two (a busy PC can briefly delay keystrokes) is re-joined, but only if
   * the joined code passes this check and the stall was short.
   */
  isValid?: (code: string) => boolean
  /** Longest stall that may split one scan into two bursts (default 400 ms). */
  stallMs?: number
}

export type KeyDecision =
  /** A printable character joined the current burst. */
  | { type: 'char'; burstLength: number; startsBurst: boolean }
  /** A suffix key completed a scanner burst; the caller should swallow it. */
  | { type: 'scan'; code: string; durationMs: number; averageGapMs: number; joined?: boolean }
  /** Not part of a scan; let the key through. */
  | { type: 'pass' }

/** Keys that scanners may press while typing (e.g. Shift for an "X" check digit). */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock'])

/** What a code must look like to count as a book-ish barcode. */
const CODE_PATTERN = /^(?:\][A-Za-z]\d)?[0-9Xx\-+ ]+$/

export class ScanBurstDetector {
  private chars: string[] = []
  private times: number[] = []
  /** The burst before the current one, kept briefly in case a stall split a scan. */
  private previous: { chars: string[]; times: number[] } | null = null
  private opts: DetectorOptions

  constructor(options: DetectorOptions) {
    this.opts = { ...options }
  }

  configure(options: Partial<DetectorOptions>): void {
    this.opts = { ...this.opts, ...options }
    this.reset()
  }

  get options(): DetectorOptions {
    return { ...this.opts }
  }

  get pending(): string {
    return this.chars.join('')
  }

  reset(): void {
    this.chars = []
    this.times = []
    this.previous = null
  }

  handleKey(key: string, time: number): KeyDecision {
    if (MODIFIERS.has(key)) return { type: 'pass' }

    if (key.length === 1) {
      const last = this.times[this.times.length - 1]
      const startsBurst = last === undefined || time - last > this.opts.maxGapMs
      if (startsBurst) {
        const prior = this.chars.length ? { chars: this.chars, times: this.times } : null
        this.reset()
        this.previous = prior
      }
      this.chars.push(key)
      this.times.push(time)
      return { type: 'char', burstLength: this.chars.length, startsBurst }
    }

    if (this.opts.suffix !== 'none' && key === this.opts.suffix) {
      const scan = this.complete(time, true)
      return scan ?? { type: 'pass' }
    }

    // Any other key (arrows, Backspace, Escape…) means a person is editing.
    this.reset()
    return { type: 'pass' }
  }

  /**
   * With no suffix key configured, call this after `idleMs` of silence.
   * Returns a scan when the buffered burst qualifies.
   */
  flush(time: number): Extract<KeyDecision, { type: 'scan' }> | null {
    if (this.opts.suffix !== 'none') return null
    const last = this.times[this.times.length - 1]
    if (last === undefined || time - last < this.opts.idleMs) return null
    return this.complete(time, false)
  }

  private complete(time: number, viaSuffix: boolean): Extract<KeyDecision, { type: 'scan' }> | null {
    const chars = this.chars
    const times = this.times
    const previous = this.previous
    this.reset()
    const whole = this.check(chars, times, time, viaSuffix)
    if (whole && (!this.opts.isValid || this.opts.isValid(whole.code))) return whole
    // A stall may have split one scan: try joining the burst before this one.
    if (this.opts.isValid && previous && chars.length >= 4) {
      const stall = times[0] - previous.times[previous.times.length - 1]
      if (stall <= (this.opts.stallMs ?? 400) && previous.chars.length <= 6) {
        const tail = this.check(chars, times, time, viaSuffix, 1)
        const head = previous.times.length < 2 || this.maxGap(previous.times) <= this.opts.maxGapMs
        const code = previous.chars.join('') + chars.join('')
        if (tail && head && code.length >= this.opts.minLength && CODE_PATTERN.test(code) && this.opts.isValid(code)) {
          const durationMs = times[times.length - 1] - previous.times[0]
          return { type: 'scan', code, durationMs, averageGapMs: durationMs / (code.length - 1), joined: true }
        }
      }
    }
    // Otherwise report the burst as-is; the caller explains an unreadable barcode.
    return whole
  }

  private maxGap(times: number[]): number {
    let maxGap = 0
    for (let i = 1; i < times.length; i++) maxGap = Math.max(maxGap, times[i] - times[i - 1])
    return maxGap
  }

  private check(chars: string[], times: number[], time: number, viaSuffix: boolean, minLength = this.opts.minLength): Extract<KeyDecision, { type: 'scan' }> | null {
    if (chars.length < minLength) return null
    const last = times[times.length - 1]
    // The suffix arrives in the same burst as the code.
    if (viaSuffix && time - last > this.opts.maxGapMs * 2) return null
    let maxGap = 0
    for (let i = 1; i < times.length; i++) maxGap = Math.max(maxGap, times[i] - times[i - 1])
    if (maxGap > this.opts.maxGapMs) return null
    const code = chars.join('')
    if (!CODE_PATTERN.test(code)) return null
    const durationMs = last - times[0]
    return { type: 'scan', code, durationMs, averageGapMs: times.length > 1 ? durationMs / (times.length - 1) : 0 }
  }
}
