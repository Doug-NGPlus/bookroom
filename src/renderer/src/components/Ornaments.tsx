/** Original heraldic ornaments drawn for Bookroom: a lion's-head crest and filigree scrollwork. */

const MANE_PETALS = Array.from({ length: 18 }, (_, i) => (i * 360) / 18)

export function LionCrest({ size = 64, className }: { size?: number; className?: string }) {
  return (
    <svg className={className ? `lion ${className}` : 'lion'} width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <radialGradient id="lion-mane" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stopColor="#e9c977" />
          <stop offset="70%" stopColor="#c08d33" />
          <stop offset="100%" stopColor="#8a6420" />
        </radialGradient>
        <radialGradient id="lion-face" cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#f6dfa0" />
          <stop offset="100%" stopColor="#d3a54b" />
        </radialGradient>
      </defs>
      {/* outer filigree ring */}
      <circle cx="60" cy="60" r="57" fill="none" stroke="#b8892f" strokeWidth="1.5" />
      <circle cx="60" cy="60" r="53" fill="none" stroke="#b8892f" strokeWidth="0.8" strokeDasharray="2 3" />
      {/* mane: overlapping flame-shaped locks */}
      <g transform="translate(60 62)">
        {MANE_PETALS.map((angle) => (
          <path
            key={angle}
            transform={`rotate(${angle})`}
            d="M0 -46 C 9 -40 11 -30 6 -20 L -6 -20 C -11 -30 -9 -40 0 -46 Z"
            fill="url(#lion-mane)"
            stroke="#6b4a14"
            strokeWidth="1"
          />
        ))}
        <circle r="27" fill="#a8792a" stroke="#6b4a14" strokeWidth="1" />
      </g>
      {/* ears */}
      <circle cx="43" cy="40" r="7" fill="#d3a54b" stroke="#6b4a14" strokeWidth="1.2" />
      <circle cx="77" cy="40" r="7" fill="#d3a54b" stroke="#6b4a14" strokeWidth="1.2" />
      <circle cx="43" cy="40" r="3.2" fill="#8a5a1c" />
      <circle cx="77" cy="40" r="3.2" fill="#8a5a1c" />
      {/* face */}
      <path
        d="M60 37 C 74 37 82 47 82 59 C 82 72 74 84 60 88 C 46 84 38 72 38 59 C 38 47 46 37 60 37 Z"
        fill="url(#lion-face)"
        stroke="#6b4a14"
        strokeWidth="1.3"
      />
      {/* brow */}
      <path d="M47 53 Q 53 49 58 53 M62 53 Q 67 49 73 53" fill="none" stroke="#6b4a14" strokeWidth="1.6" strokeLinecap="round" />
      {/* eyes */}
      <path d="M48 57 Q 53 54 57 57 Q 53 60 48 57 Z" fill="#3b2410" />
      <path d="M63 57 Q 67 54 72 57 Q 67 60 63 57 Z" fill="#3b2410" />
      {/* nose bridge and nose */}
      <path d="M57 58 L 56 68 M63 58 L 64 68" stroke="#a8792a" strokeWidth="1.2" fill="none" />
      <path d="M53 68 Q 60 64 67 68 L 60 75 Z" fill="#5a3412" stroke="#3b2410" strokeWidth="1" strokeLinejoin="round" />
      {/* muzzle */}
      <circle cx="54.5" cy="77" r="5.5" fill="#f3dca0" stroke="#a8792a" strokeWidth="0.9" />
      <circle cx="65.5" cy="77" r="5.5" fill="#f3dca0" stroke="#a8792a" strokeWidth="0.9" />
      <path d="M60 75 L 60 80 M55 83 Q 60 86 65 83" fill="none" stroke="#3b2410" strokeWidth="1.3" strokeLinecap="round" />
      {/* whisker dots */}
      <g fill="#8a5a1c">
        <circle cx="52" cy="76" r="0.9" />
        <circle cx="55" cy="79" r="0.9" />
        <circle cx="68" cy="76" r="0.9" />
        <circle cx="65" cy="79" r="0.9" />
      </g>
    </svg>
  )
}

/** A symmetrical gold scroll used between headings and content. */
export function Filigree({ className }: { className?: string }) {
  const half = (
    <path
      d="M100 14 C 88 14 80 6 70 8 C 62 10 62 20 69 20 C 74 20 74 14 70 14 M70 8 C 56 2 40 16 26 12 C 18 10 14 4 8 8 C 4 11 6 16 10 15 M40 13 C 34 20 24 22 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  )
  return (
    <svg className={className ? `filigree ${className}` : 'filigree'} viewBox="0 0 200 28" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      {half}
      <g transform="translate(200 0) scale(-1 1)">{half}</g>
      <path d="M100 6 L 106 14 L 100 22 L 94 14 Z" fill="currentColor" />
      <circle cx="100" cy="14" r="2" fill="var(--parchment, #f6efdf)" />
    </svg>
  )
}
