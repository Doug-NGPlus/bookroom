import { useEffect, useState } from 'react'

/** 'auto' follows the OS "reduce motion" setting; 'off' never animates. */
export type DecorMotion = 'auto' | 'off'

const QUERY = '(prefers-reduced-motion: reduce)'

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches)
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return
    const mq = matchMedia(QUERY)
    const onChange = () => setReduced(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return reduced
}

/** True when an ornament may animate. */
export function useMotionAllowed(motion: DecorMotion = 'auto'): boolean {
  const reduced = usePrefersReducedMotion()
  return motion === 'auto' && !reduced
}
