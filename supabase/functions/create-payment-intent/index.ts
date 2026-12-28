// Supabase Edge Function: create-payment-intent
// Creates a Stripe Customer (if needed) and a PaymentIntent.
// For paid bookings with assigned pros, also creates a Transfer to the pro's Connect account.
// Saves the customer ID to our users table so future payments can reuse the saved card.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const PLATFORM_FEE_PERCENT = 15 // MowList takes 15%

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

async function getOrCreateCustomer(userId: string, email: string, name?: string): Promise<string> {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('stripe_customer_id, phone')
    .eq('id', userId)
    .single()

  if (user?.stripe_customer_id) {
    return user.stripe_customer_id
  }

  // Search Stripe for existing customer
  const searchResp = await fetch(
    `https://api.stripe.com/v1/customers/search?query=email:'${encodeURIComponent(email)}'&limit=1`,
    { headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` } }
  )
  const searchData = await searchResp.json()

  let customerId: string
  if (searchData.data && searchData.data.length > 0) {
    customerId = searchData.data[0].id
  } else {
    const createParams = new URLSearchParams()
    createParams.append('email', email)
    if (name) createParams.append('name', name)
    if (user?.phone) createParams.append('phone', user.phone)
    createParams.append('metadata[mowlist_user_id]', userId)

    const createResp = await fetch('https://api.stripe.com/v1/customers', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: createParams.toString(),
    })
    const createData = await createResp.json()
    if (!createResp.ok) {
      throw new Error(createData.error?.message || 'Failed to create Stripe customer')
    }
    customerId = createData.id
  }

  await supabaseAdmin
    .from('users')
    .update({ stripe_customer_id: customerId })
    .eq('id', userId)

  return customerId
}

/**
 * Get the pro's Stripe Connect account for a booking.
 * Returns null if no pro assigned or pro hasn't connected Stripe.
 */
async function getProConnectAccount(bookingId: string): Promise<string | null> {
  const { data: booking } = await supabaseAdmin
    .from('bookings')
    .select(`
      provider_id,
      provider_profiles!bookings_provider_id_fkey(stripe_connect_account_id, stripe_connect_charges_enabled)
    `)
    .eq('id', bookingId)
    .single()

  if (!booking?.provider_profiles) return null
  const profile: any = booking.provider_profiles
  if (!profile.stripe_connect_charges_enabled) return null
  return profile.stripe_connect_account_id
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (!STRIPE_SECRET_KEY) {
    return new Response(
      JSON.stringify({ error: 'STRIPE_SECRET_KEY is not configured' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    )
  }

  try {
    const {
      booking_id,
      customer_email,
      customer_name,
      save_card,
      payment_method_id,
    } = await req.json()

    if (!booking_id) {
      throw new Error('booking_id is required')
    }

    // ── Who is paying? Take it from the signed-in session, never the body. ──
    // The client used to send user_id and amount itself, so anyone could pay
    // $1 for a $65 booking, or charge against another user's Stripe customer.
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.replace(/^Bearer\s+/i, '')
    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token)
    if (authErr || !authData?.user) {
      return new Response(
        JSON.stringify({ error: 'Please sign in again to pay.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }
    const user_id = authData.user.id

    // ── The booking must exist, belong to this customer, and be payable. ──
    // Paying for a booking_id that doesn't exist is how a customer could be
    // charged with no booking behind it.
    const { data: booking, error: bookingErr } = await supabaseAdmin
      .from('bookings')
      .select('id, customer_id, booking_status, payment_status, estimated_price, overgrown_surcharge_max, payment_intent_id, sales_tax_rate, discount_amount')
      .eq('id', booking_id)
      .maybeSingle()

    if (bookingErr || !booking) {
      throw new Error('Booking not found. Please start your booking again.')
    }
    if (booking.customer_id !== user_id) {
      throw new Error('This booking belongs to a different account.')
    }
    // Customers pay (card held) right after booking, before a pro is found.
    // The money is captured to MowList and transferred to whichever pro does
    // the job (capture-payment), so no pro is needed yet.
    const PAYABLE_STATUSES = [
      'requested', 'pushed_to_radar', 'matching_pending', 'searching_failed',
      'booked', 'provider_assigned', 'on_the_way', 'arrived', 'in_progress',
    ]
    if (!PAYABLE_STATUSES.includes(booking.booking_status)) {
      throw new Error('This booking can no longer be paid for.')
    }
    if (!['pending', 'failed'].includes(booking.payment_status ?? 'pending')) {
      throw new Error('This booking is already paid.')
    }

    // If an earlier attempt already authorized the card (e.g. a double tap,
    // or the webhook hasn't updated payment_status yet), don't hold it twice.
    if (booking.payment_intent_id) {
      const prevResp = await fetch(
        `https://api.stripe.com/v1/payment_intents/${booking.payment_intent_id}`,
        { headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` } }
      )
      if (prevResp.ok) {
        const prev = await prevResp.json()
        if (['requires_capture', 'succeeded', 'processing'].includes(prev.status)) {
          throw new Error('This booking is already paid.')
        }
      }
    }

    // The price comes from the booking row, not the browser.
    const amount = Number(booking.estimated_price)
    if (!amount || amount <= 0) {
      throw new Error('This booking has no price set. Please contact support.')
    }
    // Hold the booked price plus the most the overgrown-lawn surcharge could
    // be (the customer agreed to it at booking). Only what applies is
    // captured later; Stripe releases the rest.
    const surchargeCap = Math.max(0, Number(booking.overgrown_surcharge_max || 0))
    const baseCents = Math.round(amount * 100)
    // PA sales tax (rate stamped on the booking by the database) is added on
    // top. The pro's payout and MowList's fee are always on the pre-tax price.
    const taxRate = Math.max(0, Number((booking as any).sales_tax_rate || 0))
    // A friend's code or MowBucks lowers what the customer pays (before tax).
    // MowList covers it: the pro is still paid on the full price.
    const discountCents = Math.min(
      Math.max(0, Math.round(Number((booking as any).discount_amount || 0) * 100)),
      Math.max(0, baseCents - 100),
    )
    const preTaxHoldCents = baseCents - discountCents + Math.round(surchargeCap * 100)
    const amountInCents = preTaxHoldCents + Math.round(preTaxHoldCents * taxRate)

    const email = customer_email || authData.user.email || ''

    // Get or create the Stripe Customer
    const stripeCustomerId = await getOrCreateCustomer(user_id, email, customer_name)

    // Check if there's a pro with Stripe Connect set up for this booking
    const proConnectAccountId = await getProConnectAccount(booking_id)
    // MowList's cut is the same whether or not a pro is attached yet — the pro
    // is usually assigned AFTER payment, and the payout is transferred at
    // capture time. Computing the fee only when a pro already existed meant
    // provider_payout_amount was recorded as the full ticket price.
    // Estimate only, on the booked price. capture-payment records the final
    // split using the pro's actual rate and any surcharge.
    const platformFeeCents = Math.round(baseCents * PLATFORM_FEE_PERCENT / 100)

    // Build the PaymentIntent
    const params = new URLSearchParams()
    params.append('amount', amountInCents.toString())
    params.append('currency', 'usd')
    params.append('customer', stripeCustomerId)
    // Manual capture: the customer's card is AUTHORIZED at booking time
    // but the charge isn't captured until the pro finishes the job AND
    // the customer approves (or the 24h window expires).
    // See capture-payment edge function for the actual capture.
    params.append('capture_method', 'manual')
    params.append('metadata[sales_tax_rate]', String(taxRate))
    if (discountCents > 0) params.append('metadata[discount_cents]', String(discountCents))
    params.append('automatic_payment_methods[enabled]', 'true')

    if (payment_method_id) {
      // Using a saved card: attach the payment method to the PaymentIntent
      // The frontend will confirm via stripe.confirmCardPayment(clientSecret)
      params.append('payment_method', payment_method_id)
    } else if (save_card) {
      // New card with save-for-future-use: setup_future_usage tells Stripe to
      // attach the payment method to the customer after the payment succeeds
      params.append('setup_future_usage', 'off_session')
    }

    // NOTE ON PAYOUTS — do NOT add transfer_data / application_fee_amount here.
    //
    // `transfer_data[destination]` (a "destination charge") has to name the
    // connected account at PaymentIntent creation time. On MowList the customer
    // pays BEFORE a pro accepts the job, so at this moment there usually is no
    // pro yet — which is exactly why payouts were landing in the platform
    // account instead of the pro's.
    //
    // MowList uses "separate charges and transfers" instead: the charge lands
    // on the platform account, and capture-payment creates a Transfer to the
    // pro's connected account once the job is approved and the pro is known.
    // `platformFeeCents` below is kept for reporting/metadata only.

    params.append('metadata[booking_id]', booking_id)
    params.append('metadata[mowlist_user_id]', user_id)
    if (email) params.append('receipt_email', email)
    if (customer_name) params.append('metadata[customer_name]', customer_name)
    if (proConnectAccountId) {
      params.append('metadata[pro_connect_account]', proConnectAccountId)
    }
    params.append('description', `MowList Booking #${booking_id.slice(0, 8)}`)

    const response = await fetch('https://api.stripe.com/v1/payment_intents', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })

    const data = await response.json()
    if (!response.ok) {
      console.error('Stripe error:', JSON.stringify(data))
      throw new Error(data.error?.message || 'Stripe API error')
    }

    // Record the PaymentIntent on the booking. capture-payment reads
    // `bookings.payment_intent_id` to know what to capture — nothing was ever
    // writing it, so every capture failed with "No payment intent on this
    // booking" and authorized funds silently expired instead of being charged.
    const { error: linkErr } = await supabaseAdmin
      .from('bookings')
      .update({
        payment_intent_id: data.id,
        platform_fee: platformFeeCents / 100,
        provider_payout_amount: (baseCents - platformFeeCents) / 100,
      })
      .eq('id', booking_id)

    if (linkErr) {
      // Don't fail the payment over this, but make it loud — an unlinked
      // PaymentIntent means the money can never be captured.
      console.error('CRITICAL: could not link payment_intent to booking', booking_id, linkErr)
    }

    return new Response(
      JSON.stringify({
        clientSecret: data.client_secret,
        paymentIntentId: data.id,
        amount: data.amount,
        customerId: stripeCustomerId,
        platformFeeCents,
        hasConnect: !!proConnectAccountId,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})
