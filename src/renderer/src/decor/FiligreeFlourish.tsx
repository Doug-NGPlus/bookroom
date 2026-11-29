import { useMemo } from 'react'
import { makeFiligree, type FiligreeOptions } from './filigree'
import { useMotionAllowed, type DecorMotion } from './motion'

/**
 * A procedurally generated gold scroll. With motion allowed it "draws itself
 * in" once (≈1.8 s, CSS only, then idle — zero ongoing cost). Under
 * prefers-reduced-motion it simply appears.
 */
export function FiligreeFlourish({
  className,
  motion = 'auto',
  strokeWidth = 1.9,
  ...opts
}: FiligreeOptions & { className?: string; motion?: DecorMotion; strokeWidth?: number }) {
  const shape = useMemo(() => makeFiligree(opts), [opts.width, opts.height, opts.curls, opts.turns, opts.buds]) // eslint-disable-line react-hooks/exhaustive-deps
  const animate = useMotionAllowed(motion)
  return (
    <svg
      className={['decor-flourish', animate ? 'is-drawing' : '', className].filter(Boolean).join(' ')}
      viewBox={`0 0 ${shape.width} ${shape.height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      focusable="false"
    >
      <g fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
        {shape.strokes.map((d, i) => (
          <path key={i} d={d} pathLength={1} style={{ animationDelay: `${(i % (shape.strokes.length / 2)) * 90}ms` }} />
        ))}
      </g>
      <g fill="currentColor" className="decor-flourish-fills">
        {shape.fills.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
    </svg>
  )
}
