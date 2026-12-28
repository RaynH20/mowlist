import { supabase } from './supabase'

// Give $10, get $10 — MowBucks are MowList credit earned by referring friends.
export const REFERRAL_AMOUNT = 10

const STORED_CODE_KEY = 'mowlist_referral_code'

export type ReferralSummary = {
  code: string
  mowbucks: number
  invited: number
  rewarded: number
  bonuses_paid: number
  bonuses_pending: number
}

export function referralLink(code: string): string {
  return `${window.location.origin}/r/${encodeURIComponent(code)}`
}

export function rememberReferralCode(code: string) {
  try { localStorage.setItem(STORED_CODE_KEY, code.trim().toUpperCase()) } catch { /* private mode */ }
}

export function storedReferralCode(): string {
  try { return localStorage.getItem(STORED_CODE_KEY) || '' } catch { return '' }
}

export function forgetReferralCode() {
  try { localStorage.removeItem(STORED_CODE_KEY) } catch { /* ignore */ }
}

export async function getReferralSummary(): Promise<ReferralSummary | null> {
  const { data, error } = await supabase.rpc('my_referral_summary')
  if (error || !data) return null
  const d = data as any
  return {
    code: String(d.code || ''),
    mowbucks: Number(d.mowbucks || 0),
    invited: Number(d.invited || 0),
    rewarded: Number(d.rewarded || 0),
    bonuses_paid: Number(d.bonuses_paid || 0),
    bonuses_pending: Number(d.bonuses_pending || 0),
  }
}

/** Applies a friend's code to a booking. Returns the discount, or throws a friendly message. */
export async function applyReferralCode(bookingId: string, code: string): Promise<number> {
  const { data, error } = await supabase.rpc('apply_referral_code', { p_booking_id: bookingId, p_code: code })
  if (error) throw new Error(error.message || 'That code didn’t work.')
  return Number(data || 0)
}

/** Uses the customer's MowBucks on a booking (all of them, up to the price less $1). */
export async function applyMyMowBucks(bookingId: string): Promise<number> {
  const { data, error } = await supabase.rpc('apply_my_mowbucks', { p_booking_id: bookingId })
  if (error) return 0
  return Number(data || 0)
}

/** Opens the phone's share sheet, or copies the link. Returns what happened. */
export async function shareReferral(code: string, asPro = false): Promise<'shared' | 'copied' | 'failed'> {
  const url = referralLink(code)
  const text = asPro
    ? `Book your lawn mowing with me on MowList and get $${REFERRAL_AMOUNT} off your first mow. Code: ${code}`
    : `Get $${REFERRAL_AMOUNT} off your first lawn mow on MowList. Use my code ${code}:`
  try {
    if (navigator.share) {
      await navigator.share({ title: 'MowList', text, url })
      return 'shared'
    }
  } catch { /* cancelled */ }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`)
    return 'copied'
  } catch {
    return 'failed'
  }
}
