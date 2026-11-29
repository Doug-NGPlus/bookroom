/**
 * Procedural filigree: a gently waving stem that throws off spiral volutes
 * (the curls of classic scrollwork), mirrored about the centre.
 * Pure math, no assets — every path is original to Bookroom.
 */

type Pt = [number, number]

export interface FiligreeOptions {
  /** Viewbox width; the ornament is drawn in a `width × height` box. */
  width?: number
  height?: number
  /** Curls per half. 2–5 reads well. */
  curls?: number
  /** Turns per volute (0.9 – 1.8). */
  turns?: number
  /** Adds tiny leaf buds along the stem. */
  buds?: boolean
}

export interface FiligreeShape {
  width: number
  height: number
  /** Stroked paths, ordered roughly from centre outward (good for draw-in). */
  strokes: string[]
  /** Small filled shapes (centre lozenge, bud tips). */
  fills: string[]
}

const f = (n: number) => Math.round(n * 100) / 100

/** Catmull-Rom → cubic Bézier for a smooth path through points. */
function smooth(points: Pt[]): string {
  if (points.length < 2) return ''
  let d = `M${f(points[0][0])} ${f(points[0][1])}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  }
  return d
}

/** Logarithmic spiral starting at `start`, leaving in direction `angle`. */
function volute(start: Pt, angle: number, size: number, turns: number, clockwise: boolean): Pt[] {
  const pts: Pt[] = []
  const steps = Math.round(28 * turns)
  const dir = clockwise ? 1 : -1
  // Centre sits perpendicular to the leaving direction.
  const cx = start[0] + Math.cos(angle + dir * Math.PI / 2) * size
  const cy = start[1] + Math.sin(angle + dir * Math.PI / 2) * size
  const a0 = Math.atan2(start[1] - cy, start[0] - cx)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const theta = a0 + dir * t * turns * Math.PI * 2
    const r = size * Math.pow(0.16, t)
    pts.push([cx + Math.cos(theta) * r, cy + Math.sin(theta) * r])
  }
  return pts
}

export function makeFiligree(opts: FiligreeOptions = {}): FiligreeShape {
  const width = opts.width ?? 400
  const height = opts.height ?? 60
  const curls = opts.curls ?? 3
  const turns = opts.turns ?? 1.15
  const mid = height / 2
  const half = width / 2
  const amp = height * 0.2
  const strokes: string[] = []
  const fills: string[] = []

  for (const side of [1, -1]) {
    const x0 = half + side * 14
    const x1 = half + side * (half - 6)
    // stem
    const stem: Pt[] = []
    for (let i = 0; i <= 40; i++) {
      const t = i / 40
      const x = x0 + (x1 - x0) * t
      const y = mid + Math.sin(t * Math.PI * curls) * amp * (1 - t * 0.55)
      stem.push([x, y])
    }
    strokes.push(smooth(stem))
    // volutes at each crest, alternating above / below the stem
    for (let k = 0; k < curls; k++) {
      const t = (k + 0.5) / curls
      const i = Math.round(t * 40)
      const p = stem[i]
      const up = k % 2 === 0
      const size = height * (0.36 - 0.12 * t)
      const leaving = side > 0 ? (up ? -Math.PI / 3 : Math.PI / 3) : up ? (-2 * Math.PI) / 3 : (2 * Math.PI) / 3
      const cw = side > 0 ? !up : up
      strokes.push(smooth([p, ...volute(p, leaving, size, turns, cw).slice(1)]))
      // a small counter-curl on the opposite side for richness
      const q = stem[Math.min(40, i + 3)]
      const back = side > 0 ? (up ? Math.PI / 2.6 : -Math.PI / 2.6) : up ? Math.PI - Math.PI / 2.6 : -(Math.PI - Math.PI / 2.6)
      strokes.push(smooth([q, ...volute(q, back, size * 0.42, turns * 0.8, !cw).slice(1)]))
      if (opts.buds !== false) {
        const b = stem[Math.max(0, i - 5)]
        const by = b[1] + (up ? amp * 0.9 : -amp * 0.9)
        fills.push(`M${f(b[0])} ${f(b[1])} Q${f(b[0] + side * 4)} ${f((b[1] + by) / 2)} ${f(b[0] + side * 1)} ${f(by)} Q${f(b[0] - side * 3)} ${f((b[1] + by) / 2)} ${f(b[0])} ${f(b[1])}Z`)
      }
    }
    // end finial
    fills.push(`M${f(x1)} ${f(mid - 2.6)} a2.6 2.6 0 1 0 0.01 0Z`)
  }
  // centre lozenge
  fills.push(`M${half} ${f(mid - 9)} L${half + 8} ${mid} L${half} ${f(mid + 9)} L${half - 8} ${mid}Z`)
  return { width, height, strokes, fills }
}
