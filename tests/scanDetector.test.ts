import { describe, expect, it } from 'vitest'
import { ScanBurstDetector, type KeyDecision } from '@shared/scanDetector'

const base = { maxGapMs: 40, minLength: 8, suffix: 'Enter' as const, idleMs: 100 }

/** Simulate typing `text` with a fixed gap, then pressing `suffix` shortly after. */
function typeText(detector: ScanBurstDetector, text: string, start: number, gap: number, suffix = 'Enter'): KeyDecision {
  let t = start
  let last: KeyDecision = { type: 'pass' }
  for (const ch of text) {
    last = detector.handleKey(ch, t)
    t += gap
  }
  if (suffix) last = detector.handleKey(suffix, t - gap + Math.min(gap, 10))
  return last
}

describe('ScanBurstDetector', () => {
  it('recognises a fast burst followed by Enter', () => {
    const d = new ScanBurstDetector(base)
    expect(typeText(d, '9780306406157', 1000, 8)).toMatchObject({ type: 'scan', code: '9780306406157' })
  })
  it('lets human typing through', () => {
    const d = new ScanBurstDetector(base)
    expect(typeText(d, '9780306406157', 1000, 140)).toEqual({ type: 'pass' })
  })
  it('lets moderately fast human typing through', () => {
    const d = new ScanBurstDetector(base)
    expect(typeText(d, '9780306406157', 1000, 70)).toEqual({ type: 'pass' })
  })
  it('rejects bursts shorter than the minimum length', () => {
    const d = new ScanBurstDetector(base)
    expect(typeText(d, '12345', 0, 5)).toEqual({ type: 'pass' })
  })
  it('rejects a burst with one slow gap in the middle', () => {
    const d = new ScanBurstDetector(base)
    let t = 0
    for (const ch of '978030') {
      d.handleKey(ch, t)
      t += 5
    }
    t += 200
    for (const ch of '6406157') {
      d.handleKey(ch, t)
      t += 5
    }
    // Only the 7-character tail is a burst, below minLength.
    expect(d.handleKey('Enter', t)).toEqual({ type: 'pass' })
  })
  it('restarts the burst after a pause so a later scan still works', () => {
    const d = new ScanBurstDetector(base)
    d.handleKey('h', 0)
    d.handleKey('i', 300)
    expect(typeText(d, '9780306406157', 2000, 6)).toMatchObject({ type: 'scan', code: '9780306406157' })
  })
  it('marks the first char of a burst so callers can snapshot input', () => {
    const d = new ScanBurstDetector(base)
    expect(d.handleKey('9', 0)).toEqual({ type: 'char', burstLength: 1, startsBurst: true })
    expect(d.handleKey('7', 5)).toEqual({ type: 'char', burstLength: 2, startsBurst: false })
  })
  it('ignores Shift (scanners press it for an X check digit)', () => {
    const d = new ScanBurstDetector(base)
    let t = 0
    for (const ch of '080442957') {
      d.handleKey(ch, t)
      t += 5
    }
    d.handleKey('Shift', t)
    d.handleKey('X', t + 2)
    expect(d.handleKey('Enter', t + 6)).toMatchObject({ type: 'scan', code: '080442957X' })
  })
  it('resets on editing keys like Backspace', () => {
    const d = new ScanBurstDetector(base)
    let t = 0
    for (const ch of '97803064') {
      d.handleKey(ch, t)
      t += 5
    }
    d.handleKey('Backspace', t)
    expect(d.pending).toBe('')
  })
  it('rejects fast text that is not a barcode (e.g. password autotype)', () => {
    const d = new ScanBurstDetector(base)
    expect(typeText(d, 'password123', 0, 3)).toEqual({ type: 'pass' })
  })
  it('requires the suffix to arrive promptly', () => {
    const d = new ScanBurstDetector(base)
    let t = 0
    for (const ch of '9780306406157') {
      d.handleKey(ch, t)
      t += 5
    }
    expect(d.handleKey('Enter', t + 500)).toEqual({ type: 'pass' })
  })
  it('supports a Tab suffix', () => {
    const d = new ScanBurstDetector({ ...base, suffix: 'Tab' })
    expect(typeText(d, '9780306406157', 0, 5, 'Tab')).toMatchObject({ type: 'scan' })
    expect(typeText(d, '9780306406157', 1000, 5, 'Enter')).toEqual({ type: 'pass' })
  })
  it('supports scanners with no suffix via idle flush', () => {
    const d = new ScanBurstDetector({ ...base, suffix: 'none' })
    let t = 0
    for (const ch of '9780306406157') {
      d.handleKey(ch, t)
      t += 5
    }
    expect(d.flush(t + 20)).toBeNull()
    expect(d.flush(t + 150)).toMatchObject({ type: 'scan', code: '9780306406157' })
    expect(d.flush(t + 300)).toBeNull()
  })
  it('does not flush when a suffix key is configured', () => {
    const d = new ScanBurstDetector(base)
    typeText(d, '9780306406157', 0, 5, '')
    expect(d.flush(10_000)).toBeNull()
  })
  it('reports timing statistics', () => {
    const d = new ScanBurstDetector(base)
    const result = typeText(d, '9780306406157', 0, 10)
    expect(result.type === 'scan' && result.averageGapMs).toBe(10)
  })
  it('re-joins a scan split by a brief stall when the joined code is a valid barcode', () => {
    const isValid = (code: string) => /^97[89]\d{10}$/.test(code)
    const d = new ScanBurstDetector({ ...base, isValid })
    d.handleKey('9', 0)
    d.handleKey('7', 6)
    // The PC stalls for 120 ms, then the rest of the burst arrives.
    let t = 126
    for (const ch of '80306406157') {
      d.handleKey(ch, t)
      t += 6
    }
    expect(d.handleKey('Enter', t)).toMatchObject({ type: 'scan', code: '9780306406157', joined: true })
  })
  it('does not join when the result is not a valid barcode or the pause was long', () => {
    const isValid = (code: string) => /^97[89]\d{10}$/.test(code)
    const d = new ScanBurstDetector({ ...base, isValid })
    // A person typed "12", then much later a scanner sends a full ISBN: only the ISBN counts.
    d.handleKey('1', 0)
    d.handleKey('2', 5)
    let t = 2000
    for (const ch of '9780306406157') {
      d.handleKey(ch, t)
      t += 6
    }
    expect(d.handleKey('Enter', t)).toMatchObject({ type: 'scan', code: '9780306406157' })
    // Head + fast tail whose join is not a valid barcode: not joined (the tail is reported alone).
    d.handleKey('9', 5000)
    d.handleKey('7', 5006)
    t = 5150
    for (const ch of '12345678') {
      d.handleKey(ch, t)
      t += 6
    }
    expect(d.handleKey('Enter', t)).toMatchObject({ type: 'scan', code: '12345678' })
  })
  it('still reports an unjoinable fast burst so a misread can be explained', () => {
    const d = new ScanBurstDetector({ ...base, isValid: () => false })
    expect(typeText(d, '9780306406158', 0, 5)).toMatchObject({ type: 'scan', code: '9780306406158' })
  })

  it('applies new settings via configure()', () => {
    const d = new ScanBurstDetector(base)
    d.configure({ maxGapMs: 100 })
    expect(typeText(d, '9780306406157', 0, 70)).toMatchObject({ type: 'scan' })
  })
})
