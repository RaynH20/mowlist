// ============================================
// MowList Lawn-Mowing Pricing
// ============================================
// Single source of truth for base lawn-mowing prices (per visit, USD).
// The public Pricing page table and the /book instant quote both read from
// here, so the price a visitor sees on the marketing site is the same price
// they are quoted (and the same number saved as the booking's estimated_price).
//
// Add-on prices live in ./addons.ts and are added on top of the base price.

import { calculateAddonTotal } from './addons'

export type YardSizeId = 'small' | 'medium' | 'large'
export type FrequencyId = 'one-time' | 'weekly' | 'biweekly'

export interface YardSizeInfo {
  id: YardSizeId
  label: string
  /** Square-footage range as displayed to customers */
  sqft: string
}

export interface FrequencyInfo {
  id: FrequencyId
  label: string
  /** Short unit shown after a price, e.g. "/visit" */
  unit: string
}

export const YARD_SIZES: YardSizeInfo[] = [
  { id: 'small', label: 'Small', sqft: '< 5,000' },
  { id: 'medium', label: 'Medium', sqft: '5,000 - 10,000' },
  { id: 'large', label: 'Large', sqft: '10,000 - 20,000' },
]

export const FREQUENCIES: FrequencyInfo[] = [
  { id: 'one-time', label: 'One-Time', unit: '/visit' },
  { id: 'weekly', label: 'Weekly', unit: '/visit' },
  { id: 'biweekly', label: 'Every 2 Weeks', unit: '/visit' },
]

// Base lawn-mowing price per visit, by yard size and frequency.
// Pricing logic (Dec 2026): set so the pro's 85% beats the local cash rate
// (~$30/week for a small Wilkes-Barre yard). Every-2-weeks costs more per
// visit than weekly (longer grass); one-time costs most (no repeat business,
// usually overgrown). Monthly was dropped: in NEPA it means overgrown grass
// at the lowest price, which pros decline.
export const BASE_PRICES: Record<YardSizeId, Record<FrequencyId, number>> = {
  // Dec 27, 2026: Medium and Large raised so pros take big yards; every-2-weeks
  // steps grow with the yard (two weeks of growth is more work on a big lawn).
  // Edging and blow-off are included. Keep in step with ml_base_mow_price
  // (migration 53) and resize-booking.
  small: { weekly: 35, biweekly: 45, 'one-time': 55 },
  medium: { weekly: 50, biweekly: 62, 'one-time': 72 },
  large: { weekly: 75, biweekly: 90, 'one-time': 105 },
}

export function isYardSizeId(value: unknown): value is YardSizeId {
  return value === 'small' || value === 'medium' || value === 'large'
}

export function isFrequencyId(value: unknown): value is FrequencyId {
  return value === 'one-time' || value === 'weekly' || value === 'biweekly'
}

/** Base lawn-mowing price per visit, or null for sizes/frequencies we can't price instantly (e.g. custom quote). */
export function getBasePrice(size: string, frequency: string): number | null {
  if (!isYardSizeId(size) || !isFrequencyId(frequency)) return null
  return BASE_PRICES[size][frequency]
}

/** Lowest base price for a frequency across all yard sizes (for "from $X" copy). */
export function getStartingPrice(frequency: FrequencyId): number {
  return Math.min(...YARD_SIZES.map((y) => BASE_PRICES[y.id][frequency]))
}

/** Full per-visit quote: base price plus selected add-ons. Returns null if the base can't be priced. */
export function calculateQuoteTotal(
  size: string,
  frequency: string,
  selectedAddons: Array<{ price: number }> | null | undefined
): number | null {
  const base = getBasePrice(size, frequency)
  if (base === null) return null
  return base + calculateAddonTotal(selectedAddons)
}
