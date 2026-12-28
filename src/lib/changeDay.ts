// Moving a mow to another day (migration 52 + change-day edge function).
import { supabase } from './supabase'

export const TIME_SLOTS = ['8:00 AM', '9:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM', '5:00 PM']
export const MOVE_REASONS: { id: 'rain' | 'equipment' | 'sick' | 'other'; label: string }[] = [
  { id: 'rain', label: 'Rain or weather' },
  { id: 'equipment', label: 'Equipment problem' },
  { id: 'sick', label: 'Sick' },
  { id: 'other', label: 'Something else' },
]
export const REASON_TEXT: Record<string, string> = { rain: 'the weather', equipment: 'an equipment problem', sick: 'being sick', other: 'something that came up' }
// Before the pro is on the way the customer can change the day themselves.
export const CUSTOMER_CAN_CHANGE = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']
export const PRO_CAN_ASK = ['booked', 'provider_assigned', 'on_the_way', 'arrived']

export function nyToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
}
export function addDays(d: string, n: number): string {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10)
}
export function nextDays(n: number, from = nyToday()): string[] {
  return Array.from({ length: n }, (_, i) => addDays(from, i))
}
export function dayLabel(d: string): string {
  const today = nyToday()
  if (d === today) return 'Today'
  if (d === addDays(today, 1)) return 'Tomorrow'
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}
/** For the middle of a sentence: "today", "tomorrow", or "Mon, Dec 28". */
export function dayInSentence(d: string): string {
  const l = dayLabel(d)
  return l === 'Today' || l === 'Tomorrow' ? l.toLowerCase() : l
}
const slotHour = (t: string) => { const [hm, ap] = t.split(' '); const h = Number(hm.split(':')[0]) % 12; return ap === 'PM' ? h + 12 : h }
/** A time is open if it's on a later day, or at least 2 hours from now today (Wilkes-Barre time). */
export function slotOpen(t: string, date: string): boolean {
  if (date !== nyToday()) return true
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  return slotHour(t) * 60 >= now.getHours() * 60 + now.getMinutes() + 120
}

async function callChangeDay(body: Record<string, unknown>): Promise<{ data?: any; error?: string }> {
  const { data, error } = await supabase.functions.invoke('change-day', { body })
  const msg = (data as any)?.error
  if (error || msg) {
    let m = msg
    if (!m && (error as any)?.context?.json) { try { m = (await (error as any).context.json())?.error } catch { /* ignore */ } }
    return { error: m || "That didn't go through. Please try again." }
  }
  return { data }
}
export const customerChangeDay = (bookingId: string, date: string, time: string) => callChangeDay({ action: 'change', booking_id: bookingId, date, time })
export const customerAnswerMove = (bookingId: string, accept: boolean) => callChangeDay({ action: accept ? 'accept_move' : 'decline_move', booking_id: bookingId })

export async function proRequestMove(bookingId: string, date: string, time: string, reason: string, note: string) {
  const { error } = await (supabase as any).rpc('pro_request_move', { p_booking_id: bookingId, p_date: date, p_time: time, p_reason: reason, p_note: note || null })
  return { error: error?.message as string | undefined }
}
export async function proWithdrawMove(bookingId: string) {
  const { error } = await (supabase as any).rpc('pro_withdraw_move', { p_booking_id: bookingId })
  return { error: error?.message as string | undefined }
}
