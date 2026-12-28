// Supabase Edge Function: add-to-visit
//
// The customer adds or removes an add-on (bag clippings, hedge trimming,
// leaf cleanup) on ONE upcoming mow, before the pro is on the way. On a plan,
// it doesn't change the other visits.
//
// If the card is already held, adding raises the price, so a new hold for
// the new total (plus tax and any overgrown allowance) is placed on the same
// card and the old one released. If that card won't go through, nothing
// changes. Removing only lowers the price: the old hold stays and only the
// real price is charged after approval.
//
// Deploy with "Verify JWT" ON. Secrets: STRIPE_SECRET_KEY.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') || ''
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const PLATFORM_FEE_PERCENT = 15

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// Same as src/lib/addons.ts and ml_addon_price (migration 53).
const ADDONS: Record<string, { name: string; price: number; icon: string }> = {
  bagging: { name: 'Bag Clippings', price: 10, icon: '🛍️' },
  hedge_trimming: { name: 'Hedge Trimming', price: 75, icon: '🌳' },
  leaf_cleanup: { name: 'Leaf Cleanup', price: 90, icon: '🍂' },
}
const NOT_STARTED = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']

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
  const addonId = typeof body?.addon_id === 'string' ? body.addon_id : ''
  const action = body?.action === 'remove' ? 'remove' : 'add'
  if (!bookingId || !ADDONS[addonId]) return json({ error: 'Pick an add-on.' }, 400)

  const { data: b } = await db.from('bookings')
    .select('id, customer_id, booking_status, selected_addons, estimated_price, overgrown_surcharge_max, sales_tax_rate, discount_amount, payment_intent_id, payment_status')
    .eq('id', bookingId).maybeSingle()
  if (!b || b.customer_id !== user.id) return json({ error: 'Mow not found.' }, 404)
  if (!NOT_STARTED.includes(b.booking_status)) {
    return json({ error: 'Your pro is already on the way, so add-ons can’t be changed now.' }, 409)
  }

  const current: any[] = Array.isArray(b.selected_addons) ? b.selected_addons : []
  const has = current.some((a) => a?.id === addonId)
  if (action === 'add' && has) return json({ error: 'That’s already on this mow.' }, 409)
  if (action === 'remove' && !has) return json({ error: 'That isn’t on this mow.' }, 409)

  const a = ADDONS[addonId]
  const removed = current.find((x) => x?.id === addonId)
  const nextAddons = action === 'add'
    ? [...current, { id: addonId, name: a.name, price: a.price, icon: a.icon }]
    : current.filter((x) => x?.id !== addonId)
  // Removing takes off what was paid for it at booking (old prices included).
  const delta = action === 'add' ? a.price : -(Number(removed?.price) || a.price)
  const newPrice = Math.round((Number(b.estimated_price) + delta) * 100) / 100
  if (!(newPrice > 0)) return json({ error: 'Couldn’t work out the new price.' }, 400)

  const { data: feeData } = await db.rpc('booking_fee_percent', { p_booking_id: bookingId })
  const feePercent = Number(feeData ?? PLATFORM_FEE_PERCENT) || PLATFORM_FEE_PERCENT
  const platformFee = Math.round(newPrice * feePercent) / 100
  const updates: Record<string, unknown> = {
    selected_addons: nextAddons,
    estimated_price: newPrice,
    platform_fee: platformFee,
    provider_payout_amount: Math.round((newPrice - platformFee) * 100) / 100,
    updated_at: new Date().toISOString(),
  }

  // Adding to a mow whose card is already held: hold the new total instead.
  let oldHoldToRelease: string | null = null
  if (action === 'add' && b.payment_intent_id && b.payment_status === 'authorized') {
    const old = await stripe(`payment_intents/${b.payment_intent_id}`)
    if (old.ok && old.data.status === 'requires_capture') {
      const customer = old.data.customer
      const paymentMethod = typeof old.data.payment_method === 'string' ? old.data.payment_method : old.data.payment_method?.id
      if (!customer || !paymentMethod) return json({ error: "Couldn't find the card used for this mow." }, 400)
      const taxRate = Math.max(0, Number(b.sales_tax_rate || 0))
      // A friend's code / MowBucks discount still comes off (MowList covers it).
      const discCents = Math.min(Math.round(Math.max(0, Number((b as any).discount_amount || 0)) * 100), Math.max(0, Math.round(newPrice * 100) - 100))
      const preTaxCents = Math.round((newPrice + Math.max(0, Number(b.overgrown_surcharge_max || 0))) * 100) - discCents
      const p = new URLSearchParams()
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
      p.append('metadata[sales_tax_rate]', String(taxRate))
      p.append('metadata[replaces_hold]', String(b.payment_intent_id))
      const fresh = await stripe('payment_intents', p, `mowlist_addon_${bookingId}_${addonId}_${Math.round(newPrice * 100)}`)
      if (!fresh.ok || fresh.data?.status !== 'requires_capture') {
        return json({ error: "Your card couldn't be held for the new total, so nothing changed." }, 402)
      }
      updates.payment_intent_id = fresh.data.id
      oldHoldToRelease = b.payment_intent_id
    }
  }

  const { error: upErr } = await db.from('bookings').update(updates).eq('id', bookingId)
  if (upErr) {
    console.error('add-to-visit update failed', bookingId, upErr.message)
    if (updates.payment_intent_id) {
      await stripe(`payment_intents/${updates.payment_intent_id}/cancel`, new URLSearchParams({ cancellation_reason: 'abandoned' }))
    }
    return json({ error: 'Something went wrong. Please try again.' }, 500)
  }
  if (oldHoldToRelease) {
    const c = await stripe(`payment_intents/${oldHoldToRelease}/cancel`, new URLSearchParams({ cancellation_reason: 'duplicate' }))
    if (!c.ok) console.error('old hold not released', oldHoldToRelease, c.data?.error?.message)
  }
  await db.from('booking_status_events').insert({
    booking_id: bookingId, status: b.booking_status, changed_by_user_id: user.id,
    metadata_json: { source: 'customer_addon', action, addon: addonId, new_price: newPrice },
  })
  return json({ ok: true, estimated_price: newPrice, selected_addons: nextAddons })
})
