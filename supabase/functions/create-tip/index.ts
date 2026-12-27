// Supabase Edge Function: create-tip
//
// A customer tips their pro after approving a mow. The tip is charged to the
// same card used for the mow (Stripe off-session payment) and 100% of it is
// transferred to the pro's Stripe account. MowList covers the card fee.
//
// Deploy with "Verify JWT" ON (only signed-in customers call it).
// Secrets: STRIPE_SECRET_KEY.
//
// Body: { booking_id: string, amount: number }  (whole or cents dollars, $1–$100)

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY') || ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const TIP_DAYS = 14 // how long after approval a tip can be added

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
  const data = await res.json()
  return { ok: res.ok, data }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!STRIPE_SECRET_KEY) return json({ error: 'Payments are not set up.' }, 500)

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await db.auth.getUser(token)
  const user = auth?.user
  if (!user) return json({ error: 'Please sign in again.' }, 401)

  let body: { booking_id?: string; amount?: number }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Bad request' }, 400)
  }
  const bookingId = typeof body.booking_id === 'string' ? body.booking_id : ''
  const amount = Math.round(Number(body.amount) * 100) / 100
  if (!bookingId) return json({ error: 'Missing booking.' }, 400)
  if (!Number.isFinite(amount) || amount < 1 || amount > 100) return json({ error: 'Tips can be $1 to $100.' }, 400)
  const cents = Math.round(amount * 100)

  const { data: b } = await db.from('bookings')
    .select('id, customer_id, provider_id, booking_status, payment_status, payment_intent_id, customer_approved_at, payment_captured_at')
    .eq('id', bookingId).maybeSingle()
  if (!b || b.customer_id !== user.id) return json({ error: 'Mow not found.' }, 404)
  if (!b.provider_id) return json({ error: 'This mow has no pro to tip.' }, 400)
  if (b.booking_status !== 'completed' || !b.payment_intent_id) return json({ error: 'You can tip once the mow is approved and paid.' }, 400)
  const doneAt = b.customer_approved_at || b.payment_captured_at
  if (doneAt && Date.now() - new Date(doneAt).getTime() > TIP_DAYS * 86400000) {
    return json({ error: `Tips can be added up to ${TIP_DAYS} days after a mow.` }, 400)
  }

  const { data: already } = await db.from('tips').select('id, amount').eq('booking_id', bookingId).eq('status', 'succeeded').maybeSingle()
  if (already) return json({ error: `You already tipped $${Number(already.amount).toFixed(2)} for this mow. Thank you!` }, 409)

  const { data: pro } = await db.from('provider_profiles')
    .select('id, display_name, stripe_connect_account_id, stripe_connect_payouts_enabled')
    .eq('id', b.provider_id).maybeSingle()
  if (!pro?.stripe_connect_account_id) return json({ error: "This pro can't receive tips yet." }, 400)

  // Same card and Stripe customer as the mow.
  const mowPi = await stripe(`payment_intents/${b.payment_intent_id}`)
  const customer = mowPi.data?.customer
  const paymentMethod = typeof mowPi.data?.payment_method === 'string' ? mowPi.data.payment_method : mowPi.data?.payment_method?.id
  if (!mowPi.ok || !customer || !paymentMethod) return json({ error: "We couldn't find the card used for this mow." }, 400)

  // Record the attempt first so nothing is charged without a row.
  const { data: tip, error: tipErr } = await db.from('tips')
    .insert({ booking_id: bookingId, customer_id: user.id, provider_id: pro.id, amount, status: 'pending' })
    .select('id').single()
  if (tipErr || !tip) return json({ error: 'Could not start the tip. Please try again.' }, 500)

  const p = new URLSearchParams()
  p.append('amount', String(cents))
  p.append('currency', 'usd')
  p.append('customer', String(customer))
  p.append('payment_method', String(paymentMethod))
  p.append('off_session', 'true')
  p.append('confirm', 'true')
  p.append('description', `Tip for ${pro.display_name || 'your MowList pro'}`)
  p.append('statement_descriptor_suffix', 'TIP')
  p.append('transfer_group', `booking_${bookingId}`)
  // kind=tip keeps the stripe-webhook from treating this like a mow payment.
  p.append('metadata[kind]', 'tip')
  p.append('metadata[tip_id]', tip.id)
  p.append('metadata[tip_booking_id]', bookingId)
  p.append('metadata[mowlist_user_id]', user.id)
  const pi = await stripe('payment_intents', p, `mowlist_tip_${tip.id}`)

  if (!pi.ok || pi.data?.status !== 'succeeded') {
    const reason = pi.data?.error?.message || pi.data?.last_payment_error?.message || pi.data?.status || 'declined'
    await db.from('tips').update({ status: 'failed', failure_reason: String(reason).slice(0, 300), payment_intent_id: pi.data?.id ?? pi.data?.error?.payment_intent?.id ?? null }).eq('id', tip.id)
    return json({ error: "Your card didn't go through for the tip, so nothing was charged." }, 402)
  }

  const chargeId = typeof pi.data.latest_charge === 'string' ? pi.data.latest_charge : pi.data.latest_charge?.id
  await db.from('tips').update({ status: 'succeeded', payment_intent_id: pi.data.id }).eq('id', tip.id)

  // 100% to the pro.
  let transferId: string | null = null
  if (chargeId) {
    const t = new URLSearchParams()
    t.append('amount', String(cents))
    t.append('currency', 'usd')
    t.append('destination', pro.stripe_connect_account_id)
    t.append('source_transaction', chargeId)
    t.append('transfer_group', `booking_${bookingId}`)
    t.append('description', 'Customer tip')
    t.append('metadata[kind]', 'tip')
    t.append('metadata[tip_id]', tip.id)
    t.append('metadata[booking_id]', bookingId)
    const tr = await stripe('transfers', t, `mowlist_tip_transfer_${tip.id}`)
    if (tr.ok) transferId = tr.data.id
    else console.error('tip transfer failed', tip.id, tr.data?.error?.message)
  }
  if (transferId) {
    await db.from('tips').update({ transfer_id: transferId, paid_out_at: new Date().toISOString() }).eq('id', tip.id)
  }

  return json({ ok: true, amount, paid_to_pro: !!transferId })
})
