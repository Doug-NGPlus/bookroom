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
  /** Absolute keystroke number where the (first) code started — matches `index` on char decisions. */
  start: number
  durationMs: number
  averageGapMs: number
  /** The code included a stall (uneven Bluetooth timing). */
  joined?: boolean
}

export type KeyDecision =
  /** A printable character arrived; `index` is its absolute keystroke number (stable across buffer shifts). */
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
  /** Absolute number of the next keystroke, and of chars[0]. */
  private seq = 0
  private base = 0
  /** Complete codes moved out of a full buffer (long stored-scan dumps), waiting to be reported. */
  private queued: { code: string; start: number }[] = []
  private committedAt = -Infinity
  private opts: Required<Omit<DetectorOptions, 'isValid'>> & { isValid?: (code: string) => boolean }

  constructor(options: DetectorOptions) {
    this.opts = { stallMs: 400, maxSlowGaps: 2, suffixTimeoutMs: 450, ...options }
  }

  configure(options: Partial<DetectorOptions>): void {
    this.opts = { ...this.opts, ...options }
    this.reset()
    this.queued = []
  }

  get options(): DetectorOptions {
    return { ...this.opts }
  }

  get pending(): string {
    return this.chars.join('')
  }

  /** Forget the buffered keystrokes (queued complete codes are kept until reported). */
  reset(): void {
    this.chars = []
    this.times = []
    this.base = this.seq
  }

  /**
   * The buffer is full: before dropping anything, move a complete valid code at
   * the front into the queue (a long stored-scan dump with no Enters).
   */
  private makeRoom(): void {
    const valid = this.opts.isValid
    if (valid) {
      for (const size of [13, 12, 10]) {
        const code = this.chars.slice(0, size).join('')
        const gaps: number[] = []
        for (let i = 1; i < size; i++) gaps.push(this.times[i] - this.times[i - 1])
        const seg = { code, gaps, slow: gaps.filter((g) => g > this.opts.maxGapMs) }
        if (valid(code) && (this.isClean(seg) || this.isTolerable(seg))) {
          this.queued.push({ code, start: this.base })
          this.chars.splice(0, size)
          this.times.splice(0, size)
          this.base += size
          return
        }
      }
    }
    this.chars.shift()
    this.times.shift()
    this.base++
  }

  handleKey(key: string, time: number): KeyDecision {
    if (MODIFIERS.has(key)) return { type: 'pass' }

    if (key.length === 1) {
      const last = this.times[this.times.length - 1]
      const gap = last === undefined ? Infinity : time - last
      if (gap > this.opts.stallMs) this.reset()
      if (this.chars.length >= MAX_BUFFER) this.makeRoom()
      this.chars.push(key)
      this.times.push(time)
      return { type: 'char', burstLength: this.chars.length, startsBurst: gap > this.opts.maxGapMs, index: this.seq++ }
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
    if (last === undefined) return this.queued.length ? this.emitQueued() : null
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

  /**
   * Split back-to-back codes (stored scans with no Enter between them). Takes
   * every complete valid code from the front; a trailing fragment shorter than
   * one code (a scan cut off mid-way) is dropped.
   */
  private splitCodes(code: string): string[] | null {
    const valid = this.opts.isValid
    if (!valid) return null
    const digits = code.replace(/[^0-9Xx]/g, '')
    for (const size of [13, 12, 10]) {
      const parts: string[] = []
      let i = 0
      while (i + size <= digits.length && valid(digits.slice(i, i + size))) {
        parts.push(digits.slice(i, i + size))
        i += size
      }
      const rest = digits.length - i
      if (parts.length && (rest === 0 ? parts.length >= 2 : rest < size)) return parts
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
        if (codes) return this.decision(start, seg.code, seg.slow.length > 0, codes)
      }
      if (clean && !fallback) fallback = { start, code: seg.code }
    }
    if (requireValid || !fallback) {
      if (this.queued.length) return this.emitQueued()
      if (!requireValid) this.reset()
      return null
    }
    // A fast burst that isn't a valid barcode: report it so a misread can be explained.
    return this.decision(fallback.start, fallback.code, false)
  }

  private decision(start: number, code: string, joined: boolean, codes?: string[]): ScanDecision {
    const durationMs = this.times[this.times.length - 1] - this.times[start]
    const all = [...this.queued.map((q) => q.code), ...(codes ?? [code])]
    const result: ScanDecision = {
      type: 'scan',
      code: all[0],
      ...(all.length > 1 ? { codes: all } : {}),
      start: this.queued.length ? this.queued[0].start : this.base + start,
      durationMs,
      averageGapMs: code.length > 1 ? durationMs / Math.max(1, this.times.length - start - 1) : 0,
      ...(joined ? { joined } : {})
    }
    this.queued = []
    this.reset()
    return result
  }

  /** Report codes that were queued from a full buffer when nothing else completes. */
  private emitQueued(): ScanDecision {
    const all = this.queued.map((q) => q.code)
    const result: ScanDecision = { type: 'scan', code: all[0], ...(all.length > 1 ? { codes: all } : {}), start: this.queued[0].start, durationMs: 0, averageGapMs: 0 }
    this.queued = []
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
