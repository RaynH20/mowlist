import { supabase } from './supabase'

// ============================================================================
// Auto-match ("post a job, pros grab it") client helpers.
// All the real logic lives in SQL (supabase/migrations/31_matching_flow.sql);
// these are thin wrappers around those database functions.
// ============================================================================

/** Booking statuses that mean "no pro yet, we're still looking". */
export const WAITING_FOR_PRO_STATUSES = [
  'requested',
  'pushed_to_radar',
  'matching_pending',
  'searching_failed',
] as const

/** Statuses where a live 60-second offer is out to a standby pro. */
export const MATCHING_STATUSES = ['pushed_to_radar', 'matching_pending'] as const

export function isWaitingForPro(status: string | null | undefined): boolean {
  return !!status && (WAITING_FOR_PRO_STATUSES as readonly string[]).includes(status)
}

export function isMatching(status: string | null | undefined): boolean {
  return !!status && (MATCHING_STATUSES as readonly string[]).includes(status)
}

/** True when the error means migration 31 hasn't been run yet. */
export function isMissingFunctionError(error: any): boolean {
  if (!error) return false
  const code = String(error.code || '')
  const msg = String(error.message || '')
  return code === 'PGRST202' || code === '42883' || /could not find the function/i.test(msg)
}

export interface ActiveOffer {
  offer_id: string
  booking_id: string
  expires_at: string
  seconds_left: number
  payout: number
  distance_miles: number | null
  yard_size_category: string | null
  service_type: string | null
  service_frequency: string | null
  scheduled_date: string | null
  scheduled_time_window: string | null
  city: string | null
  state: string | null
  zip_code: string | null
  selected_addons: any[] | null
  /** Migration 32: fence gate width bucket ('none' | 'under_36' | '36_48' | 'over_48' | 'not_sure') */
  gate_access?: string | null
  steep_slope?: boolean | null
  /** Migration 38: safe yes/no flags (no gate code / notes before a pro claims) */
  has_pets_in_yard?: boolean | null
  has_locked_gate?: boolean | null
  customer_says_overgrown?: boolean | null
  /** Migration 39: APPROXIMATE pin (0.1–0.25 mi off, rounded). Never the house. */
  approx_lat?: number | null
  approx_lng?: number | null
}

export interface JobBoardRow {
  id: string
  address_id: string
  service_type: string
  service_frequency: string
  yard_size_category: string
  scheduled_date: string
  scheduled_time_window: string | null
  estimated_price: number
  provider_payout_amount: number | null
  booking_status: string
  payment_status: string
  notes: string | null
  created_at: string
  selected_addons: any[] | null
  address_city: string | null
  address_state: string | null
  address_zip: string | null
  distance_miles: number | null
  /** Migration 32 */
  gate_access?: string | null
  steep_slope?: boolean | null
  /** Migration 38: safe yes/no flags (no gate code / notes before a pro claims) */
  has_pets_in_yard?: boolean | null
  has_locked_gate?: boolean | null
  customer_says_overgrown?: boolean | null
}

/** Customer: put a fresh booking on the radar. Returns the new status. */
export async function pushBookingToRadar(bookingId: string): Promise<{ status: string | null; error: any }> {
  const { data, error } = await supabase.rpc('push_booking_to_radar', { p_booking_id: bookingId })
  return { status: (data as string) ?? null, error }
}

/** Customer: stop searching and cancel the booking. */
export async function cancelMatching(bookingId: string): Promise<{ status: string | null; error: any }> {
  const { data, error } = await supabase.rpc('cancel_matching', { p_booking_id: bookingId })
  return { status: (data as string) ?? null, error }
}

/** Expire timed-out offers (optionally for one booking) and move to the next pro. */
export async function expireStaleOffers(bookingId?: string): Promise<void> {
  const { error } = await supabase.rpc('expire_stale_offers', bookingId ? { p_booking_id: bookingId } : {})
  if (error && !isMissingFunctionError(error)) console.warn('expire_stale_offers failed:', error.message)
}

/** Pro: fetch my live offer, if any. */
export async function getMyActiveOffer(): Promise<{ offer: ActiveOffer | null; error: any }> {
  const { data, error } = await supabase.rpc('get_my_active_offer')
  if (error) return { offer: null, error }
  const row = Array.isArray(data) ? data[0] : data
  if (!row) return { offer: null, error: null }
  return {
    offer: {
      ...row,
      payout: Number(row.payout) || 0,
      distance_miles: row.distance_miles == null ? null : Number(row.distance_miles),
    } as ActiveOffer,
    error: null,
  }
}

/** Pro: accept or decline a live offer. */
export async function respondToOffer(
  offerId: string,
  accept: boolean
): Promise<{ result: 'accepted' | 'declined' | 'expired' | 'unavailable' | string | null; error: any }> {
  const { data, error } = await supabase.rpc('respond_to_offer', { p_offer_id: offerId, p_accept: accept })
  return { result: (data as string) ?? null, error }
}

/** Pro: unassigned jobs in my area (Job Board). */
export async function getJobBoard(): Promise<{ data: JobBoardRow[]; error: any }> {
  const { data, error } = await supabase.rpc('get_job_board')
  if (error) return { data: [], error }
  const rows = ((data as any[]) || []).map((r) => ({
    ...r,
    estimated_price: Number(r.estimated_price) || 0,
    provider_payout_amount: r.provider_payout_amount == null ? null : Number(r.provider_payout_amount),
    distance_miles: r.distance_miles == null ? null : Number(r.distance_miles),
    approx_lat: r.approx_lat == null ? null : Number(r.approx_lat),
    approx_lng: r.approx_lng == null ? null : Number(r.approx_lng),
  }))
  return { data: rows as JobBoardRow[], error: null }
}

/** Pro: one-tap atomic claim. Returns 'claimed', 'already_claimed', or 'not_a_fit' (migration 32: equipment can't do this job). */
export async function claimBooking(bookingId: string): Promise<{ result: string | null; error: any }> {
  const { data, error } = await supabase.rpc('claim_booking', { p_booking_id: bookingId })
  return { result: (data as string) ?? null, error }
}

/** "3.2 mi away" style label. */
export function formatDistance(miles: number | null | undefined): string | null {
  if (miles == null || !isFinite(miles)) return null
  if (miles < 0.1) return 'Under 0.1 mi away'
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi away`
}

/** Window event fired when a pro's job list should refresh (offer accepted, etc.). */
export const PRO_JOBS_CHANGED_EVENT = 'mowlist:pro-jobs-changed'
