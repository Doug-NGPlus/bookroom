/**
 * Distinguishes a USB/Bluetooth "keyboard wedge" barcode scanner from a person
 * typing. Scanners send the whole code in a burst — usually 2–40 ms between
 * keystrokes — followed by a suffix key (usually Enter). People rarely keep
 * gaps under ~70 ms for more than a couple of keys, never for 8+ digits.
 *
 * Bluetooth scanners are less tidy: timing can be uneven, the radio can stall
 * mid-code, stored scans can arrive back-to-back after a reconnect, and the
 * final Enter is sometimes lost. So the detector keeps a short rolling buffer
 * and, when a scan ends, looks for the best stretch of it that is a scan:
 *
 *  - a "clean" stretch has every gap under `maxGapMs`;
 *  - a "tolerant" stretch may contain up to `maxSlowGaps` stalls (each under
 *    `stallMs`) if its typical (median) gap is still scanner-fast AND the code
 *    is a valid barcode (`isValid`) — so typing is never mistaken for a scan.
 *
 * The detector is pure: feed it keys with timestamps. DOM wiring lives in the renderer.
 */
import type { ScanSuffix } from './types'

export interface DetectorOptions {
  maxGapMs: number
  minLength: number
  suffix: ScanSuffix
  /** With no suffix key configured, a burst ends after this much silence. */
  idleMs: number
  /** Barcode check (e.g. ISBN/EAN check digit). Enables stall tolerance and missing-Enter recovery. */
  isValid?: (code: string) => boolean
  /** Longest pause that can still be part of one scan (default 400 ms). */
  stallMs?: number
  /** How many slow gaps a valid scan may contain (default 2). */
  maxSlowGaps?: number
  /** When an Enter/Tab suffix is expected but never arrives, commit a valid code after this silence (default 450 ms). */
  suffixTimeoutMs?: number
}

export type ScanDecision = {
  type: 'scan'
  code: string
  /** Several codes that arrived back-to-back without a suffix (buffered scans). */
  codes?: string[]
  /** Index in the rolling buffer where the code started (for restoring a text field). */
  start: number
  durationMs: number
  averageGapMs: number
  /** The code included a stall (uneven Bluetooth timing). */
  joined?: boolean
}

export type KeyDecision =
  /** A printable character joined the buffer at `index`. */
  | { type: 'char'; burstLength: number; startsBurst: boolean; index: number }
  /** A suffix key completed a scan; the caller should swallow it. */
  | ScanDecision
  /** A late Enter after a timeout-committed scan; swallow it, nothing else to do. */
  | { type: 'swallow' }
  /** Not part of a scan; let the key through. `nearMiss` = looked like a scan that didn't qualify. */
  | { type: 'pass'; nearMiss?: boolean }

/** Keys that scanners may press while typing (e.g. Shift for an "X" check digit). */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock'])

/** What a code must look like to count as a book-ish barcode. */
const CODE_PATTERN = /^(?:\][A-Za-z]\d)?[0-9Xx\-+ ]+$/
const MAX_BUFFER = 96

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

export class ScanBurstDetector {
  private chars: string[] = []
  private times: number[] = []
  private committedAt = -Infinity
  private opts: Required<Omit<DetectorOptions, 'isValid'>> & { isValid?: (code: string) => boolean }

  constructor(options: DetectorOptions) {
    this.opts = { stallMs: 400, maxSlowGaps: 2, suffixTimeoutMs: 450, ...options }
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
  }

  handleKey(key: string, time: number): KeyDecision {
    if (MODIFIERS.has(key)) return { type: 'pass' }

    if (key.length === 1) {
      const last = this.times[this.times.length - 1]
      const gap = last === undefined ? Infinity : time - last
      if (gap > this.opts.stallMs) this.reset()
      if (this.chars.length >= MAX_BUFFER) {
        this.chars.shift()
        this.times.shift()
      }
      this.chars.push(key)
      this.times.push(time)
      return { type: 'char', burstLength: this.chars.length, startsBurst: gap > this.opts.maxGapMs, index: this.chars.length - 1 }
    }

    if (this.opts.suffix !== 'none' && key === this.opts.suffix) {
      if (!this.chars.length && time - this.committedAt < 1500) {
        // The Enter for a scan we already committed on a timeout.
        this.committedAt = -Infinity
        return { type: 'swallow' }
      }
      const last = this.times[this.times.length - 1]
      const prompt = last !== undefined && time - last <= Math.max(this.opts.maxGapMs * 3, 150)
      // A late Enter (e.g. after a wireless stall) still completes a valid barcode,
      // just as the missing-Enter timeout would; only an invalid code falls through.
      const scan = prompt ? this.complete(false) : this.opts.isValid ? this.complete(true) : null
      if (scan) return scan
      const nearMiss = this.looksLikeMissedScan()
      this.reset()
      return { type: 'pass', ...(nearMiss ? { nearMiss } : {}) }
    }

    // Any other key (arrows, Backspace, Escape…) means a person is editing.
    this.reset()
    return { type: 'pass' }
  }

