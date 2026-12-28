// Supabase Edge Function: change-day
//
// Moves a mow to another day.
//   action "change"        customer picks a new day/time (free until the pro is on the way)
//   action "accept_move"   customer accepts the day the pro asked for (pro_request_move)
//   action "decline_move"  customer keeps the date; the job goes back to other pros
//
// If the card is already held and the new day is past when that hold would
// expire (~7 days), the hold is released and the card is held again 2 days
// before the new day by hold-plan-visits (same as a mow booked far ahead).
//
// Deploy with "Verify JWT" ON. Secrets: STRIPE_SECRET_KEY.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SLOTS = ['8:00 AM', '9:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM', '5:00 PM']
const NOT_STARTED = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']
const HAS_PRO = ['booked', 'provider_assigned', 'on_the_way', 'arrived']

// Wilkes-Barre date and time.
function nyNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date()).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) }
}
const addDays = (d: string, n: number) => {
  const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10)
}
const slotHour = (t: string) => { const [hm, ap] = t.split(' '); const h = Number(hm.split(':')[0]) % 12; return ap === 'PM' ? h + 12 : h }

async function stripe(path: string, body?: URLSearchParams) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body?.toString(),
  })
  return { ok: res.ok, data: await res.json() }
}

// Returns the fields to save so the card hold still covers the new day.
async function holdFieldsFor(b: any, newDate: string): Promise<Record<string, unknown>> {
  if (!b.payment_intent_id || b.payment_status !== 'authorized') return {}
  const pi = await stripe(`payment_intents/${b.payment_intent_id}`)
  if (!pi.ok || pi.data.status !== 'requires_capture') return {}
  const heldAt = Number(pi.data.created) * 1000
  // The mow could finish as late as the evening of the new day, plus the
  // 24-hour review. Holds last about 7 days; keep a safety margin.
  const needUntil = new Date(newDate + 'T23:00:00-05:00').getTime() + 24 * 3600 * 1000
  if (needUntil - heldAt < 6.5 * 24 * 3600 * 1000) return {}
  const cancel = await stripe(`payment_intents/${b.payment_intent_id}/cancel`, new URLSearchParams({ cancellation_reason: 'requested_by_customer' }))
  if (!cancel.ok) throw new Error("Couldn't move the card hold. Please try again.")
  return { payment_intent_id: null, payment_status: 'pending', hold_scheduled: true }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const auth = req.headers.get('Authorization') || ''
  const { data: who } = await db.auth.getUser(auth.replace(/^Bearer /, ''))
  const user = who?.user
  if (!user) return json({ error: 'Please sign in again.' }, 401)

  const body = await req.json().catch(() => ({}))
  const action = String(body?.action || '')
  const bookingId = typeof body?.booking_id === 'string' ? body.booking_id : ''
  if (!bookingId) return json({ error: 'Missing mow.' }, 400)

  const { data: b } = await db.from('bookings')
    .select('id, customer_id, provider_id, booking_status, scheduled_date, scheduled_time_window, payment_intent_id, payment_status, hold_scheduled, move_request_status, move_request_date, move_request_time')
    .eq('id', bookingId).maybeSingle()
  if (!b || b.customer_id !== user.id) return json({ error: 'Mow not found.' }, 404)

  const now = nyNow()
  const nowIso = new Date().toISOString()

  try {
    if (action === 'change') {
      if (!NOT_STARTED.includes(b.booking_status)) {
        return json({ error: 'Your pro is already on the way, so the day can’t be changed now. Use Get help if something came up.' }, 409)
      }
      const date = String(body?.date || '')
      const time = String(body?.time || '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < now.date || date > addDays(now.date, 30)) {
        return json({ error: 'Pick a day in the next 30 days.' }, 400)
      }
      if (!SLOTS.includes(time)) return json({ error: 'Pick a time.' }, 400)
      if (date === now.date && slotHour(time) * 60 < now.minutes + 120) {
        return json({ error: 'Pick a time at least 2 hours from now.' }, 400)
      }
      if (date === b.scheduled_date && time === b.scheduled_time_window) return json({ error: 'That’s the day it’s already booked for.' }, 400)
      const hold = await holdFieldsFor(b, date)
      const { error } = await db.from('bookings').update({
        scheduled_date: date, scheduled_time_window: time, date_changed_by: 'customer', date_changed_at: nowIso,
        ...(b.move_request_status === 'pending' ? { move_request_status: 'withdrawn' } : {}),
        ...hold, updated_at: nowIso,
      }).eq('id', b.id)
      if (error) throw new Error(error.message)
      await db.from('booking_status_events').insert({ booking_id: b.id, status: b.booking_status, changed_by_user_id: user.id, metadata_json: { source: 'customer_change_day', from: b.scheduled_date, to: date, time } })
      return json({ ok: true, scheduled_date: date, scheduled_time_window: time, hold_moved: !!hold.hold_scheduled })
    }

    if (action === 'accept_move' || action === 'decline_move') {
      if (b.move_request_status !== 'pending' || !b.move_request_date) return json({ error: 'There’s no request to answer.' }, 409)
      if (!HAS_PRO.includes(b.booking_status) || !b.provider_id) return json({ error: 'This mow has moved on.' }, 409)

      if (action === 'accept_move') {
        const hold = await holdFieldsFor(b, b.move_request_date)
        const { error } = await db.from('bookings').update({
          scheduled_date: b.move_request_date, scheduled_time_window: b.move_request_time || b.scheduled_time_window,
          move_request_status: 'accepted', date_changed_by: 'pro_request', date_changed_at: nowIso,
          // A pro who was on the way or there goes back to "assigned" for the new day.
          ...(['on_the_way', 'arrived'].includes(b.booking_status) ? { booking_status: 'provider_assigned' } : {}),
          ...hold, updated_at: nowIso,
        }).eq('id', b.id)
        if (error) throw new Error(error.message)
        await db.from('booking_status_events').insert({ booking_id: b.id, status: 'provider_assigned', changed_by_user_id: user.id, metadata_json: { source: 'customer_accept_move', from: b.scheduled_date, to: b.move_request_date } })
        return json({ ok: true, scheduled_date: b.move_request_date })
      }

      // Decline: keep the date, send the job to other pros (not this one).
      const { error: e1 } = await db.from('bookings').update({
        move_request_status: 'declined', provider_id: null, released_by_provider_id: b.provider_id,
        booking_status: 'requested', updated_at: nowIso,
      }).eq('id', b.id)
      if (e1) throw new Error(e1.message)
      await db.from('booking_status_events').insert({ booking_id: b.id, status: 'requested', changed_by_user_id: user.id, metadata_json: { source: 'customer_decline_move' } })
      await db.from('bookings').update({ booking_status: 'pushed_to_radar' }).eq('id', b.id)
      return json({ ok: true, back_to_pros: true })
    }

    return json({ error: 'Unknown action.' }, 400)
  } catch (e) {
    console.error('change-day', bookingId, e)
    return json({ error: e instanceof Error ? e.message : 'Something went wrong. Please try again.' }, 500)
  }
})
