import { useId } from 'react'

// MowList brand logo (Rubik slant): map pin with the grass cut out,
// slanted "Mow", upright "List", and a grass blade as the dot on the i.
// Colors match the final logo sheet.
export const BRAND = {
  deepGreen: '#1F5135',
  lawnGreen: '#2E7D46',
  brightGreen: '#3E9B55',
  proBlue: '#1E40AF',
  brightBlue: '#3B82F6',
} as const

const PIN = 'M50 4 C30 4 16 19 16 38 C16 62 50 96 50 96 C50 96 84 62 84 38 C84 19 70 4 50 4 Z'
const TUFT =
  'M33 52 Q34 36 30 26 Q42 36 42 52 Z M44 52 Q46 30 50 18 Q54 30 56 52 Z M58 52 Q58 36 70 26 Q66 36 67 52 Z'

type Variant = 'light' | 'dark' | 'white'

const COLORS: Record<Variant, { pin: string; mow: string; list: string; blade: string }> = {
  // On white or light backgrounds
  light: { pin: BRAND.deepGreen, mow: BRAND.lawnGreen, list: BRAND.deepGreen, blade: BRAND.lawnGreen },
  // On black or dark grey backgrounds
  dark: { pin: BRAND.brightGreen, mow: BRAND.brightGreen, list: '#FFFFFF', blade: BRAND.brightGreen },
  // One color, on any colored background (green or blue sidebars, photos)
  white: { pin: '#FFFFFF', mow: '#FFFFFF', list: '#FFFFFF', blade: '#FFFFFF' },
}

/** The map pin on its own, with the grass cut out (see-through). */
export function LogoPin({ color, className = '' }: { color: string; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <defs>
        <mask id={`ml-hole-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect x="0" y="0" width="100" height="100" fill="white" />
          <path d={TUFT} fill="black" />
          <rect x="30" y="50" width="40" height="5" rx="2.5" fill="black" />
        </mask>
      </defs>
      <path d={PIN} fill={color} mask={`url(#ml-hole-${id})`} />
    </svg>
  )
}

/** Rounded-square app icon: white pin in a green (or blue, for Pro) square. */
export function AppIcon({ pro = false, className = 'w-8 h-8' }: { pro?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 100 100" className={`flex-shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <defs>
        <mask id={`ml-ihole-${id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <rect x="0" y="0" width="100" height="100" fill="white" />
          <path d={TUFT} fill="black" />
          <rect x="30" y="50" width="40" height="5" rx="2.5" fill="black" />
        </mask>
      </defs>
      <rect x="0" y="0" width="100" height="100" rx="22" fill={pro ? BRAND.proBlue : BRAND.deepGreen} />
      <g transform="translate(20 21) scale(0.6)">
        <path d={PIN} fill="#FFFFFF" mask={`url(#ml-ihole-${id})`} />
      </g>
    </svg>
  )
}

/**
 * Full logo. Size it with a font-size class (text-2xl etc.).
 * variant: 'light' on white, 'dark' on black or dark grey, 'white' on green/blue/photos.
 */
export default function Logo({
  variant = 'light',
  pro = false,
  suffix,
  className = 'text-2xl',
}: {
  variant?: Variant
  pro?: boolean
  /** Extra plain word after the logo, e.g. "Admin" */
  suffix?: string
  className?: string
}) {
  const c = COLORS[variant]
  const label = pro ? 'MowList Pro' : suffix ? `MowList ${suffix}` : 'MowList'
  const tag =
    variant === 'white'
      ? { color: '#FFFFFF', background: 'transparent', border: '0.09em solid #FFFFFF', padding: '0.21em 0.46em' }
      : {
          color: '#FFFFFF',
          background: variant === 'dark' ? BRAND.brightBlue : BRAND.proBlue,
          border: 'none',
          padding: '0.3em 0.55em',
        }
  return (
    <span
      role="img"
      aria-label={label}
      className={`inline-flex items-center leading-none whitespace-nowrap ${className}`}
      style={{ gap: '0.08em', fontFamily: "Rubik, ui-sans-serif, system-ui, sans-serif", fontWeight: 800, letterSpacing: '-0.02em' }}
    >
      <LogoPin color={c.pin} className="w-[0.95em] h-[0.95em] flex-shrink-0" />
      <span aria-hidden="true">
        <span style={{ fontStyle: 'italic', color: c.mow }}>Mow</span>
        <span style={{ color: c.list }}>
          L
          <span style={{ position: 'relative', display: 'inline-block' }}>
            ı
            <svg
              viewBox="0 0 20 36"
              preserveAspectRatio="none"
              aria-hidden="true"
              focusable="false"
              style={{
                position: 'absolute',
                left: 'calc(50% + 0.0125em)',
                top: '-0.11em',
                width: '0.22em',
                height: '0.36em',
                transform: 'translateX(-50%)',
              }}
            >
              <path d="M1 36 C0 20 6 7 19 0 C15 10 17 24 19 36 Z" fill={c.blade} />
            </svg>
          </span>
          st
        </span>
      </span>
      {pro && (
        <span
          aria-hidden="true"
          style={{
            marginLeft: '0.2em',
            fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
            fontStyle: 'normal',
            fontWeight: 700,
            fontSize: '0.3em',
            letterSpacing: '0.08em',
            borderRadius: '0.3em',
            alignSelf: 'center',
            ...tag,
          }}
        >
          PRO
        </span>
      )}
      {suffix && !pro && (
        <span aria-hidden="true" className="ml-[0.25em] font-bold" style={{ fontFamily: 'ui-sans-serif, system-ui, sans-serif', letterSpacing: 0, color: c.list, fontWeight: 600, fontSize: '0.8em' }}>
          {suffix}
        </span>
      )}
    </span>
  )
}
