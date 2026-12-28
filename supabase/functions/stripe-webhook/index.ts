// Supabase Edge Function: stripe-webhook
// Receives Stripe webhook events and updates our database accordingly.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

// Keep in sync with create-payment-intent / capture-payment.
const PLATFORM_FEE_PERCENT = 15 // MowList takes 15%

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')
const STRIPE_WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET')
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

/**
 * Verify the Stripe webhook signature
 * https://stripe.com/docs/webhooks/signatures
 */
async function verifyStripeSignature(body: string, sigHeader: string): Promise<boolean> {
  if (!STRIPE_WEBHOOK_SECRET) {
    // Never trust an unsigned event: without the secret, anyone could POST a
    // fake "payment succeeded" and mark bookings paid.
    console.error('CRITICAL: STRIPE_WEBHOOK_SECRET not set — rejecting webhook')
    return false
  }

  try {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(STRIPE_WEBHOOK_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )

    // Parse the signature header
    const elements = sigHeader.split(',').reduce((acc: Record<string, string>, item) => {
      const [key, value] = item.split('=')
      acc[key] = value
      return acc
    }, {})

    const t = elements.t
    const v1 = elements.v1
    if (!t || !v1) return false

    const signedPayload = `${t}.${body}`
    const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signedPayload))
    const expected = Array.from(new Uint8Array(signature))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')

    return expected === v1
  } catch (err) {
    console.error('Signature verification error:', err)
    return false
  }
}

/**
 * Record the webhook event for idempotency / audit
 */
async function recordEvent(eventId: string, eventType: string, payload: any): Promise<boolean> {
  // Check if already processed
  const { data: existing } = await supabaseAdmin
    .from('webhook_events')
    .select('id')
    .eq('stripe_event_id', eventId)
    .single()

  if (existing) {
    console.log(`Event ${eventId} already processed, skipping`)
    return false
  }

  // Insert (with conflict handling for race conditions)
  const { error } = await supabaseAdmin.from('webhook_events').insert({
    stripe_event_id: eventId,
    event_type: eventType,
    payload,
  })

  if (error && error.code !== '23505') {
    console.error('Failed to record event:', error)
  }
  return true
}

async function markEventProcessed(eventId: string, error?: string) {
  await supabaseAdmin
    .from('webhook_events')
    .update({ processed_at: new Date().toISOString(), error })
    .eq('stripe_event_id', eventId)
}

// The charge behind a PaymentIntent. Newer Stripe API versions send
// `latest_charge`; older ones send `charges.data[0]`. Missing both left
// payments.stripe_charge_id (and so the receipt) empty on one job.
function chargeIdOf(pi: any): string | null {
  return pi?.latest_charge || pi?.charges?.data?.[0]?.id || null
}

// When the hold was placed, from Stripe — not when this row happened to be
// written (a retried event once stamped a row two hours late).
function piCreatedIso(pi: any): string | undefined {
  return pi?.created ? new Date(pi.created * 1000).toISOString() : undefined
}

