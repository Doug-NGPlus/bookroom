import { useId } from 'react'
import { ensureSymbol } from './sprite'

const BEADS = Array.from({ length: 44 }, (_, i) => (i / 44) * Math.PI * 2)

/**
 * A gilded medal with an embossed heraldic lion, made with SVG lighting
 * filters — the look of 3D with no WebGL. Static; painted once.
 * Also serves as the fallback for <GildedCrest3D>.
 */
export function EmbossedLion({ size = 240, className, title }: { size?: number; className?: string; title?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const lion = ensureSymbol('lion-rampant-mono')
  const id = (s: string) => `${s}-${uid}`
  return (
    <svg
      className={className ? `decor-embossed ${className}` : 'decor-embossed'}
      width={size}
      height={size}
      viewBox="0 0 200 200"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <radialGradient id={id('disc')} cx="38%" cy="32%" r="80%">
          <stop offset="0" stopColor="#f6dd98" />
          <stop offset="0.45" stopColor="#d2a24a" />
          <stop offset="0.85" stopColor="#8f6522" />
          <stop offset="1" stopColor="#6b4a14" />
        </radialGradient>
        <radialGradient id={id('field')} cx="50%" cy="40%" r="65%">
          <stop offset="0" stopColor="#c99a45" />
          <stop offset="1" stopColor="#8a6420" />
        </radialGradient>
        <filter id={id('emboss')} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="blur" />
          <feDiffuseLighting in="blur" surfaceScale="3.5" diffuseConstant="1.05" lightingColor="#ffffff" result="diffuse">
            <feDistantLight azimuth="225" elevation="42" />
          </feDiffuseLighting>
          <feSpecularLighting in="blur" surfaceScale="3.5" specularConstant="0.85" specularExponent="18" lightingColor="#fff2cc" result="spec">
            <feDistantLight azimuth="225" elevation="48" />
          </feSpecularLighting>
          <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
          <feComposite in="SourceGraphic" in2="diffuse" operator="arithmetic" k1="1.15" k2="0" k3="0" k4="0" result="lit" />
          <feComposite in="lit" in2="specIn" operator="arithmetic" k1="0" k2="1" k3="0.9" k4="0" result="shine" />
          <feComposite in="shine" in2="SourceAlpha" operator="in" result="relief" />
          <feDropShadow dx="1.2" dy="1.6" stdDeviation="1" floodColor="#3b2410" floodOpacity="0.55" />
        </filter>
        <filter id={id('sunk')} x="-5%" y="-5%" width="110%" height="110%">
          <feOffset dx="-1" dy="-1.4" in="SourceAlpha" result="o" />
          <feGaussianBlur in="o" stdDeviation="1.6" result="b" />
          <feComposite in="SourceAlpha" in2="b" operator="out" result="edge" />
          <feFlood floodColor="#3b2410" floodOpacity="0.6" />
          <feComposite in2="edge" operator="in" result="shadow" />
          <feMerge>
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="shadow" />
          </feMerge>
        </filter>
      </defs>
      {/* outer disc + raised rim */}
      <circle cx="100" cy="100" r="97" fill={`url(#${id('disc')})`} />
      <circle cx="100" cy="100" r="95" fill="none" stroke="#fbe6a8" strokeOpacity="0.7" strokeWidth="1.2" />
      <circle cx="100" cy="100" r="88.5" fill="none" stroke="#5a3a10" strokeOpacity="0.55" strokeWidth="1.2" />
      {/* bead ring */}
      <g fill="#f0d184" stroke="#6b4a14" strokeWidth="0.6">
        {BEADS.map((a) => (
          <circle key={a} cx={100 + Math.cos(a) * 83} cy={100 + Math.sin(a) * 83} r="2.3" />
        ))}
      </g>
      {/* sunken field */}
      <circle cx="100" cy="100" r="77" fill={`url(#${id('field')})`} filter={`url(#${id('sunk')})`} />
      {/* embossed lion */}
      <g filter={`url(#${id('emboss')})`} style={{ color: '#d8ab55' }}>
        <svg x="38" y="31" width="124" height="138">
          <use href={`#${lion}`} />
        </svg>
      </g>
    </svg>
  )
}
