// Entry tags + follow-up answers the customer gives at booking (step 4).
//
// Saved in bookings.entry_details (migration 38). Only the customer, the
// assigned pro and admins can read that column (bookings row security).
// Before a pro claims a job, the Job Board and the 60-second offer only get
// three yes/no flags (pets in yard, locked gate, customer says overgrown).
//
// The gate code is sent in entry_details.gate_code when booking, but the
// database moves it into booking_gate_codes (migration 42) before saving. The
// assigned pro can read it only on the job's day until the job is sent for
// review; it never goes in `notes`.

export type GateAccessHow = 'unlocked' | 'code' | 'home' | 'call'
export type PetsDuringVisit = 'inside' | 'yard_dog' | 'yard_other'

export interface EntryDetails {
  locked_gate?: { access?: GateAccessHow | '' }
  gate_code?: string
  pets?: PetsDuringVisit | ''
  overgrown?: boolean
  water?: { where?: string }
  fragile?: { where?: string }
  obstacles?: { where?: string }
  call_first?: boolean
}

/** Tag ids used on the booking form (and in old "Tags: …" notes). */
export const ENTRY_TAGS = [
  { id: 'locked_gate', label: 'Locked gate', icon: '🔒' },
  { id: 'pets', label: 'Pets on property', icon: '🐶' },
  { id: 'overgrown_grass', label: 'Overgrown / tall grass', icon: '🌱' },
  { id: 'water_features', label: 'Water features', icon: '💧' },
  { id: 'fragile', label: 'Fragile landscaping', icon: '🌷' },
  { id: 'obstacles', label: 'Obstacles to avoid', icon: '⚠️' },
  { id: 'call_first', label: 'Call before arriving', icon: '📞' },
] as const

/** Old tag ids that may still be in saved drafts / notes. */
export const LEGACY_TAG_LABELS: Record<string, string> = {
  hills_slopes: 'Steep slopes / hills',
}

export function tagLabel(id: string): string {
  return ENTRY_TAGS.find((t) => t.id === id)?.label ?? LEGACY_TAG_LABELS[id] ?? id
}

export const GATE_HOW_OPTIONS: { id: GateAccessHow; label: string }[] = [
  { id: 'unlocked', label: "I'll leave it unlocked" },
  { id: 'code', label: 'Gate code' },
  { id: 'home', label: 'Someone will be home' },
  { id: 'call', label: 'Call me when you arrive' },
]

export const PETS_OPTIONS: { id: PetsDuringVisit; label: string }[] = [
  { id: 'inside', label: 'Inside' },
  { id: 'yard_dog', label: 'In the yard — dog' },
  { id: 'yard_other', label: 'In the yard — other' },
]

const WHERE_TAGS: { tag: string; key: 'water' | 'fragile' | 'obstacles'; label: string }[] = [
  { tag: 'water_features', key: 'water', label: 'Water features' },
  { tag: 'fragile', key: 'fragile', label: 'Fragile landscaping' },
  { tag: 'obstacles', key: 'obstacles', label: 'Obstacles' },
]

/** Form state for the follow-ups (kept even when a tag is un-ticked, so re-ticking restores it). */
export interface EntryForm {
  gateHow: GateAccessHow | ''
  gateCode: string
  pets: PetsDuringVisit | ''
  waterWhere: string
  fragileWhere: string
  obstaclesWhere: string
}

export const EMPTY_ENTRY_FORM: EntryForm = {
  gateHow: '', gateCode: '', pets: '', waterWhere: '', fragileWhere: '', obstaclesWhere: '',
}

const clean = (s: string, max = 200) => s.replace(/\s+/g, ' ').trim().slice(0, max)

/** What gets saved to bookings.entry_details — only for tags that are ticked. */
export function buildEntryDetails(tags: string[], f: EntryForm): EntryDetails {
  const out: EntryDetails = {}
  if (tags.includes('locked_gate')) {
    out.locked_gate = { access: f.gateHow || '' }
    const code = clean(f.gateCode, 40)
    if (f.gateHow === 'code' && code) out.gate_code = code
  }
  if (tags.includes('pets')) out.pets = f.pets || ''
  if (tags.includes('overgrown_grass')) out.overgrown = true
  const where: Record<'water' | 'fragile' | 'obstacles', string> = {
    water: f.waterWhere, fragile: f.fragileWhere, obstacles: f.obstaclesWhere,
  }
  for (const w of WHERE_TAGS) {
    if (tags.includes(w.tag)) out[w.key] = { where: clean(where[w.key]) }
  }
  if (tags.includes('call_first')) out.call_first = true
  return out
}

