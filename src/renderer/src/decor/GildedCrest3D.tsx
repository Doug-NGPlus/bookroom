import { useEffect, useRef, useState } from 'react'
import { EmbossedLion } from './EmbossedLion'
import { useMotionAllowed, type DecorMotion } from './motion'

/**
 * A gilded three.js lion medal that sways very slowly while a glint drifts
 * across it. three.js is code-split and loaded only when this mounts.
 *
 * Always shows the static <EmbossedLion> first; the 3D canvas replaces it once
 * ready. Falls back permanently to the static medal when WebGL is unavailable,
 * the GPU context is lost, or `fallback` is set. With reduced motion it renders
 * a single still frame (no animation loop at all).
 */
export function GildedCrest3D({
  size = 300,
  motion = 'auto',
  fallback = false,
  className,
  title = 'Bookroom lion crest'
}: {
  size?: number
  motion?: DecorMotion
  fallback?: boolean
  className?: string
  title?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'static' | '3d' | 'failed'>('static')
  const animate = useMotionAllowed(motion)

  useEffect(() => {
    const el = host.current
    if (fallback || !el) return
    let disposed = false
    let dispose: (() => void) | undefined
    import('./crest3d')
      .then((m) =>
        m.mountCrest(el, {
          size,
          animate,
          onReady: () => !disposed && setState('3d'),
          onLost: () => !disposed && setState('failed')
        })
      )
      .then((d) => {
        if (disposed) d()
        else dispose = d
      })
      .catch(() => !disposed && setState('failed'))
    return () => {
      disposed = true
      dispose?.()
      setState('static')
    }
  }, [size, animate, fallback])

  const show3d = state === '3d' && !fallback
  return (
    <div
      ref={host}
      className={['decor-crest3d', show3d ? 'is-3d' : '', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
      role="img"
      aria-label={title}
    >
      <EmbossedLion size={size} className="decor-crest3d-fallback" />
    </div>
  )
}
