// Customer profile pictures: a preset icon ("preset:<id>") or an uploaded
// photo URL. Shared by Account Settings and the dashboard sidebar.

export const PRESET_AVATARS = [
  { id: 'house-1', emoji: '🏡', label: 'House' },
  { id: 'tree-1', emoji: '🌳', label: 'Tree' },
  { id: 'flower-1', emoji: '🌸', label: 'Flower' },
  { id: 'sun-1', emoji: '☀️', label: 'Sun' },
  { id: 'mountain-1', emoji: '⛰️', label: 'Mountain' },
  { id: 'beach-1', emoji: '🏖️', label: 'Beach' },
  { id: 'cactus-1', emoji: '🌵', label: 'Cactus' },
  { id: 'leaf-1', emoji: '🍃', label: 'Leaf' },
  { id: 'dog-1', emoji: '🐕', label: 'Dog' },
  { id: 'cat-1', emoji: '🐈', label: 'Cat' },
  { id: 'balloon-1', emoji: '🎈', label: 'Balloon' },
  { id: 'star-1', emoji: '⭐', label: 'Star' },
]

/** Fired after the customer saves their profile, so the sidebar updates. */
export const PROFILE_UPDATED_EVENT = 'ml-profile-updated'

export function Avatar({ url, name, className = 'w-9 h-9', textClass = 'text-sm', emojiClass = 'text-lg' }: {
  url: string | null | undefined
  name?: string | null
  className?: string
  textClass?: string
  emojiClass?: string
}) {
  if (url && url.startsWith('preset:')) {
    const preset = PRESET_AVATARS.find((p) => `preset:${p.id}` === url)
    return (
      <span className={`${className} rounded-full bg-white/25 flex items-center justify-center flex-shrink-0 ${emojiClass}`} role="img" aria-label={preset?.label || 'Profile icon'}>
        {preset?.emoji || '👤'}
      </span>
    )
  }
  if (url) {
    return <img src={url} alt={name || 'Profile photo'} className={`${className} rounded-full object-cover flex-shrink-0`} />
  }
  const initials = (name || '?').split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase()
  return (
    <span className={`${className} rounded-full bg-white/20 text-white font-semibold flex items-center justify-center flex-shrink-0 ${textClass}`}>
      {initials}
    </span>
  )
}
