// ============================================
// MowList Add-ons Catalog
// ============================================
// Single source of truth for the add-on services that customers can
// add to a Lawn Mowing booking. Mirrors the services pros can offer
// in their profile (src/pages/pro/ProProfile.tsx).
//
// Pricing model: each add-on has a fixed price that's added to the
// base lawn-mowing total. Pro keeps 85% of the full total, platform
// keeps 15% (same as base).
//
// All add-ons are LAWN MOWING add-ons only — they can't be booked
// standalone. If the customer just wants one of these, they should
// request a custom quote.
//
// Schema in DB: bookings.selected_addons JSONB
// Format: [{ id: 'edging', name: 'Edging', price: 15, icon: '✂️' }, ...]

export interface Addon {
  id: string
  name: string
  price: number
  icon: string
  description: string
}

// Bookable add-ons (launch list, Dec 2026). Driveway/walkway blow-off is
// INCLUDED in every mow, so it is not an add-on. Weed control and
// fertilization were removed: applying pesticides for hire in PA needs a
// state license most mowing pros don't have.
export const ADDON_CATALOG: Addon[] = [
  {
    id: 'edging',
    name: 'Edging',
    price: 10,
    icon: '✂️',
    description: 'Crisp edge trimming along walks, driveways, and beds',
  },
  {
    id: 'bagging',
    name: 'Bag Clippings',
    price: 10,
    icon: '🛍️',
    description: 'Clippings bagged and hauled off instead of left on the lawn',
  },
  {
    id: 'hedge_trimming',
    name: 'Hedge Trimming',
    price: 40,
    icon: '🌳',
    description: 'Shape and trim small to medium hedges and shrubs',
  },
  {
    id: 'leaf_cleanup',
    name: 'Leaf Cleanup',
    price: 50,
    icon: '🍂',
    description: 'Light fall leaf cleanup of lawn and beds (heavy cleanups may need a quote)',
  },
]

// Retired add-ons. Not bookable anymore, but kept so older bookings that
// include them still display correctly.
const LEGACY_ADDONS: Addon[] = [
  { id: 'leaf_blowing', name: 'Leaf Blowing', price: 20, icon: '🍂', description: 'Blow off driveways, walkways, and patio after mowing' },
  { id: 'fertilization', name: 'Fertilization', price: 55, icon: '🌾', description: 'Seasonal fertilizer application' },
  { id: 'weed_control', name: 'Weed Control', price: 35, icon: '🌿', description: 'Spot treatment of broadleaf weeds' },
  { id: 'aeration', name: 'Lawn Aeration', price: 65, icon: '💨', description: 'Core aeration' },
  { id: 'mulching', name: 'Mulching', price: 75, icon: '🪴', description: 'Refresh mulch in beds' },
]

// Quick lookup by id
export const ADDON_BY_ID: Record<string, Addon> = [...ADDON_CATALOG, ...LEGACY_ADDONS].reduce(
  (acc, a) => ({ ...acc, [a.id]: a }),
  {}
)

// Add-ons are only available as add-ons to a Lawn Mowing booking
// (not standalone services). If a customer wants only one of these,
// they should request a custom quote.
export const ADDONS_AVAILABLE_FOR: string[] = ['lawn_mowing']

export function isAddonAvailableFor(serviceType: string): boolean {
  return ADDONS_AVAILABLE_FOR.includes(serviceType)
}

// Sum the prices of the given add-on ids.
// `selectedAddons` is the JSONB value from the booking: array of {id, name, price, ...}
export function calculateAddonTotal(selectedAddons: any[] | null | undefined): number {
  if (!Array.isArray(selectedAddons)) return 0
  return selectedAddons.reduce((sum, a) => sum + (Number(a?.price) || 0), 0)
}

// Format selected addons for display: fill in name/icon from the catalog,
// but keep the price stored on the booking (what the customer was charged),
// so later price changes never rewrite old bookings.
export function hydrateAddons(stored: any[] | null | undefined): Addon[] {
  if (!Array.isArray(stored)) return []
  return stored
    .map((a) => {
      const base = ADDON_BY_ID[a?.id]
      if (!base) return null
      const storedPrice = Number(a?.price)
      return { ...base, price: Number.isFinite(storedPrice) && storedPrice > 0 ? storedPrice : base.price }
    })
    .filter(Boolean) as Addon[]
}

// Platform's cut (15% of total — same as base).
export const PLATFORM_FEE_RATE = 0.15
// Pro's cut
export const PRO_PAYOUT_RATE = 0.85

export function calculateProPayout(totalPrice: number): number {
  return Math.round(totalPrice * PRO_PAYOUT_RATE * 100) / 100
}

export function calculatePlatformFee(totalPrice: number): number {
  return Math.round(totalPrice * PLATFORM_FEE_RATE * 100) / 100
}

// ============================================
// Overgrown-lawn surcharge
// ============================================
// If grass is over OVERGROWN_HEIGHT_INCHES when the pro arrives, the mow costs
// 50% more (mowing only — add-ons aren't affected). The customer agrees to
// this at booking, the card hold covers it, and the pro must take a before
// photo to apply it. The customer can dispute it like any other job.
export const OVERGROWN_HEIGHT_INCHES = 9
export const OVERGROWN_SURCHARGE_RATE = 0.5

// Whole dollars, rounded down, so the amount shown is exactly what's charged
// and never exceeds half the price (the database enforces that cap).
export function calculateOvergrownCap(mowingBase: number): number {
  return Math.floor(mowingBase * OVERGROWN_SURCHARGE_RATE)
}