serve(async (req) => {
  console.log('[stripe-webhook] hit:', req.method, new URL(req.url).pathname)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  if (!STRIPE_SECRET_KEY) {
    console.error('[stripe-webhook] STRIPE_SECRET_KEY not set')
    return new Response(JSON.stringify({ error: 'STRIPE_SECRET_KEY not set' }), {
      status: 500,
      headers: corsHeaders,
    })
  }

  const sigHeader = req.headers.get('stripe-signature')
  const body = await req.text()
  console.log('[stripe-webhook] body length:', body.length, 'has signature:', !!sigHeader)

  // Verify signature. A request with NO signature header used to skip this
  // check entirely — every event must be signed by Stripe.
  const valid = sigHeader ? await verifyStripeSignature(body, sigHeader) : false
  if (!valid) {
    console.error('[stripe-webhook] missing or invalid signature — rejecting')
    return new Response(JSON.stringify({ error: 'Invalid signature' }), {
      status: 400,
      headers: corsHeaders,
    })
  }

  let event: any
  try {
    event = JSON.parse(body)
    console.log('[stripe-webhook] event type:', event.type, 'id:', event.id)
  } catch (err) {
    console.error('[stripe-webhook] INVALID JSON:', err)
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: corsHeaders,
    })
  }

  // Idempotency check
  const shouldProcess = await recordEvent(event.id, event.type, event.data?.object)
  if (!shouldProcess) {
    return new Response(JSON.stringify({ received: true, skipped: true }), {
      headers: corsHeaders,
    })
  }

  // Tips (create-tip) are their own small payments: they must never update a
  // booking's payment or add a mow payment row. create-tip records them itself.
  if (event.type.startsWith('payment_intent.') && event.data?.object?.metadata?.kind === 'tip') {
    return new Response(JSON.stringify({ received: true, skipped: 'tip' }), { headers: corsHeaders })
  }

  try {
    // Handle specific event types
    switch (event.type) {
      // MowList authorizes the card up front and captures after the customer
      // approves the work. With capture_method: 'manual', Stripe fires
      // `amount_capturable_updated` at authorization time and only fires
      // `payment_intent.succeeded` later, at capture. Both need handling:
      // authorization is when the booking becomes paid-for and trackable.
      case 'payment_intent.amount_capturable_updated': {
        const pi = event.data.object
        const bookingId = pi.metadata?.booking_id
        const userId = pi.metadata?.mowlist_user_id

        const totalAmount = pi.amount / 100
        // The hold includes PA sales tax; the fee estimate is on the pre-tax part.
        const holdRate = Math.max(0, Number(pi.metadata?.sales_tax_rate || 0))
        const holdPreTax = holdRate > 0 ? Math.round(pi.amount / (1 + holdRate)) : pi.amount
        // A discount (metadata.discount_cents) is covered by MowList; the pro's
        // share is on the full price.
        const holdFull = holdPreTax + Math.max(0, Number(pi.metadata?.discount_cents || 0))
        const platformFeeCents = Math.round(holdFull * PLATFORM_FEE_PERCENT / 100)
        const platformFee = platformFeeCents / 100
        const proPayout = (holdFull - platformFeeCents) / 100

        // Stripe can deliver events out of order. Never move a row that is
        // already captured, released or refunded back to 'authorized'.
        const { data: existingPay } = await supabaseAdmin
          .from('payments')
          .select('status')
          .eq('stripe_payment_intent_id', pi.id)
          .maybeSingle()
        if (existingPay && existingPay.status !== 'pending' && existingPay.status !== 'authorized') {
          console.log(`Skipping late authorized event for ${pi.id} (row is ${existingPay.status})`)
          break
        }

        const { error: dbErr1 } = await supabaseAdmin.from('payments').upsert(
          {
            booking_id: bookingId,
            customer_id: userId,
            stripe_payment_intent_id: pi.id,
            stripe_charge_id: chargeIdOf(pi),
            stripe_payment_method_id: pi.payment_method,
            amount: totalAmount,
            ...(piCreatedIso(pi) ? { created_at: piCreatedIso(pi) } : {}),
            platform_fee: platformFee,
            pro_payout_amount: proPayout,
            currency: pi.currency,
            status: 'authorized',
            payment_method_type: pi.payment_method_types?.[0] || null,
            metadata_json: pi.metadata || {},
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'stripe_payment_intent_id' }
        )
        if (dbErr1) throw new Error(`payments upsert failed: ${dbErr1.message}`)

        if (bookingId) {
          await supabaseAdmin
            .from('bookings')
            .update({
              payment_intent_id: pi.id,
              payment_status: 'authorized',
              // platform_fee / provider_payout_amount are NOT written here:
              // the hold can include the overgrown-surcharge cap, so it isn't
              // the final price. capture-payment records the real split.
            })
            .eq('id', bookingId)
        }
        break
      }

      case 'payment_intent.succeeded': {
        const pi = event.data.object
        const bookingId = pi.metadata?.booking_id
        const userId = pi.metadata?.mowlist_user_id
        const customerId = pi.customer
        const paymentMethodId = pi.payment_method

        // Fetch the charge to get the receipt URL (PaymentIntent's receipt_email
        // gets a Stripe-hosted receipt, but the URL lives on the charge object)
        // When the money actually moved, per Stripe.
        const capturedAtIso = new Date((event.created || Math.floor(Date.now() / 1000)) * 1000).toISOString()
        let chargeId: string | null = chargeIdOf(pi)
        if (!chargeId) {
          try {
            const fresh = await fetch(`https://api.stripe.com/v1/payment_intents/${pi.id}`, {
              headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` },
            })
            if (fresh.ok) chargeId = chargeIdOf(await fresh.json())
          } catch (e) {
            console.error('Failed to re-fetch PaymentIntent for its charge:', e)
          }
        }
        let receiptUrl: string | null = null
        if (chargeId) {
          try {
            const chargeResp = await fetch(
              `https://api.stripe.com/v1/charges/${chargeId}`,
              { headers: { 'Authorization': `Bearer ${STRIPE_SECRET_KEY}` } }
            )
            const chargeData = await chargeResp.json()
            receiptUrl = chargeData.receipt_url || null
          } catch (e) {
            console.error('Failed to fetch charge for receipt URL:', e)
          }
        }

        // Calculate platform fee and pro payout. When the booking was paid
        // through a connected pro account, Stripe already split the money
        // (application_fee_amount + transfer_data[destination]). For direct
        // MowList payments (no connected pro), the entire amount is the
        // platform's revenue — pro_payout_amount stays 0.
        // MowList uses separate charges and transfers, so there is no
        // `application_fee_amount` on the PaymentIntent — it used to be read
        // straight off the PI, which meant platform_fee was always $0 and the
        // pro's payout was recorded as the full ticket price.
        // Use what was actually captured (can be less than the hold) and the
        // pro's real rate (10% founding / 15% standard).
        const receivedCents: number = pi.amount_received ?? pi.amount
        let feePercent = PLATFORM_FEE_PERCENT
        let taxRate = 0
        if (bookingId) {
          const { data: feeData } = await supabaseAdmin.rpc('booking_fee_percent', { p_booking_id: bookingId })
          feePercent = Number(feeData ?? PLATFORM_FEE_PERCENT) || PLATFORM_FEE_PERCENT
          const { data: taxRow } = await supabaseAdmin.from('bookings').select('sales_tax_rate').eq('id', bookingId).maybeSingle()
          taxRate = Math.max(0, Number(taxRow?.sales_tax_rate || 0))
        }
        // A $15 late-cancel trip fee goes entirely to the pro (cancel-booking),
        // and isn't a lawn care charge, so no sales tax on it.
        if (pi.metadata?.kind === 'trip_fee') { feePercent = 0; taxRate = 0 }
        const totalAmount = receivedCents / 100
        // Same split as capture-payment: price + PA sales tax.
        const preTaxCents = taxRate > 0 ? Math.round(receivedCents / (1 + taxRate)) : receivedCents
        const salesTax = (receivedCents - preTaxCents) / 100
        // A friend's code / MowBucks discount is covered by MowList: the pro's
        // share is on the full price (same as capture-payment).
        const discountCents = pi.metadata?.kind === 'trip_fee' ? 0 : Math.max(0, Number(pi.metadata?.discount_cents || 0))
        const fullCents = preTaxCents + discountCents
        const platformFeeCents = Math.round(fullCents * feePercent / 100)
        const platformFee = platformFeeCents / 100
        const proPayout = (fullCents - platformFeeCents) / 100

        // Update or insert payment record
        const { error: dbErr2 } = await supabaseAdmin.from('payments').upsert(
          {
            booking_id: bookingId,
            customer_id: userId,
            stripe_payment_intent_id: pi.id,
            // Never blank out a charge id / receipt that capture-payment wrote.
            ...(chargeId ? { stripe_charge_id: chargeId } : {}),
            stripe_payment_method_id: paymentMethodId,
            amount: totalAmount,
            platform_fee: platformFee,
            pro_payout_amount: proPayout,
            sales_tax: salesTax,
            currency: pi.currency,
            // 'succeeded' is not one of the allowed payment statuses
            // (pending / authorized / captured / failed / refunded /
            // partially_refunded) — writing it silently failed the insert.
            status: 'captured',
            captured_at: capturedAtIso,
            ...(piCreatedIso(pi) ? { created_at: piCreatedIso(pi) } : {}),
            payment_method_type: pi.payment_method_types?.[0] || null,
            ...(receiptUrl ? { receipt_url: receiptUrl } : {}),
            metadata_json: pi.metadata || {},
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'stripe_payment_intent_id' }
        )
        if (dbErr2) throw new Error(`payments upsert failed: ${dbErr2.message}`)

        // Update booking: payment status, flip to 'booked', and save the pro's
        // payout amount on the booking itself (the pro earnings page reads
        // from bookings.provider_payout_amount). Only flip booking_status if
        // it's in 'provider_assigned' so we don't clobber in-progress jobs.
        if (bookingId) {
          // 'paid' is not an allowed payment_status value — this whole update
          // was being rejected by the CHECK constraint, so captured payments
          // never showed up on the booking.
          await supabaseAdmin
            .from('bookings')
            .update({
              payment_status: 'captured',
              payment_captured_at: capturedAtIso,
              final_price: totalAmount,
              platform_fee: platformFee,
              provider_payout_amount: proPayout,
              sales_tax_amount: salesTax,
            })
            .eq('id', bookingId)
        }

        // Belt-and-suspenders: explicitly attach the payment method to the customer
        // (in case setup_future_usage didn't auto-attach it)
        if (customerId && paymentMethodId) {
          try {
            // Attach to customer (idempotent — Stripe ignores if already attached)
            const attachResp = await fetch(
              `https://api.stripe.com/v1/payment_methods/${paymentMethodId}/attach`,
              {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${STRIPE_SECRET_KEY}`,
                  'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: `customer=${customerId}`,
              }
            )
            const attachData = await attachResp.json()
            if (!attachResp.ok && attachData.error?.code !== 'resource_already_attached') {
              console.error('Failed to attach payment method:', JSON.stringify(attachData.error))
            } else {
              console.log(`Payment method ${paymentMethodId} attached to customer ${customerId}`)
            }
          } catch (attachErr) {
            console.error('Attach payment method error:', attachErr)
          }

          // If this is the user's first payment method, set it as default
          if (userId) {
            try {
              const { data: user } = await supabaseAdmin
                .from('users')
                .select('default_payment_method_id')
                .eq('id', userId)
                .single()
              if (!user?.default_payment_method_id) {
                await supabaseAdmin
                  .from('users')
                  .update({ default_payment_method_id: paymentMethodId })
                  .eq('id', userId)
                console.log(`Set default payment method for user ${userId}`)
              }
            } catch (defaultErr) {
              console.error('Set default error:', defaultErr)
            }
          }
        }

        console.log(`Payment succeeded for booking ${bookingId}`)
        break
      }

      case 'payment_intent.canceled': {
        // A card hold was released (customer cancelled for free, a duplicate
        // hold, or Stripe let an uncaptured hold expire). Nothing was charged,
        // so this is 'canceled' — never 'refunded'.
        const pi = event.data.object
        const bookingId = pi.metadata?.booking_id
        const canceledAtIso = pi.canceled_at
          ? new Date(pi.canceled_at * 1000).toISOString()
          : new Date((event.created || Math.floor(Date.now() / 1000)) * 1000).toISOString()

        const { error: dbErrC } = await supabaseAdmin.from('payments').upsert(
          {
            booking_id: bookingId,
            customer_id: pi.metadata?.mowlist_user_id,
            stripe_payment_intent_id: pi.id,
            amount: pi.amount / 100,
            currency: pi.currency,
            status: 'canceled',
            canceled_at: canceledAtIso,
            ...(piCreatedIso(pi) ? { created_at: piCreatedIso(pi) } : {}),
            metadata_json: { ...(pi.metadata || {}), cancellation_reason: pi.cancellation_reason || null },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'stripe_payment_intent_id' }
        )
        if (dbErrC) throw new Error(`payments upsert failed: ${dbErrC.message}`)

        // Only touch a booking that is itself cancelled and still points at
        // this hold (a released duplicate hold must not relabel a live job).
        if (bookingId) {
          await supabaseAdmin
            .from('bookings')
            .update({ payment_status: 'canceled' })
            .eq('id', bookingId)
            .eq('payment_intent_id', pi.id)
            .eq('booking_status', 'cancelled')
            .in('payment_status', ['authorized', 'refunded'])
        }
        break
      }

      case 'payment_intent.payment_failed': {
        const pi = event.data.object
        const bookingId = pi.metadata?.booking_id

        const { error: dbErr3 } = await supabaseAdmin.from('payments').upsert(
          {
            booking_id: bookingId,
            customer_id: pi.metadata?.mowlist_user_id,
            stripe_payment_intent_id: pi.id,
            amount: pi.amount / 100,
            currency: pi.currency,
            status: 'failed',
            metadata_json: pi.metadata || {},
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'stripe_payment_intent_id' }
        )
        if (dbErr3) throw new Error(`payments upsert failed: ${dbErr3.message}`)

        if (bookingId) {
          await supabaseAdmin
            .from('bookings')
            .update({ payment_status: 'failed' })
            .eq('id', bookingId)
        }

        console.log(`Payment failed for booking ${bookingId}`)
        break
      }

      case 'charge.refunded': {
        const charge = event.data.object
        const piId = charge.payment_intent

        const refundedAmount = Number(charge.amount_refunded || 0) / 100
        const fullyRefunded = !!charge.refunded || (charge.amount_refunded ?? 0) >= (charge.amount_captured ?? charge.amount ?? 0)
        if (piId) {
          await supabaseAdmin
            .from('payments')
            .update({
              status: fullyRefunded ? 'refunded' : 'partially_refunded',
              refunded_amount: refundedAmount,
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_payment_intent_id', piId)
        }

        // Update booking status
        const { data: payment } = await supabaseAdmin
          .from('payments')
          .select('booking_id')
          .eq('stripe_payment_intent_id', piId)
          .single()
        if (payment?.booking_id) {
          await supabaseAdmin
            .from('bookings')
            .update(fullyRefunded
              ? { booking_status: 'cancelled', payment_status: 'refunded' }
              : { payment_status: 'partially_refunded' })
            .eq('id', payment.booking_id)
        }
        break
      }

      case 'account.updated': {
        // Stripe Connect account status update
        const account = event.data.object
        const connectId = account.id

        await supabaseAdmin
          .from('provider_profiles')
          .update({
            stripe_connect_charges_enabled: account.charges_enabled || false,
            stripe_connect_payouts_enabled: account.payouts_enabled || false,
            stripe_connect_onboarding_complete: account.details_submitted || false,
            // Was never updated, so every pro stayed 'pending' forever.
            payout_status: account.payouts_enabled ? 'active' : 'pending',
          })
          .eq('stripe_connect_account_id', connectId)

        console.log(`Connect account ${connectId} updated`)
        break
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        // For pro subscriptions
        const sub = event.data.object
        const providerId = sub.metadata?.provider_id

        if (providerId) {
          const tier = sub.metadata?.tier || 'basic'
          await supabaseAdmin
            .from('provider_profiles')
            .update({
              stripe_subscription_id: sub.id,
              subscription_tier: tier,
              subscription_status: sub.status,
            })
            .eq('id', providerId)
        }
        break
      }

      default:
        console.log(`Unhandled event type: ${event.type}`)
    }

    await markEventProcessed(event.id)
    return new Response(JSON.stringify({ received: true }), {
      headers: corsHeaders,
    })
  } catch (err: any) {
    console.error(`Error processing ${event.type}:`, err)
    await markEventProcessed(event.id, err.message)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: corsHeaders,
    })
  }
})
