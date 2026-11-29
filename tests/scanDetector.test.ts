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
    expect(d.handleKey('9', 0)).toEqual({ type: 'char', burstLength: 1, startsBurst: true, index: 0 })
    expect(d.handleKey('7', 5)).toEqual({ type: 'char', burstLength: 2, startsBurst: false, index: 1 })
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
    // A late Enter after a scanner-fast burst isn't accepted, but is flagged as a near miss.
    expect(d.handleKey('Enter', t + 500)).toEqual({ type: 'pass', nearMiss: true })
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

  /* ---------------------------------------------- wireless / uneven timing */

  const isbnValid = (code: string) => /^97[89]\d{10}$/.test(code) && checksum13(code)
  function checksum13(code: string): boolean {
    let sum = 0
    for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 ? 3 : 1)
    return (10 - (sum % 10)) % 10 === Number(code[12])
  }
  /** Feed a code with an explicit list of gaps (ms) between keys. */
  function feed(d: ScanBurstDetector, code: string, start: number, gaps: number[]): number {
    let t = start
    ;[...code].forEach((ch, i) => {
      if (i > 0) t += gaps[(i - 1) % gaps.length]
      d.handleKey(ch, t)
    })
    return t
  }

  it('accepts uneven wireless timing with a couple of stalls when the barcode is valid', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    // Mostly 8–35 ms, with two radio stalls of 180 ms and 260 ms.
    const t = feed(d, '9780306406157', 0, [8, 35, 12, 180, 9, 30, 14, 260, 11, 20, 9, 16])
    expect(d.handleKey('Enter', t + 20)).toMatchObject({ type: 'scan', code: '9780306406157', joined: true })
  })
  it('rejects stalls in a code that is not a valid barcode', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '9780306406158', 0, [8, 35, 12, 180, 9, 30, 14, 260, 11, 20, 9, 16])
    expect(d.handleKey('Enter', t + 20)).toMatchObject({ type: 'pass' })
  })
  it('rejects more than two stalls', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '9780306406157', 0, [10, 150, 10, 150, 10, 150, 10, 10, 10, 10, 10, 10])
    expect(d.handleKey('Enter', t + 10).type).toBe('pass')
  })
  it('recovers a scan whose Enter was dropped, only after a pause and only for valid barcodes', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '9780306406157', 0, [12])
    expect(d.flush(t + 100)).toBeNull() // still waiting for the Enter
    expect(d.flush(t + 500)).toMatchObject({ type: 'scan', code: '9780306406157' })
    // The Enter turns up late: swallow it rather than submitting a form.
    expect(d.handleKey('Enter', t + 700)).toEqual({ type: 'swallow' })
    const bad = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t2 = feed(bad, '9780306406158', 0, [12])
    expect(bad.flush(t2 + 600)).toBeNull()
  })
  it('still accepts a valid scan whose Enter arrives late (between the prompt window and the timeout)', () => {
    for (const late of [160, 250, 400]) {
      const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
      const t = feed(d, '9780306406157', 0, [12])
      expect(d.handleKey('Enter', t + late), `${late} ms`).toMatchObject({ type: 'scan', code: '9780306406157' })
      // Nothing left for the timeout to commit twice.
      expect(d.flush(t + late + 600)).toBeNull()
    }
  })
  it('handles an Enter right at the edges of the late window (140 ms and 460 ms)', () => {
    for (const late of [140, 460]) {
      const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
      const t = feed(d, '9780306406157', 0, [12])
      expect(d.handleKey('Enter', t + late), `${late} ms`).toMatchObject({ type: 'scan', code: '9780306406157' })
    }
    // If the timeout already committed the scan, the 460 ms Enter is swallowed instead.
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '9780306406157', 0, [12])
    expect(d.flush(t + 455)).toMatchObject({ type: 'scan', code: '9780306406157' })
    expect(d.handleKey('Enter', t + 460)).toEqual({ type: 'swallow' })
  })
  it('keeps absolute keystroke numbers after the rolling buffer shifts', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    let t = feed(d, 'x'.repeat(90), 0, [5])
    const isbnStart = feed(d, '9', t + 5, [5])
    t = feed(d, '780306406157', isbnStart + 5, [5])
    // 103 keystrokes: the buffer (96) has shifted, but the scan still starts at keystroke 90.
    expect(d.handleKey('Enter', t + 5)).toMatchObject({ type: 'scan', code: '9780306406157', start: 90 })
    expect(d.handleKey('1', t + 1000)).toMatchObject({ type: 'char', index: 103 })
  })
  it('splits a stored-scan dump longer than the buffer without losing the first codes', () => {
    const isbns = ['9780306406157', '9780593168189', '9780735209992', '9780804429573', '9780593793626', '9780593795132', '9780593587881', '9780593587867', '9780593587904', '9780593587898']
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, isbns.join(''), 0, [4]) // 130 keystrokes, no Enters
    const scan = d.flush(t + 600)
    expect(scan).toMatchObject({ type: 'scan', start: 0 })
    expect(scan?.codes).toEqual(isbns)
  })
  it('reports queued codes even when the rest of the dump ends in a stray partial code', () => {
    const isbns = ['9780306406157', '9780593168189', '9780735209992', '9780804429573', '9780593793626', '9780593795132', '9780593587881', '9780593587867']
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, isbns.join('') + '97805', 0, [4]) // 109 keystrokes
    expect(d.flush(t + 600)?.codes).toEqual(isbns)
  })
  it('lets a late Enter through when the code is not a valid barcode', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '9780306406158', 0, [12])
    expect(d.handleKey('Enter', t + 250)).toEqual({ type: 'pass', nearMiss: true })
  })
  it('splits stored scans that arrive back-to-back without Enter', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    const t = feed(d, '97803064061579780593168189', 0, [6])
    expect(d.flush(t + 600)).toMatchObject({ type: 'scan', codes: ['9780306406157', '9780593168189'] })
  })
  it('handles several stored scans each ending in Enter', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    let t = feed(d, '9780306406157', 0, [4])
    expect(d.handleKey('Enter', t + 4)).toMatchObject({ code: '9780306406157' })
    t = feed(d, '9780593168189', t + 8, [4])
    expect(d.handleKey('Enter', t + 4)).toMatchObject({ code: '9780593168189' })
  })
  it('never treats human typing as a scan, even a fast typist entering a valid ISBN', () => {
    for (const gaps of [[140, 110, 180, 95], [90, 120, 70, 130, 85], [65, 80, 55, 90, 75, 60]]) {
      const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
      const t = feed(d, '9780306406157', 0, gaps)
      expect(d.handleKey('Enter', t + 150).type, gaps.join(',')).toBe('pass')
      const e = new ScanBurstDetector({ ...base, isValid: isbnValid })
      const t2 = feed(e, '9780306406157', 0, gaps)
      expect(e.flush(t2 + 1000), gaps.join(',')).toBeNull()
    }
  })
  it('reports where the scan starts when someone had typed first', () => {
    const d = new ScanBurstDetector({ ...base, isValid: isbnValid })
    d.handleKey('a', 0)
    d.handleKey('b', 150)
    const t = feed(d, '9780306406157', 300, [8])
    expect(d.handleKey('Enter', t + 8)).toMatchObject({ type: 'scan', code: '9780306406157', start: 2 })
  })
})
