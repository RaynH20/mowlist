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
export type FrequencyId = 'one-time' | 'weekly' | 'biweekly' | 'monthly'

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
  { id: 'large', label: 'Large', sqft: '10,000+' },
]

export const FREQUENCIES: FrequencyInfo[] = [
  { id: 'one-time', label: 'One-Time', unit: '/visit' },
  { id: 'weekly', label: 'Weekly', unit: '/visit' },
  { id: 'biweekly', label: 'Bi-Weekly', unit: '/visit' },
  { id: 'monthly', label: 'Monthly', unit: '/visit' },
]

// Base lawn-mowing price per visit, by yard size and frequency.
export const BASE_PRICES: Record<YardSizeId, Record<FrequencyId, number>> = {
  small: { weekly: 31, biweekly: 33, monthly: 28, 'one-time': 45 },
  medium: { weekly: 41, biweekly: 43, monthly: 38, 'one-time': 55 },
  large: { weekly: 61, biweekly: 62, monthly: 56, 'one-time': 85 },
}

export function isYardSizeId(value: unknown): value is YardSizeId {
  return value === 'small' || value === 'medium' || value === 'large'
}

export function isFrequencyId(value: unknown): value is FrequencyId {
  return value === 'one-time' || value === 'weekly' || value === 'biweekly' || value === 'monthly'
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
