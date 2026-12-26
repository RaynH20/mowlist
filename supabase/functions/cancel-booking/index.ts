// Supabase Edge Function: cancel-booking
//
// Customer cancels a mow.
//   • Free until the pro taps "I'm on my way": the card hold is released and
//     nothing is charged.
//   • After that (on the way / arrived), cancelling costs a $15 trip fee that
//     goes to the pro for their time and gas. The app shows the fee first and
//     sends accept_fee: true; without it this returns 409 { fee_required }.
//   • Once mowing has started it can't be cancelled here: "Get help".
//
// Records who cancelled and when, so the pro sees "Cancelled by customer".

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const TRIP_FEE = 15

const FREE = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']
const WITH_FEE = ['on_the_way', 'arrived']

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

async function stripePost(path: string, params: URLSearchParams, idem: string) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': idem,
    },
    body: params.toString(),
  })
  return { ok: res.ok, data: await res.json() }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { booking_id, reason, accept_fee } = await req.json()
    if (!booking_id) return json({ error: 'booking_id is required' }, 400)

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token)
    if (authErr || !authData?.user) return json({ error: 'Please sign in again.' }, 401)

    const { data: booking } = await supabaseAdmin
      .from('bookings')
      .select('id, customer_id, provider_id, booking_status, payment_status, payment_intent_id, notes')
      .eq('id', booking_id)
      .maybeSingle()

    if (!booking) return json({ error: 'Booking not found.' }, 404)
    if (booking.customer_id !== authData.user.id) {
      return json({ error: 'This booking belongs to a different account.' }, 403)
    }
    if (booking.booking_status === 'cancelled') return json({ ok: true, already: true })

    const free = FREE.includes(booking.booking_status)
    const withFee = WITH_FEE.includes(booking.booking_status) && !!booking.provider_id
    if (!free && !withFee) {
      return json({
        error: 'Your pro has already started, so this can’t be cancelled in the app. Use "Get help" on the job and we’ll sort it out.',
      }, 409)
    }
    if (withFee && !accept_fee) {
      return json({ fee_required: TRIP_FEE, error: `Your pro is already on the way. Cancelling now costs a $${TRIP_FEE} trip fee.` }, 409)
    }

    // Look at the card hold.
    let pi: any = null
    if (booking.payment_intent_id && STRIPE_SECRET_KEY) {
      const piResp = await fetch(`https://api.stripe.com/v1/payment_intents/${booking.payment_intent_id}`, {
        headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` },
      })
      if (piResp.ok) pi = await piResp.json()
    }
    // A second tap on "Cancel" while the first was still finishing: the trip
    // fee was already taken from this hold. Finish the same cancellation.
    const feeAlreadyTaken = withFee && pi?.status === 'succeeded' && pi?.metadata?.kind === 'trip_fee'
    if (pi?.status === 'succeeded' && !feeAlreadyTaken) {
      // Should never happen before the job is done — don't silently keep money.
      return json({ error: 'This booking was already charged. Use "Get help" and we’ll refund you.' }, 409)
    }

    let released = false
    let feeCharged = 0
    let feePaidOut = false

    if (withFee && (pi?.status === 'requires_capture' || feeAlreadyTaken)) {
      let chargeId: string | null = pi.latest_charge || null
      if (!feeAlreadyTaken) {
        // Mark it so the Stripe webhook records the fee as all the pro's.
        await stripePost(`payment_intents/${pi.id}`, new URLSearchParams({ 'metadata[kind]': 'trip_fee' }),
          `mowlist_tripfee_meta_${booking_id}`)
        // Charge only the trip fee from the hold; Stripe releases the rest.
        const cap = await stripePost(
          `payment_intents/${pi.id}/capture`,
          new URLSearchParams({ amount_to_capture: String(TRIP_FEE * 100) }),
          `mowlist_tripfee_${booking_id}`
        )
        if (!cap.ok) {
          console.error('Trip fee capture failed:', JSON.stringify(cap.data))
          return json({ error: 'We couldn’t process the cancellation. Please try again or use "Get help".' }, 502)
        }
        chargeId = cap.data.latest_charge || cap.data.charges?.data?.[0]?.id || null
      }
      feeCharged = TRIP_FEE

      // The whole fee goes to the pro.
      const { data: pro } = await supabaseAdmin
        .from('provider_profiles')
        .select('stripe_connect_account_id, stripe_connect_payouts_enabled')
        .eq('id', booking.provider_id)
        .maybeSingle()
      if (pro?.stripe_connect_account_id && pro?.stripe_connect_payouts_enabled && chargeId) {
        const tr = await stripePost('transfers', new URLSearchParams({
          amount: String(TRIP_FEE * 100),
          currency: 'usd',
          destination: pro.stripe_connect_account_id,
          source_transaction: chargeId,
          transfer_group: `booking_${booking_id}`,
          'metadata[booking_id]': booking_id,
          'metadata[kind]': 'trip_fee',
        }), `mowlist_tripfee_payout_${booking_id}`)
        feePaidOut = tr.ok
        if (!tr.ok) console.error('Trip fee transfer failed (pay manually):', booking_id, JSON.stringify(tr.data))
      } else {
        console.error('Trip fee not transferred: pro has no payout account yet', booking_id)
      }
    } else if (pi && pi.status !== 'canceled') {
      // Free cancel (or no hold to charge a fee from): release the hold.
      const cancel = await stripePost(
        `payment_intents/${pi.id}/cancel`,
        new URLSearchParams({ cancellation_reason: 'requested_by_customer' }),
        `mowlist_cancel_${booking_id}`
      )
      if (!cancel.ok) {
        console.error('Stripe cancel error:', JSON.stringify(cancel.data))
        return json({ error: 'We could not release your card hold. Please try again or use "Get help".' }, 502)
      }
      released = true
    } else if (pi) {
      released = true
    }

    const note = feeCharged
      ? `Cancelled by customer after pro was on the way: $${feeCharged} trip fee${feePaidOut ? ' paid to pro' : ' (payout to pro pending)'}`
      : reason ? `Cancelled by customer: ${String(reason).slice(0, 300)}` : 'Cancelled by customer'

    const { error: updErr } = await supabaseAdmin
      .from('bookings')
      .update({
        booking_status: 'cancelled',
        payment_status: feeCharged ? 'captured' : (booking.payment_status === 'authorized' || released ? 'refunded' : booking.payment_status),
        cancelled_by: 'customer',
        cancelled_at: new Date().toISOString(),
        cancellation_fee: feeCharged,
        ...(feeCharged ? { final_price: feeCharged, platform_fee: 0, provider_payout_amount: feeCharged } : {}),
        notes: booking.notes ? `${booking.notes}\n\n${note}` : note,
      })
      .eq('id', booking_id)

    if (updErr) {
      console.error('CRITICAL: Stripe updated but booking not marked cancelled', booking_id, updErr)
      return json({ error: 'Your cancellation went through in Stripe, but we could not update the booking. Please refresh.' }, 500)
    }

    // Stop any live offers going out for this job.
    await supabaseAdmin.from('pending_offers')
      .update({ response: 'expired', responded_at: new Date().toISOString() })
      .eq('booking_id', booking_id).is('response', null)

    await supabaseAdmin.from('booking_status_events').insert({
      booking_id, status: 'cancelled', changed_by_user_id: authData.user.id,
      metadata_json: { source: 'customer_cancel', trip_fee: feeCharged },
    })

    return json({ ok: true, hold_released: released, trip_fee: feeCharged })
  } catch (error: any) {
    console.error('cancel-booking error:', error)
    return json({ error: error.message || 'Cancel failed' }, 400)
  }
})
