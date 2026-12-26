/**
 * Small heads-up chips for a job a pro hasn't claimed yet (Job Board card and
 * the 60-second offer). They come from three yes/no flags only — the gate
 * code and the customer's own words are shown after the pro accepts.
 */
export default function EntryFlagChips({
  petsInYard,
  lockedGate,
  overgrown,
  className = '',
}: {
  petsInYard?: boolean | null
  lockedGate?: boolean | null
  overgrown?: boolean | null
  className?: string
}) {
  const chips: { key: string; icon: string; label: string }[] = []
  if (petsInYard) chips.push({ key: 'pets', icon: '🐶', label: 'Pet in yard' })
  if (lockedGate) chips.push({ key: 'gate', icon: '🔒', label: 'Locked gate' })
  if (overgrown) chips.push({ key: 'tall', icon: '🌱', label: 'Customer says overgrown' })
  if (chips.length === 0) return null
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-full text-xs font-semibold"
        >
          <span aria-hidden="true">{c.icon}</span>
          {c.label}
        </span>
      ))}
    </div>
  )
}
