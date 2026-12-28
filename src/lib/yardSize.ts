// Yard size helpers: the booking page's "Not sure of your size?" questions,
// and the pro's "yard is bigger than booked" check (migration 45).
import { getBasePrice, type YardSizeId } from './pricing'

export type SizeFlag = 'medium' | 'large' | 'over'

export const SIZE_NAME: Record<string, string> = {
  small: 'Small', standard: 'Medium', medium: 'Medium', large: 'Large', over: 'Over half an acre',
}

export function sizeRank(size: string | null | undefined): number {
  return ({ small: 1, standard: 2, medium: 2, large: 3, over: 4 } as Record<string, number>)[size || ''] ?? 0
}

/** Sizes a pro can report as bigger than what was booked. */
export function biggerSizes(booked: string | null | undefined): SizeFlag[] {
  return (['medium', 'large', 'over'] as SizeFlag[]).filter((x) => sizeRank(x) > sizeRank(booked))
}

export type LotType = 'city' | 'suburban' | 'big'
export type MowTime = 'short' | 'medium' | 'long'

/** Two plain questions → a suggested size. Takes the bigger of the two answers,
 * so pros aren't sent to yards booked too small. */
export function suggestSize(lot: LotType | null, time: MowTime | null): YardSizeId | null {
  if (!lot && !time) return null
  const lotRank = lot ? { city: 1, suburban: 2, big: 3 }[lot] : 0
  const timeRank = time ? { short: 1, medium: 2, long: 3 }[time] : 0
  const r = Math.max(lotRank, timeRank)
  return r >= 3 ? 'large' : r === 2 ? 'medium' : 'small'
}

const FREQ: Record<string, 'weekly' | 'biweekly' | 'one-time'> = { weekly: 'weekly', biweekly: 'biweekly', one_time: 'one-time', 'one-time': 'one-time' }
const SIZE: Record<string, YardSizeId> = { small: 'small', standard: 'medium', medium: 'medium', large: 'large' }

/** New per-visit price if the booking moves from its size to `to`. */
// New price = new size's base + the add-ons on the booking (same as the
// resize-booking edge function). Without add-ons info, falls back to swapping bases.
export function resizedPrice(price: number, fromSize: string, toSize: string, frequency: string, addons?: any[] | null): number | null {
  const f = FREQ[frequency] ?? 'one-time'
  const a = SIZE[fromSize] ? getBasePrice(SIZE[fromSize], f) : null
  const b = SIZE[toSize] ? getBasePrice(SIZE[toSize], f) : null
  if (a == null || b == null) return null
  if (Array.isArray(addons)) {
    const extra = addons.reduce((n, x) => n + (Number(x?.price) || 0), 0)
    return Math.round((b + extra) * 100) / 100
  }
  return Math.round((price - a + b) * 100) / 100
}
