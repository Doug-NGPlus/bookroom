import { DecorUse } from './sprite'

/**
 * A large, very faint heraldic lion behind page content (like a watermark in
 * fine paper). Place inside a `position: relative` container. It never takes
 * pointer events and is hidden from assistive tech.
 * Keep opacity ≤ 0.07 so text contrast is unaffected.
 */
export function LionWatermark({
  pose = 'shaded',
  opacity = 0.06,
  size = '46vh',
  placement = 'bottom-right'
}: {
  pose?: 'rampant' | 'shaded' | 'passant'
  opacity?: number
  size?: string
  placement?: 'bottom-right' | 'center' | 'top-right'
}) {
  const art = pose === 'shaded' ? 'lion-shaded-mono' : pose === 'passant' ? 'lion-passant-mono' : 'lion-rampant-mono'
  return (
    <div className={`decor-watermark decor-watermark-${placement}`} style={{ opacity, ['--decor-wm' as string]: size }} aria-hidden="true">
      <DecorUse art={art} />
    </div>
  )
}