function gateHowText(d: EntryDetails, withCode: boolean, gate?: GateCodeView): string {
  const how = d.locked_gate?.access
  if (how === 'code') {
    if (withCode && gate?.code) return `Gate code: ${gate.code}`
    if (withCode && gate?.note) return gate.note
    return 'Gate code (shown in the job’s Access & yard box)'
  }
  const opt = GATE_HOW_OPTIONS.find((o) => o.id === how)
  return opt ? opt.label.replace("I'll", 'Customer will').replace('Call me', 'Call the customer') : 'Ask the customer'
}

function petsText(p: EntryDetails['pets']): string {
  return PETS_OPTIONS.find((o) => o.id === p)?.label ?? 'Not sure where'
}

/**
 * Human-readable lines for `notes` (older screens show notes as-is).
 * NEVER includes the gate code.
 */
export function entryNotesLines(tags: string[], d: EntryDetails): string[] {
  const lines: string[] = []
  if (tags.length) lines.push('Tags: ' + tags.map(tagLabel).join(', '))
  if (d.locked_gate) lines.push('Locked gate: ' + gateHowText(d, false))
  if (d.pets !== undefined) lines.push('Pets during the visit: ' + petsText(d.pets))
  for (const w of WHERE_TAGS) {
    const where = d[w.key]?.where
    if (where) lines.push(`${w.label}: ${where}`)
  }
  return lines
}

/** True when the pet will be loose in the yard (or the customer didn't say). */
export function petsInYard(d: EntryDetails | null | undefined): boolean {
  if (!d || d.pets === undefined) return false
  return d.pets !== 'inside'
}

export function parseEntryDetails(v: unknown): EntryDetails | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const d = v as EntryDetails
  return Object.keys(d).length ? d : null
}

/** The gate code as the pro may see it right now (code, or why it's hidden). */
export interface GateCodeView { code?: string | null; note?: string }

const GATE_CODE_OPEN = new Set(['booked', 'provider_assigned', 'on_the_way', 'arrived', 'in_progress', 'mowing'])

/** Today's date in Wilkes-Barre, YYYY-MM-DD (the same day the database uses). */
export function todayInWilkesBarre(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
}

/** Why the pro can't see the gate code right now, if they can't. */
export function gateCodeHiddenNote(status: string, scheduledDate?: string | null): string {
  if (!GATE_CODE_OPEN.has(status)) return 'Gate code hidden now that the job is done'
  if (scheduledDate && scheduledDate > todayInWilkesBarre()) return 'Gate code shows on the day of the job'
  return 'Gate code: ask the customer'
}

/** Rows for the assigned pro's "Access & yard" box. */
export function accessRowsForPro(d: EntryDetails, gate?: GateCodeView): { icon: string; label: string; value: string; strong?: boolean }[] {
  const rows: { icon: string; label: string; value: string; strong?: boolean }[] = []
  if (d.locked_gate) rows.push({ icon: '🔒', label: 'Getting in', value: gateHowText(d, true, gate), strong: d.locked_gate.access === 'code' && !!gate?.code })
  if (d.pets !== undefined) rows.push({ icon: '🐶', label: 'Pets', value: petsText(d.pets), strong: petsInYard(d) })
  if (d.overgrown) rows.push({ icon: '🌱', label: 'Grass', value: 'Customer said the lawn is overgrown' })
  for (const w of WHERE_TAGS) {
    const where = d[w.key]
    if (where) rows.push({ icon: w.key === 'water' ? '💧' : w.key === 'fragile' ? '🌷' : '⚠️', label: w.label, value: where.where || 'Ask the customer where' })
  }
  if (d.call_first) rows.push({ icon: '📞', label: 'Call first', value: 'Call the customer before you arrive' })
  return rows
}
