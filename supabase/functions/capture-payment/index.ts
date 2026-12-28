// Supabase Edge Function: capture-payment
// Captures a previously authorized PaymentIntent (manual capture).
// Called when:
//   1. Customer approves the completed work (immediate capture)
//   2. pg_cron job auto-captures after 24h (no action by customer)
//
// The PaymentIntent must have been created with `capture_method: 'manual'`
// (which is what create-payment-intent does for MowList).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Keep in sync with create-payment-intent.
const PLATFORM_FEE_PERCENT = 15 // MowList takes 15%

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
// The hourly 24-hour auto-release (auto_capture_pending_bookings, migration
// 37) calls this with the x-cron-secret header.
const CRON_SECRET = Deno.env.get('CRON_SECRET') || ''

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

  const isCron = CRON_SECRET !== '' && (req.headers.get('x-cron-secret') || '') === CRON_SECRET
  let bookingIdForError: string | null = null

  try {
    const { booking_id, reason } = await req.json()
    bookingIdForError = booking_id || null

    if (!booking_id) {
      throw new Error('booking_id is required')
    }

    // Fetch the booking to find the payment intent + who to pay
    const { data: booking, error: bErr } = await supabaseAdmin
      .from('bookings')
      .select(`
        id, payment_intent_id, payment_status, booking_status, customer_id,
        provider_id, estimated_price, provider_payout_amount,
        surcharge_amount, sales_tax_rate, discount_amount, customer_approved_at, auto_capture_at,
        provider_profiles!bookings_provider_id_fkey(
          stripe_connect_account_id, stripe_connect_payouts_enabled
        )
      `)
      .eq('id', booking_id)
      .single()

    if (bErr || !booking) {
      throw new Error('Booking not found')
    }

    if (booking.payment_status === 'captured') {
      return new Response(
        JSON.stringify({ ok: true, message: 'Payment already captured', payment_intent_id: booking.payment_intent_id }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      )
    }

    // ── Only capture when the money has actually been earned. ──
    // Either the customer approved the work, or the 24-hour review window
    // ran out without a dispute. This used to accept any caller with any
    // booking_id, so a card could be charged before the job was approved.
    const authHeader = req.headers.get('Authorization') || ''
    const token = authHeader.replace(/^Bearer\s+/i, '')
    const isServer = token !== '' && token === SUPABASE_SERVICE_ROLE_KEY
    const windowExpired =
      booking.booking_status === 'pending_review' &&
      !!booking.auto_capture_at &&
      new Date(booking.auto_capture_at).getTime() <= Date.now()
    if (isCron) {
      // The auto-release may only charge once the 24 hours are up.
      if (!windowExpired) {
        return new Response(
          JSON.stringify({ error: 'Review window has not passed (or the job is not waiting for review).' }),
          { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    } else if (!isServer) {
      const { data: authData } = token ? await supabaseAdmin.auth.getUser(token) : { data: null as any }
      const callerId = authData?.user?.id
      const customerApproved =
        !!booking.customer_approved_at && callerId === booking.customer_id &&
        booking.booking_status === 'pending_review'
      // Anyone signed in may nudge a job whose window has already run out
      // (same thing the hourly job does).
      if (!customerApproved && !(windowExpired && !!callerId)) {
        return new Response(
          JSON.stringify({ error: 'This payment is not ready to be released yet.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        )
      }
    }
    if (booking.booking_status === 'disputed') {
      throw new Error('This job is under dispute — payment stays on hold.')
    }

    // Fall back to the payments table for bookings paid before
    // create-payment-intent started writing bookings.payment_intent_id.
    let paymentIntentId: string | null = booking.payment_intent_id
    if (!paymentIntentId) {
      const { data: payment } = await supabaseAdmin
        .from('payments')
        .select('stripe_payment_intent_id')
        .eq('booking_id', booking_id)
        .not('stripe_payment_intent_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      paymentIntentId = payment?.stripe_payment_intent_id ?? null
      if (paymentIntentId) {
        await supabaseAdmin
          .from('bookings')
          .update({ payment_intent_id: paymentIntentId })
          .eq('id', booking_id)
      }
    }

    if (!paymentIntentId) {
      throw new Error('No payment intent on this booking')
    }

    // Capture only what the job actually cost: the booked price plus any
    // overgrown surcharge the pro applied. The hold may be larger (it covers
    // the most the surcharge could be); Stripe releases the rest automatically.
    // PA sales tax goes on top of that. MowList keeps the tax (it pays it to
    // the state); the pro's payout and MowList's fee are on the pre-tax price.
    const taxRate = Math.max(0, Number((booking as any).sales_tax_rate || 0))
    // A friend's code or MowBucks (discount_amount, migration 55) comes off
    // what the customer pays, before tax. MowList covers it: the pro is still
    // paid on the full price (below). At least $1 is always charged.
    const fullCents = Math.round(
      (Number(booking.estimated_price || 0) + Number((booking as any).surcharge_amount || 0)) * 100
    )
    const discountCents = Math.min(
      Math.max(0, Math.round(Number((booking as any).discount_amount || 0) * 100)),
      Math.max(0, fullCents - 100),
    )
    const preTaxCents = fullCents - discountCents
    const captureCents = preTaxCents + Math.round(preTaxCents * taxRate)
    const captureBody = new URLSearchParams()
    if (captureCents > 0) captureBody.append('amount_to_capture', String(captureCents))

    // The pro's rate: 10% for founding pros, otherwise 15%.
    const { data: feeData } = await supabaseAdmin.rpc('booking_fee_percent', { p_booking_id: booking_id })
    const feePercent = Number(feeData ?? PLATFORM_FEE_PERCENT) || PLATFORM_FEE_PERCENT

    // Capture the payment in Stripe
    const captureResp = await fetch(
      `https://api.stripe.com/v1/payment_intents/${paymentIntentId}/capture`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          // A double tap on Approve (or Approve racing the 24-hour auto
          // release) gets the same answer instead of a "already captured" error.
          'Idempotency-Key': `mowlist_capture_${booking_id}_${captureCents}`,
        },
        body: captureBody.toString(),
      }
    )

    const captureData = await captureResp.json()
    if (!captureResp.ok) {
      console.error('Stripe capture error:', JSON.stringify(captureData))
      throw new Error(captureData.error?.message || 'Failed to capture payment')
    }

    // ---------------------------------------------------------------------
    // Pay the pro (separate charges and transfers)
    //
    // The charge lands on the MowList platform account because the pro isn't
    // known when the customer pays. Now that the job is approved and we know
    // who did it, move their cut to their connected account. `source_transaction`
    // ties the transfer to this specific charge so Stripe waits for the funds
    // to become available instead of drawing on the platform balance.
    //
    // This is best-effort: a failed transfer must never roll back a successful
    // capture. It's logged and left for the admin payouts screen to retry.
    // ---------------------------------------------------------------------
    let transferId: string | null = null
    let transferError: string | null = null
    const capturedCents: number = captureData.amount_received ?? captureData.amount ?? 0
    // Declared out here: it used to live inside the if-block below and the
    // payouts insert further down crashed with a ReferenceError right after
    // the pro had been paid, leaving the booking looking unpaid.
    // Split what was captured back into price and tax. (Exact: for any
    // price p, round(p * (1 + r)) / (1 + r) rounds back to p.)
    const capturedPreTaxCents = taxRate > 0 ? Math.round(capturedCents / (1 + taxRate)) : capturedCents
    const capturedTaxCents = capturedCents - capturedPreTaxCents
    // The pro's share is on the full price, before any discount.
    const payoutCents = Math.round((capturedPreTaxCents + discountCents) * (100 - feePercent) / 100)
    // A transfer tied to this charge (source_transaction) can't be bigger than
    // the charge. If a discount pushes the payout above it, the rest is sent
    // from MowList's balance by hold-plan-visits (pending_transfers).
    const transferCents = Math.min(payoutCents, capturedCents)
    const topupCents = payoutCents - transferCents
    const proProfile: any = (booking as any).provider_profiles
    // Older Stripe API versions return charges.data[0] instead of latest_charge.
    const chargeId: string | null = captureData.latest_charge || captureData.charges?.data?.[0]?.id || null
    const capturedAtIso = new Date().toISOString()

    if (proProfile?.stripe_connect_account_id && proProfile?.stripe_connect_payouts_enabled && chargeId) {

      if (transferCents > 0) {
        const transferParams = new URLSearchParams()
        transferParams.append('amount', String(transferCents))
        transferParams.append('currency', 'usd')
        transferParams.append('destination', proProfile.stripe_connect_account_id)
        transferParams.append('source_transaction', chargeId)
        transferParams.append('transfer_group', `booking_${booking_id}`)
        transferParams.append('metadata[booking_id]', booking_id)

        const transferResp = await fetch('https://api.stripe.com/v1/transfers', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            // Never pay a pro twice for the same booking, even if this function
            // is retried by pg_cron or double-clicked by the customer.
            'Idempotency-Key': `mowlist_payout_${booking_id}`,
          },
          body: transferParams.toString(),
        })
        const transferData = await transferResp.json()
        if (transferResp.ok) {
          transferId = transferData.id
        } else {
          transferError = transferData.error?.message || 'Transfer failed'
          console.error('Stripe transfer error:', JSON.stringify(transferData))
        }
      } else {
        transferError = `Nothing to transfer (${payoutCents} cents payout, ${capturedCents} cents captured)`
        console.error(transferError)
      }
    } else if (booking.provider_id) {
      transferError = 'Pro has no Stripe Connect account with payouts enabled'
      console.warn(transferError, { booking_id, provider_id: booking.provider_id })
    }

    // Record the payout. Idempotent via UNIQUE(booking_id) + upsert:
    // safe under concurrent retries of capture-payment (pg_cron vs manual
    // customer approval), because the second call will match the row from
    // the first and update it in place instead of inserting a duplicate.
    // Matches the stripe-webhook upsert pattern for the `payments` table.
    //
    // A failed transfer still gets a row, as 'pending' with no transfer id, so
    // money owed to a pro always shows up in the books (and in the
    // "captured with no payout" check) instead of disappearing.
    if (booking.provider_id && topupCents > 0) {
      const { error: topErr } = await supabaseAdmin.from('pending_transfers').insert({
        provider_id: booking.provider_id, amount: topupCents / 100, kind: 'discount_topup', booking_id,
      })
      if (topErr && !String(topErr.message).includes('duplicate')) console.error('Could not queue discount top-up', booking_id, topErr)
    }
    if (booking.provider_id && transferCents > 0) {
      const { error: payoutErr } = await supabaseAdmin.from('payouts').upsert(
        {
          provider_id: booking.provider_id,
          booking_id,
          stripe_transfer_id: transferId,
          amount: transferCents / 100,
          currency: 'usd',
          status: transferId ? 'paid' : 'pending',
          payout_date: transferId ? capturedAtIso : null,
          updated_at: capturedAtIso,
        },
        { onConflict: 'booking_id' }
      )
      if (payoutErr) console.error('payouts upsert failed:', booking_id, payoutErr.message)
    }
    if (transferId) {
      await supabaseAdmin.from('provider_profiles')
        .update({ payout_status: 'active' })
        .eq('id', booking.provider_id)
        .neq('payout_status', 'active')
    }

    // Record the charge in payments right here, from the capture itself, so
    // captured_at, the charge id and the receipt never depend on a webhook
    // arriving (or arriving late). The webhook writes the same row by
    // payment intent id, so whichever lands second just fills the same fields.
    let receiptUrl: string | null = null
    if (chargeId) {
      try {
        const chargeResp = await fetch(`https://api.stripe.com/v1/charges/${chargeId}`, {
          headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` },
        })
        if (chargeResp.ok) receiptUrl = (await chargeResp.json()).receipt_url || null
      } catch (e) {
        console.error('Could not fetch charge for receipt URL:', e)
      }
    }
    const { error: payErr } = await supabaseAdmin.from('payments').upsert(
      {
        booking_id,
        customer_id: booking.customer_id,
        stripe_payment_intent_id: paymentIntentId,
        stripe_charge_id: chargeId,
        amount: capturedCents / 100,
        platform_fee: (capturedPreTaxCents + discountCents - payoutCents) / 100,
        pro_payout_amount: payoutCents / 100,
        sales_tax: capturedTaxCents / 100,
        currency: captureData.currency || 'usd',
        status: 'captured',
        captured_at: capturedAtIso,
        ...(captureData.created ? { created_at: new Date(captureData.created * 1000).toISOString() } : {}),
        ...(receiptUrl ? { receipt_url: receiptUrl } : {}),
        updated_at: capturedAtIso,
      },
      { onConflict: 'stripe_payment_intent_id' }
    )
    if (payErr) console.error('payments upsert failed:', booking_id, payErr.message)

    // Update the booking
    const updates: any = {
      payment_status: 'captured',
      payment_captured_at: capturedAtIso,
      final_price: capturedCents / 100,
      platform_fee: (capturedPreTaxCents + discountCents - payoutCents) / 100,
      provider_payout_amount: payoutCents / 100,
      sales_tax_amount: capturedTaxCents / 100,
    }
    if (transferId) {
      updates.stripe_transfer_id = transferId
      updates.provider_paid_at = new Date().toISOString()
    }

    // If reason is 'auto_capture' (called by pg_cron) and booking is still pending_review,
    // mark it completed. If customer approved manually, this is already done.
    if (booking.booking_status === 'pending_review') {
      updates.booking_status = 'completed'
      updates.completed_at = new Date().toISOString()
    }
    if (isCron) updates.auto_capture_last_error = null  // column from migration 37

    await supabaseAdmin
      .from('bookings')
      .update(updates)
      .eq('id', booking_id)

    return new Response(
      JSON.stringify({
        ok: true,
        payment_intent_id: paymentIntentId,
        amount_captured: captureData.amount_received,
        reason: reason || 'manual',
        transfer_id: transferId,
        transfer_error: transferError,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  } catch (error: any) {
    console.error('capture-payment error:', error)
    // Leave the job waiting for review so the hourly job retries; note why.
    if (isCron && bookingIdForError) {
      await supabaseAdmin.from('bookings')
        .update({ auto_capture_last_error: String(error?.message || error).slice(0, 500) })
        .eq('id', bookingIdForError)
    }
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    )
  }
})