  /**
   * Call after a pause in typing. With no suffix configured this ends a burst
   * after `idleMs`; with a suffix configured it recovers a scan whose Enter was
   * lost (after `suffixTimeoutMs`), but only for a valid barcode.
   */
  flush(time: number): ScanDecision | null {
    const last = this.times[this.times.length - 1]
    if (last === undefined) return null
    if (this.opts.suffix === 'none') {
      if (time - last < this.opts.idleMs) return null
      return this.complete(false)
    }
    if (!this.opts.isValid || time - last < this.opts.suffixTimeoutMs) return null
    const scan = this.complete(true)
    if (scan) this.committedAt = time
    return scan
  }

  private segment(start: number): { code: string; gaps: number[]; slow: number[] } {
    const gaps: number[] = []
    for (let i = start + 1; i < this.times.length; i++) gaps.push(this.times[i] - this.times[i - 1])
    return { code: this.chars.slice(start).join(''), gaps, slow: gaps.filter((g) => g > this.opts.maxGapMs) }
  }

  private isClean(seg: { code: string; slow: number[] }): boolean {
    return seg.slow.length === 0 && CODE_PATTERN.test(seg.code)
  }

  private isTolerable(seg: { code: string; gaps: number[]; slow: number[] }): boolean {
    return (
      CODE_PATTERN.test(seg.code) &&
      seg.slow.length <= this.opts.maxSlowGaps &&
      seg.slow.every((g) => g <= this.opts.stallMs) &&
      median(seg.gaps) <= this.opts.maxGapMs
    )
  }

  /** Split back-to-back codes (e.g. two ISBNs with no Enter between them). */
  private splitCodes(code: string): string[] | null {
    const valid = this.opts.isValid
    if (!valid) return null
    const digits = code.replace(/[^0-9Xx]/g, '')
    for (const size of [13, 12, 10]) {
      if (digits.length < size * 2 || digits.length % size) continue
      const parts = digits.match(new RegExp(`.{${size}}`, 'g')) ?? []
      if (parts.every((p) => valid(p))) return parts
    }
    return null
  }

  private complete(requireValid: boolean): ScanDecision | null {
    const n = this.chars.length
    const valid = this.opts.isValid
    let fallback: { start: number; code: string } | null = null
    // Earliest start first: the longest stretch that qualifies wins.
    for (let start = 0; start <= n - this.opts.minLength; start++) {
      const seg = this.segment(start)
      const clean = this.isClean(seg)
      if (valid ? valid(seg.code) && (clean || this.isTolerable(seg)) : clean) return this.decision(start, seg.code, seg.slow.length > 0)
      if (valid && (clean || this.isTolerable(seg))) {
        const codes = this.splitCodes(seg.code)
        if (codes) return { ...this.decision(start, seg.code, seg.slow.length > 0), codes }
      }
      if (clean && !fallback) fallback = { start, code: seg.code }
    }
    if (requireValid || !fallback) {
      if (!requireValid) this.reset()
      return null
    }
    // A fast burst that isn't a valid barcode: report it so a misread can be explained.
    return this.decision(fallback.start, fallback.code, false)
  }

  private decision(start: number, code: string, joined: boolean): ScanDecision {
    const durationMs = this.times[this.times.length - 1] - this.times[start]
    const result: ScanDecision = {
      type: 'scan',
      code,
      start,
      durationMs,
      averageGapMs: code.length > 1 ? durationMs / (this.times.length - start - 1) : 0,
      ...(joined ? { joined } : {})
    }
    this.reset()
    return result
  }

  /** A digit burst that was nearly scanner-fast — worth suggesting calibration. */
  private looksLikeMissedScan(): boolean {
    const digits = this.chars.filter((c) => /[0-9Xx]/.test(c)).length
    if (digits < Math.max(8, this.opts.minLength)) return false
    const seg = this.segment(0)
    return CODE_PATTERN.test(seg.code) && median(seg.gaps) <= this.opts.maxGapMs * 3
  }
}
