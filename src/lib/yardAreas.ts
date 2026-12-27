// Parts of the yard a customer can ask to have mowed. The pro takes a Before
// and an After photo of each one (see migration 44_yard_areas_and_tips.sql).

export type YardAreaId = 'front' | 'back' | 'side'

export const YARD_AREAS: { id: YardAreaId; label: string; short: string }[] = [
  { id: 'front', label: 'Front yard', short: 'Front' },
  { id: 'back', label: 'Back yard', short: 'Back' },
  { id: 'side', label: 'Side yard', short: 'Side' },
]

export const DEFAULT_YARD_AREAS: YardAreaId[] = ['front', 'back']

const ORDER: YardAreaId[] = ['front', 'back', 'side']

/** Valid areas in a fixed order (front, back, side). Unknown values are dropped. */
export function normalizeAreas(raw: unknown): YardAreaId[] {
  if (!Array.isArray(raw)) return []
  const set = new Set(raw.filter((a): a is YardAreaId => ORDER.includes(a as YardAreaId)))
  return ORDER.filter((a) => set.has(a))
}

export function areaLabel(id: string | null | undefined): string {
  return YARD_AREAS.find((a) => a.id === id)?.label ?? 'Lawn'
}

export function areasSummary(raw: unknown): string {
  const a = normalizeAreas(raw)
  if (!a.length) return ''
  return a.map((x) => YARD_AREAS.find((y) => y.id === x)!.short).join(', ')
}

/** One mowing photo slot per booked area. A single (or unknown) area keeps the
 * old single "Lawn Mowing" slot, keyed 'base', so older jobs look the same. */
export interface MowSlot {
  key: string
  area: YardAreaId | null
  label: string
}

export function mowSlots(raw: unknown): MowSlot[] {
  const areas = normalizeAreas(raw)
  if (areas.length <= 1) return [{ key: 'base', area: areas[0] ?? null, label: 'Lawn Mowing' }]
  return areas.map((a, i) => ({ key: i === 0 ? 'base' : `area:${a}`, area: a, label: `Mowing: ${areaLabel(a)}` }))
}

/** Does a mowing photo (addon_id empty) belong to this area slot? Photos
 * taken before areas existed have no area and count for the first slot. */
export function photoInSlot(
  p: { addon_id?: string | null; area?: string | null },
  slot: MowSlot,
  firstArea: YardAreaId | null,
): boolean {
  if (p.addon_id) return false
  if (slot.area === null) return true
  if (p.area) return p.area === slot.area
  return slot.area === firstArea
}
