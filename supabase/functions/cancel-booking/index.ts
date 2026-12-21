// Supabase Edge Function: cancel-booking
// Lets a customer cancel for free until their pro is on the way.
// Releases the card hold in Stripe so the money is never charged.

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

// Free cancellation until the pro has started heading over.
const CANCELLABLE = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const { booking_id, reason } = await req.json()
    if (!booking_id) return json({ error: 'booking_id is required' }, 400)

    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token)
    if (authErr || !authData?.user) return json({ error: 'Please sign in again.' }, 401)

    const { data: booking } = await supabaseAdmin
      .from('bookings')
      .select('id, customer_id, booking_status, payment_status, payment_intent_id, notes')
      .eq('id', booking_id)
      .maybeSingle()

    if (!booking) return json({ error: 'Booking not found.' }, 404)
    if (booking.customer_id !== authData.user.id) {
      return json({ error: 'This booking belongs to a different account.' }, 403)
    }
    if (booking.booking_status === 'cancelled') return json({ ok: true, already: true })
    if (!CANCELLABLE.includes(booking.booking_status)) {
      return json({
        error: 'Your pro is already on the way, so this can no longer be cancelled in the app. Use "Get help" on the job and we\'ll sort it out.',
      }, 409)
    }

    // Release the card hold. A PaymentIntent that's only authorized can be
    // cancelled outright — nothing was ever charged.
    let released = false
    if (booking.payment_intent_id && STRIPE_SECRET_KEY) {
      const piResp = await fetch(
        `https://api.stripe.com/v1/payment_intents/${booking.payment_intent_id}`,
        { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } }
      )
      const pi = await piResp.json()
      if (piResp.ok && pi.status === 'succeeded') {
        // Should never happen before the job is done — don't silently keep money.
        return json({ error: 'This booking was already charged. Use "Get help" and we\'ll refund you.' }, 409)
      }
      if (piResp.ok && pi.status !== 'canceled') {
        const cancelResp = await fetch(
          `https://api.stripe.com/v1/payment_intents/${booking.payment_intent_id}/cancel`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              'Idempotency-Key': `mowlist_cancel_${booking_id}`,
            },
            body: new URLSearchParams({ cancellation_reason: 'requested_by_customer' }).toString(),
          }
        )
        if (!cancelResp.ok) {
          const err = await cancelResp.json()
          console.error('Stripe cancel error:', JSON.stringify(err))
          return json({ error: 'We could not release your card hold. Please try again or use "Get help".' }, 502)
        }
        released = true
      } else if (piResp.ok) {
        released = true
      }
    }

    const note = reason ? `Cancelled by customer: ${String(reason).slice(0, 300)}` : 'Cancelled by customer'
    const { error: updErr } = await supabaseAdmin
      .from('bookings')
      .update({
        booking_status: 'cancelled',
        payment_status: booking.payment_status === 'authorized' || released ? 'refunded' : booking.payment_status,
        notes: booking.notes ? `${booking.notes}\n\n${note}` : note,
      })
      .eq('id', booking_id)

    if (updErr) {
      console.error('CRITICAL: hold released but booking not marked cancelled', booking_id, updErr)
      return json({ error: 'Your card hold was released, but we could not update the booking. Please refresh.' }, 500)
    }

    return json({ ok: true, hold_released: released })
  } catch (error: any) {
    console.error('cancel-booking error:', error)
    return json({ error: error.message || 'Cancel failed' }, 400)
  }
})
