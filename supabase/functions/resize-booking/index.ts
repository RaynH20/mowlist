// Supabase Edge Function: resize-booking
//
// The pro reported the yard is bigger than booked (pro_flag_yard_size). The
// customer approves the new price here. The card hold can't be raised, so
// this places a new hold for the new amount on the same card, then releases
// the old hold, then updates the booking (and the plan's future visits).
// If the new hold fails, nothing changes.
//
// Deploy with "Verify JWT" ON (signed-in customers only).
// Secrets: STRIPE_SECRET_KEY.
// Body: { booking_id: string }

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const PLATFORM_FEE_PERCENT = 15

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// Same table as src/lib/pricing.ts BASE_PRICES.
const BASE: Record<string, Record<string, number>> = {
  small: { weekly: 35, biweekly: 45, one_time: 55 },
  medium: { weekly: 50, biweekly: 62, one_time: 72 },
  large: { weekly: 75, biweekly: 90, one_time: 105 },
}
const sizeKey = (s: string) => (s === 'standard' ? 'medium' : s)
const freqKey = (f: string) => (f === 'weekly' || f === 'biweekly' ? f : 'one_time')

async function stripe(path: string, params?: URLSearchParams, idem?: string) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: params ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idem ? { 'Idempotency-Key': idem } : {}),
    },
    body: params,
  })
  return { ok: res.ok, data: await res.json() }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!STRIPE_SECRET_KEY) return json({ error: 'Payments are not set up.' }, 500)

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await db.auth.getUser(token)
  const user = auth?.user
  if (!user) return json({ error: 'Please sign in again.' }, 401)

  const body = await req.json().catch(() => ({}))
  const bookingId = typeof body?.booking_id === 'string' ? body.booking_id : ''
  if (!bookingId) return json({ error: 'Missing booking.' }, 400)

  const { data: b } = await db.from('bookings')
    .select('id, customer_id, plan_id, booking_status, yard_size_category, service_frequency, selected_addons, estimated_price, overgrown_surcharge_max, payment_intent_id, size_flag_to, size_flag_status, sales_tax_rate, discount_amount')
    .eq('id', bookingId).maybeSingle()
  if (!b || b.customer_id !== user.id) return json({ error: 'Mow not found.' }, 404)
  if (b.size_flag_status !== 'pending' || !b.size_flag_to) return json({ error: 'There is no size change waiting on this mow.' }, 409)
  if (b.size_flag_to === 'over') return json({ error: "Lawns over half an acre can't be booked online yet." }, 400)
  if (!['arrived', 'in_progress', 'mowing'].includes(b.booking_status)) return json({ error: 'This mow has moved on, so the size can no longer change.' }, 409)
  if (!b.payment_intent_id) return json({ error: 'No card hold found for this mow.' }, 400)

  const f = freqKey(String(b.service_frequency))
  const oldBase = BASE[sizeKey(String(b.yard_size_category))]?.[f]
  const newBase = BASE[sizeKey(b.size_flag_to)]?.[f]
  if (!oldBase || !newBase || newBase <= oldBase) return json({ error: "Couldn't work out the new price." }, 400)
  // New price = new base + the add-ons already on the booking. (Not old price
  // minus old base: a booking made before a price change would come out wrong.)
  const addonTotal = Array.isArray((b as any).selected_addons)
    ? (b as any).selected_addons.reduce((n: number, a: any) => n + (Number(a?.price) || 0), 0) : 0
  const newPrice = Math.round((newBase + addonTotal) * 100) / 100
  // Keep the overgrown allowance (50% of the mow) if this booking had one.
  const newCap = Number(b.overgrown_surcharge_max || 0) > 0 ? Math.floor(newBase * 0.5) : 0

  const { data: feeData } = await db.rpc('booking_fee_percent', { p_booking_id: bookingId })
  const feePercent = Number(feeData ?? PLATFORM_FEE_PERCENT) || PLATFORM_FEE_PERCENT

  // Old hold: same card and Stripe customer.
  const old = await stripe(`payment_intents/${b.payment_intent_id}`)
  if (!old.ok) return json({ error: "Couldn't find the card hold for this mow." }, 400)
  if (old.data.status !== 'requires_capture') return json({ error: 'The card hold for this mow is no longer open.' }, 409)
  const customer = old.data.customer
  const paymentMethod = typeof old.data.payment_method === 'string' ? old.data.payment_method : old.data.payment_method?.id
  if (!customer || !paymentMethod) return json({ error: "Couldn't find the card used for this mow." }, 400)

  // 1) New hold for the new amount.
  const p = new URLSearchParams()
  // PA sales tax on top; the pro's pay is on the pre-tax price.
  const taxRate = Math.max(0, Number((b as any).sales_tax_rate || 0))
  // A friend's code / MowBucks discount still comes off (MowList covers it).
  const discCents = Math.min(Math.round(Math.max(0, Number((b as any).discount_amount || 0)) * 100), Math.max(0, Math.round(newPrice * 100) - 100))
  const preTaxCents = Math.round((newPrice + newCap) * 100) - discCents
  p.append('amount', String(preTaxCents + Math.round(preTaxCents * taxRate)))
  p.append('currency', 'usd')
  p.append('customer', String(customer))
  p.append('payment_method', String(paymentMethod))
  p.append('capture_method', 'manual')
  p.append('confirm', 'true')
  p.append('off_session', 'true')
  p.append('description', old.data.description || 'MowList lawn mowing')
  for (const [k, v] of Object.entries(old.data.metadata || {})) p.append(`metadata[${k}]`, String(v))
  p.append('metadata[booking_id]', bookingId)
  p.append('metadata[mowlist_user_id]', user.id)
  p.append('metadata[resized_from]', String(b.payment_intent_id))
  const fresh = await stripe('payment_intents', p, `mowlist_resize_${bookingId}_${b.size_flag_to}`)
  if (!fresh.ok || fresh.data?.status !== 'requires_capture') {
    return json({ error: "Your card couldn't be held for the new price, so nothing changed. Your pro will mow at the booked price or hand the job back." }, 402)
  }

  // 2) Release the old hold.
  const cancel = await stripe(`payment_intents/${b.payment_intent_id}/cancel`, new URLSearchParams({ cancellation_reason: 'duplicate' }))
  if (!cancel.ok) console.error('old hold not released', b.payment_intent_id, cancel.data?.error?.message)

  // 3) Update the booking.
  const platformFee = Math.round(newPrice * feePercent) / 100
  const { error: upErr } = await db.from('bookings').update({
    payment_intent_id: fresh.data.id,
    estimated_price: newPrice,
    platform_fee: platformFee,
    provider_payout_amount: Math.round((newPrice - platformFee) * 100) / 100,
    overgrown_surcharge_max: newCap,
    yard_size_category: sizeKey(b.size_flag_to),
    size_flag_status: 'accepted',
    size_answered_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', bookingId)
  if (upErr) {
    console.error('booking update failed after new hold', bookingId, fresh.data.id, upErr.message)
    return json({ error: 'Something went wrong. Please contact contact@mowlist.com.' }, 500)
  }

  // 4) A plan: future visits are mowed and priced at the new size.
  if (b.plan_id) {
    await db.from('service_plans').update({ yard_size_category: sizeKey(b.size_flag_to), updated_at: new Date().toISOString() }).eq('id', b.plan_id)
    const { data: later } = await db.from('bookings')
      .select('id, service_frequency, selected_addons, estimated_price, yard_size_category')
      .eq('plan_id', b.plan_id).neq('id', bookingId).is('payment_intent_id', null)
      .in('booking_status', ['requested', 'pushed_to_radar', 'matching_pending', 'booked', 'provider_assigned'])
    for (const v of later || []) {
      const vf = freqKey(String(v.service_frequency))
      const vOld = BASE[sizeKey(String(v.yard_size_category))]?.[vf]
      const vNew = BASE[sizeKey(b.size_flag_to)]?.[vf]
      if (!vOld || !vNew || vNew <= vOld) continue
      const vAddons = Array.isArray(v.selected_addons) ? v.selected_addons.reduce((n: number, x: any) => n + (Number(x?.price) || 0), 0) : 0
      const price = Math.round((vNew + vAddons) * 100) / 100
      const fee = Math.round(price * feePercent) / 100
      await db.from('bookings').update({
        yard_size_category: sizeKey(b.size_flag_to), estimated_price: price, platform_fee: fee,
        provider_payout_amount: Math.round((price - fee) * 100) / 100, updated_at: new Date().toISOString(),
      }).eq('id', v.id)
    }
  }

  return json({ ok: true, new_price: newPrice })
})
