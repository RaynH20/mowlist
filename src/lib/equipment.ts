// ============================================
// Pro equipment + customer gate/slope info
// ============================================
// Equipment-aware matching (supabase/migrations/32_equipment_matching.sql).
// The matching RULES live in SQL (ml_equipment_fits); this file only holds
// the labels and small display helpers the app uses.

import { supabase } from './supabase'

export type EquipmentId =
  | 'push_mower'
  | 'walk_behind_mower'
  | 'riding_mower'
  | 'zero_turn_mower'
  | 'string_trimmer'
  | 'edger'
  | 'leaf_blower'
  | 'hedge_trimmer'

export interface EquipmentOption {
  id: EquipmentId
  label: string
  /** Short label for the compact one-line summary */
  short: string
  icon: string
  isMower: boolean
}

// Order here = order in the pro's checklist and in the summary line.
export const EQUIPMENT_OPTIONS: EquipmentOption[] = [
  { id: 'push_mower', label: 'Push mower', short: 'Push mower', icon: '🌱', isMower: true },
  { id: 'walk_behind_mower', label: 'Self-propelled / walk-behind mower', short: 'Walk-behind', icon: '🚶', isMower: true },
  { id: 'riding_mower', label: 'Riding mower', short: 'Riding', icon: '🚜', isMower: true },
  { id: 'zero_turn_mower', label: 'Zero-turn mower', short: 'Zero-turn', icon: '🏎️', isMower: true },
  { id: 'string_trimmer', label: 'String trimmer', short: 'Trimmer', icon: '🧵', isMower: false },
  { id: 'edger', label: 'Edger', short: 'Edger', icon: '✂️', isMower: false },
  { id: 'leaf_blower', label: 'Leaf blower', short: 'Blower', icon: '🍃', isMower: false },
  { id: 'hedge_trimmer', label: 'Hedge trimmer', short: 'Hedge trimmer', icon: '🌳', isMower: false },
]

const EQUIPMENT_BY_ID: Record<string, EquipmentOption> = EQUIPMENT_OPTIONS.reduce(
  (acc, e) => ({ ...acc, [e.id]: e }),
  {} as Record<string, EquipmentOption>
)

export function isRiderMower(id: string): boolean {
  return id === 'riding_mower' || id === 'zero_turn_mower'
}

/**
 * Compact one-liner for customers, e.g. "Zero-turn 52in · Push mower · Trimmer".
 * The deck size goes on the first riding / zero-turn mower listed.
 * Returns '' when the pro hasn't listed any equipment.
 */
export function formatEquipmentLine(
  equipment: string[] | null | undefined,
  maxDeckInches?: number | null,
  hasTrailer?: boolean | null
): string {
  if (!Array.isArray(equipment) || equipment.length === 0) return ''
  const owned = new Set(equipment)
  let deckUsed = false
  const parts = EQUIPMENT_OPTIONS.filter((e) => owned.has(e.id)).map((e) => {
    if (isRiderMower(e.id) && maxDeckInches && !deckUsed) {
      deckUsed = true
      return `${e.short} ${maxDeckInches}in`
    }
    return e.short
  })
  if (hasTrailer && EQUIPMENT_OPTIONS.some((e) => owned.has(e.id) && isRiderMower(e.id))) parts.push('Brings riding mower')
  return parts.join(' · ')
}

// ---- Customer gate / slope question ---------------------------------------

/** What's stored in bookings.gate_access. */
export type GateAccess = 'none' | 'under_36' | '36_48' | 'over_48' | 'not_sure'

export const GATE_WIDTH_OPTIONS: { id: Exclude<GateAccess, 'none'>; label: string }[] = [
  { id: 'under_36', label: 'Under 36 in' },
  { id: '36_48', label: '36–48 in' },
  { id: 'over_48', label: 'Over 48 in' },
  { id: 'not_sure', label: 'Not sure' },
]

export function isGateAccess(v: unknown): v is GateAccess {
  return v === 'none' || v === 'under_36' || v === '36_48' || v === 'over_48' || v === 'not_sure'
}

const GATE_SHORT: Record<string, string> = {
  under_36: 'Gate under 36 in',
  '36_48': 'Gate ~36–48 in',
  over_48: 'Gate over 48 in',
  not_sure: 'Gate (width unknown)',
}

/**
 * Short line for pros, e.g. "Gate ~36–48 in · Slopes". Returns '' when there's
 * no gate and no slopes (or the booking predates the question).
 */
export function formatGateSlope(gate: string | null | undefined, steepSlope: boolean | null | undefined): string {
  const parts: string[] = []
  if (gate && GATE_SHORT[gate]) parts.push(GATE_SHORT[gate])
  if (steepSlope) parts.push('Slopes')
  return parts.join(' · ')
}

/** Customer-facing wording for the review screen. */
export function describeGateForCustomer(gate: string | null | undefined): string {
  if (!gate || gate === 'none') return 'No gate'
  const opt = GATE_WIDTH_OPTIONS.find((o) => o.id === gate)
  return opt ? `Behind a gate (${opt.label.toLowerCase()})` : 'Behind a gate'
}

// ---- Lookups ---------------------------------------------------------------

export interface ProEquipment {
  equipment: string[] | null
  max_deck_inches: number | null
  has_trailer: boolean | null
}

/**
 * Fetch equipment for a set of pros. Kept separate from the main pro-name
 * queries on purpose: if migration 32 hasn't been run yet these columns don't
 * exist, and this quietly returns an empty map instead of breaking the page.
 */
export async function fetchProEquipment(providerIds: string[]): Promise<Map<string, ProEquipment>> {
  const ids = [...new Set(providerIds.filter(Boolean))]
  const map = new Map<string, ProEquipment>()
  if (ids.length === 0) return map
  try {
    const { data, error } = await (supabase as any)
      .from('provider_profiles')
      .select('id, equipment, max_deck_inches, has_trailer')
      .in('id', ids)
    if (error || !Array.isArray(data)) return map
    for (const row of data) {
      map.set(row.id, {
        equipment: Array.isArray(row.equipment) ? row.equipment : null,
        max_deck_inches: row.max_deck_inches ?? null,
        has_trailer: row.has_trailer ?? null,
      })
    }
  } catch {
    // ignore — equipment is decoration only
  }
  return map
}

/** True when a Supabase error means a column doesn't exist yet (migration not run). */
export function isMissingColumnError(error: any): boolean {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '')
  return code === 'PGRST204' || code === '42703' || /column .* does not exist|could not find the .* column/i.test(msg)
}

export { EQUIPMENT_BY_ID }
