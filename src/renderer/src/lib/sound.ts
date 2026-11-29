/** Short, soft scan cues made with Web Audio (no audio files). */
type Cue = 'saved' | 'duplicate' | 'review' | 'invalid'

const PATTERNS: Record<Cue, { volume: number; type: OscillatorType; notes: [number, number, number][] }> = {
  saved: { volume: 0.11, type: 'sine', notes: [[0, 660, 0.06], [0.075, 880, 0.1]] },
  duplicate: { volume: 0.09, type: 'sine', notes: [[0, 880, 0.07], [0.09, 660, 0.09]] },
  review: { volume: 0.08, type: 'sine', notes: [[0, 440, 0.12]] },
  invalid: { volume: 0.15, type: 'triangle', notes: [[0, 196, 0.095], [0.14, 196, 0.095]] }
}

let context: AudioContext | null = null
let enabled = true

export function setSoundEnabled(on: boolean): void {
  enabled = on
}

export function playCue(cue: Cue): void {
  if (!enabled) return
  try {
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume()
    const start = context.currentTime + 0.01
    const { volume, type, notes } = PATTERNS[cue]
    for (const [offset, frequency, duration] of notes) {
      const begin = start + offset
      const end = begin + duration
      const osc = context.createOscillator()
      const gain = context.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(frequency, begin)
      gain.gain.setValueAtTime(0.0001, begin)
      gain.gain.exponentialRampToValueAtTime(volume, begin + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, end)
      osc.connect(gain).connect(context.destination)
      osc.start(begin)
      osc.stop(end + 0.02)
      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }
    }
  } catch {
    /* audio is a nicety */
  }
}
