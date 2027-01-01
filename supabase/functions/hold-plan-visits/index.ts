// Supabase Edge Function: hold-plan-visits
//
// Runs on a schedule (every hour). Three jobs (the third is below):
//   1. Creates the next visit for every weekly / every-2-weeks plan that's
//      due within 2 days (create_due_plan_visits in 33_recurring_plans.sql).
//      Those visits go straight to the customer's regular pro or to matching.
//   2. Places a card hold on each plan visit — and each booking made more
//      than 5 days ahead (hold_scheduled) — that doesn't have one yet, using
//      the card the customer saved (off-session, manual
//      capture: nothing is charged until the customer approves the work or
//      the 24-hour review window passes — same as every other booking).
//
// A card that’s declined is retried once a day (or on the next run if the
// customer adds a new card); the visit is kept off the job board meanwhile.
// If it still hasn’t gone
// through the day before the visit, the visit is cancelled so no pro mows
// a lawn that can't be paid for.
//
// 3. Jobs no pro has claimed (migration 57): the evening before, the
// customer gets one "still looking" email; once the day is over with no
// pro, the hold is released and that visit is cancelled ("No pro found",
// with a link to pick a new day). Unpaid, abandoned bookings whose day has
// passed are cancelled quietly.
//
// Only callable with the service role key (Authorization: Bearer <key>)
// or the CRON_SECRET (x-cron-secret header).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')!
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const CRON_SECRET = Deno.env.get('CRON_SECRET') || ''

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// Dates are Wilkes-Barre dates (America/New_York), the same as the visit
// dates customers pick — not UTC, which rolls over at 7–8 pm here.
const ET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
function etDate(offsetDays = 0) {
  return ET.format(new Date(Date.now() + offsetDays * 86400000))
}

// Visits that haven't started yet (only these are cancelled for a failed card).
const NOT_STARTED = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed', 'booked', 'provider_assigned']

async function stripe(path: string, method: 'GET' | 'POST', params?: URLSearchParams, idempotencyKey?: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  }
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
  const url = `https://api.stripe.com/v1/${path}${method === 'GET' && params ? `?${params}` : ''}`
  const res = await fetch(url, {
    method,
    headers,
    body: method === 'POST' && params ? params.toString() : undefined,
  })
  const data = await res.json()
  return { ok: res.ok, data }
}

// The customer's saved card: their default, else the newest card on file.
async function savedCard(customerId: string): Promise<string | null> {
  const cust = await stripe(`customers/${customerId}`, 'GET')
  const def = cust.ok ? cust.data?.invoice_settings?.default_payment_method : null
  if (typeof def === 'string' && def) return def
  const list = await stripe('payment_methods', 'GET', new URLSearchParams({ customer: customerId, type: 'card', limit: '1' }))
  return list.ok ? list.data?.data?.[0]?.id ?? null : null
}

serve(async (req) => {
  const bearer = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  const cronHeader = req.headers.get('x-cron-secret') || ''
  const authorized =
    bearer === SUPABASE_SERVICE_ROLE_KEY || (CRON_SECRET !== '' && cronHeader === CRON_SECRET)
  if (!authorized) return json({ error: 'Not allowed' }, 401)

  const summary = { created: 0, held: 0, declined: 0, cancelled: 0, skipped: 0, errors: [] as string[] }

  // 1. Create due visits.
  const { data: created, error: createErr } = await supabaseAdmin.rpc('create_due_plan_visits')
  if (createErr) summary.errors.push(`create_due_plan_visits: ${createErr.message}`)
  else summary.created = Number(created) || 0

  // 2. Hold cards for plan visits that need it.
  const today = etDate(0)
  const horizon = etDate(2)
  const tomorrow = etDate(1)

  const { data: visits, error: visitsErr } = await supabaseAdmin
    .from('bookings')
    .select('id, plan_id, hold_scheduled, customer_id, estimated_price, overgrown_surcharge_max, sales_tax_rate, discount_amount, scheduled_date, booking_status, payment_status, payment_intent_id, updated_at')
    .or('plan_id.not.is.null,hold_scheduled.eq.true')
    .in('payment_status', ['pending', 'failed'])
    .is('payment_intent_id', null)
    .not('booking_status', 'in', '(cancelled,completed,refunded,disputed)')
    .lte('scheduled_date', horizon)
    .limit(200)

  if (visitsErr) {
    summary.errors.push(`load visits: ${visitsErr.message}`)
    return json(summary, 500)
  }

  // The first visit of each plan is paid by the customer at checkout, like
  // any booking — only the automatic visits after it are held here.
  const planIds = [...new Set((visits || []).map((v: any) => v.plan_id).filter(Boolean))]
  const { data: plans } = planIds.length
    ? await supabaseAdmin.from('service_plans').select('template_booking_id').in('id', planIds)
    : { data: [] as any[] }
  const firstVisits = new Set((plans || []).map((p: any) => p.template_booking_id))

  for (const v of visits || []) {
    // (unless the customer booked it far ahead and asked us to hold it later)
    if (firstVisits.has(v.id) && !v.hold_scheduled) continue
    try {
      const { data: user } = await supabaseAdmin
        .from('users').select('stripe_customer_id, email').eq('id', v.customer_id).maybeSingle()
      const customerId = user?.stripe_customer_id
      const pm = customerId ? await savedCard(customerId) : null

      let ok = false
      if (customerId && pm) {
        // MowBucks / friend's code come off before tax (MowList covers them).
        const priceCents = Math.round(Number(v.estimated_price) * 100)
        const discCents = Math.min(Math.round(Math.max(0, Number((v as any).discount_amount || 0)) * 100), Math.max(0, priceCents - 100))
        const preTaxCents = priceCents - discCents +
          Math.round(Math.max(0, Number(v.overgrown_surcharge_max || 0)) * 100)
        // PA sales tax on top (rate stamped on the visit by the database).
        const taxRate = Math.max(0, Number(v.sales_tax_rate || 0))
        const amountCents = preTaxCents + Math.round(preTaxCents * taxRate)
        const params = new URLSearchParams()
        params.append('amount', String(amountCents))
        params.append('currency', 'usd')
        params.append('customer', customerId)
        params.append('payment_method', pm)
        params.append('off_session', 'true')
        params.append('confirm', 'true')
        params.append('capture_method', 'manual')
        params.append('metadata[booking_id]', v.id)
        params.append('metadata[mowlist_user_id]', v.customer_id)
        params.append('metadata[source]', 'service_plan')
        params.append('metadata[sales_tax_rate]', String(taxRate))
        if (discCents > 0) params.append('metadata[discount_cents]', String(discCents))
        params.append('description', `MowList visit #${v.id.slice(0, 8)}`)
        if (user?.email) params.append('receipt_email', user.email)

        // One attempt per visit, per card, per day: the hourly run reuses
        // the same answer (no double holds), and a new card the customer
        // adds is tried on the next run.
        const res = await stripe('payment_intents', 'POST', params, `mowlist_plan_hold_${v.id}_${pm}_${today}`)
        const pi = res.data?.error?.payment_intent || res.data
        if (res.ok && pi?.status === 'requires_capture') {
          const { data: saved, error: saveErr } = await supabaseAdmin
            .from('bookings')
            .update({ payment_intent_id: pi.id, payment_status: 'authorized', updated_at: new Date().toISOString() })
            .eq('id', v.id)
            .is('payment_intent_id', null)
            .select('id')
          if (saveErr) {
            summary.errors.push(`${v.id.slice(0, 8)}: held ${pi.id} but could not save it: ${saveErr.message}`)
          } else if (!saved || saved.length === 0) {
            // Another hold was recorded meanwhile: release this one.
            await stripe(`payment_intents/${pi.id}/cancel`, 'POST', new URLSearchParams({ cancellation_reason: 'duplicate' }), `mowlist_plan_hold_dup_${pi.id}`)
          }
          summary.held++
          ok = true
        } else {
          summary.declined++
          summary.errors.push(`${v.id.slice(0, 8)}: ${res.data?.error?.decline_code || res.data?.error?.code || res.data?.error?.message || pi?.status || 'stripe error'}`)
        }
      } else {
        summary.skipped++
      }

      if (!ok) {
        const dueSoon = v.scheduled_date && v.scheduled_date <= tomorrow
        if (dueSoon && NOT_STARTED.includes(v.booking_status)) {
          // Still no hold the day before: cancel this visit (the plan continues).
          // The event goes in first so the cancellation email can see why.
          await supabaseAdmin.from('booking_status_events').insert({
            booking_id: v.id, status: 'cancelled', metadata_json: { source: 'plan_card_declined' },
          })
          const { data: cancelled } = await supabaseAdmin
            .from('bookings')
            .update({ booking_status: 'cancelled', payment_status: 'failed', cancelled_by: 'system', cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq('id', v.id)
            .is('payment_intent_id', null)
            .in('booking_status', NOT_STARTED)
            .select('id')
          await supabaseAdmin.from('pending_offers')
            .update({ response: 'expired', responded_at: new Date().toISOString() })
            .eq('booking_id', v.id).is('response', null)
          if (cancelled && cancelled.length > 0) summary.cancelled++
        } else if (v.payment_status !== 'failed') {
          // Emails the customer ("Your card didn't go through") and takes the
          // visit off the job board until a hold goes through.
          await supabaseAdmin.from('bookings').update({ payment_status: 'failed' }).eq('id', v.id)
        }
      }
    } catch (err) {
      summary.errors.push(`${v.id.slice(0, 8)}: ${(err as Error).message}`)
    }
  }

  // ── 3. Jobs no pro has claimed (migration 57) ──
  const WAITING = ['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed']
  const unclaimed = { warned: 0, no_pro_found: 0, expired_unpaid: 0 }
  const etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
  if (etHour >= 17) {
    // From 5 pm the day before: one "still looking" email (send-job-email).
    // Not for jobs booked in the last 2 hours, and only paid (held) jobs.
    const { data: warned, error: warnErr } = await supabaseAdmin
      .from('bookings')
      .update({ unclaimed_warned_at: new Date().toISOString() })
      .is('provider_id', null)
      .in('booking_status', WAITING)
      .eq('scheduled_date', tomorrow)
      .eq('payment_status', 'authorized')
      .is('unclaimed_warned_at', null)
      .lt('created_at', new Date(Date.now() - 2 * 3600000).toISOString())
      .select('id')
    if (warnErr) summary.errors.push(`unclaimed warn: ${warnErr.message}`)
    unclaimed.warned = warned?.length || 0
  }

  // The visit day is over and no pro took it.
  const { data: late, error: lateErr } = await supabaseAdmin
    .from('bookings')
    .select('id, customer_id, payment_status, payment_intent_id')
    .is('provider_id', null)
    .in('booking_status', WAITING)
    .lt('scheduled_date', today)
    .limit(100)
  if (lateErr) summary.errors.push(`unclaimed load: ${lateErr.message}`)
  for (const b of (late ?? []) as any[]) {
    try {
      const paid = b.payment_status === 'authorized'
      let released = false
      let pi: any = null
      if (b.payment_intent_id) {
        const got = await stripe(`payment_intents/${b.payment_intent_id}`, 'GET')
        if (!got.ok) { summary.errors.push(`${b.id.slice(0, 8)}: couldn't load hold`); continue }
        pi = got.data
        if (pi.status === 'succeeded') { summary.errors.push(`${b.id.slice(0, 8)}: charged but no pro (check by hand)`); continue }
        if (pi.status !== 'canceled') {
          const c = await stripe(`payment_intents/${pi.id}/cancel`, 'POST', new URLSearchParams({ cancellation_reason: 'abandoned' }), `mowlist_nopro_${b.id}`)
          if (!c.ok) { summary.errors.push(`${b.id.slice(0, 8)}: release failed: ${c.data?.error?.message || 'unknown'}`); continue }
        }
        released = true
      }
      const nowIso = new Date().toISOString()
      // The event goes in first so the email can see why.
      await supabaseAdmin.from('booking_status_events').insert({
        booking_id: b.id, status: 'cancelled', metadata_json: { source: paid ? 'no_pro_found' : 'expired_unpaid' },
      })
      const { data: done } = await supabaseAdmin
        .from('bookings')
        .update({
          booking_status: 'cancelled', cancelled_by: 'system', cancelled_at: nowIso, updated_at: nowIso,
          payment_status: released ? 'canceled' : b.payment_status,
          ...(paid ? { no_pro_found_at: nowIso } : {}),
        })
        .eq('id', b.id)
        .is('provider_id', null)
        .in('booking_status', WAITING)
        .select('id')
      await supabaseAdmin.from('pending_offers')
        .update({ response: 'expired', responded_at: nowIso })
        .eq('booking_id', b.id).is('response', null)
      if (released && pi) {
        await supabaseAdmin.from('payments').upsert({
          booking_id: b.id,
          customer_id: b.customer_id,
          stripe_payment_intent_id: pi.id,
          amount: Number(pi.amount || 0) / 100,
          currency: pi.currency || 'usd',
          status: 'canceled',
          canceled_at: nowIso,
          ...(pi.created ? { created_at: new Date(pi.created * 1000).toISOString() } : {}),
          updated_at: nowIso,
        }, { onConflict: 'stripe_payment_intent_id' })
      }
      if (done && done.length > 0) {
        if (paid) unclaimed.no_pro_found++
        else unclaimed.expired_unpaid++
      }
    } catch (err) {
      summary.errors.push(`${b.id.slice(0, 8)}: ${(err as Error).message}`)
    }
  }

  // ── Money MowList owes pros outside a normal payout (migration 55) ──
  // Yard sign referral bonuses, and the part of a discounted mow that the
  // charge itself couldn't cover. Paid from MowList's Stripe balance (no
  // source_transaction), retried every hour until it goes through.
  const owed = { paid: 0, failed: 0 }
  const { data: dues } = await supabaseAdmin
    .from('pending_transfers')
    .select('id, provider_id, amount, kind, booking_id, attempts, provider_profiles(stripe_connect_account_id, stripe_connect_payouts_enabled)')
    .eq('status', 'pending')
    .lt('attempts', 72)
    .limit(50)
  for (const d of (dues ?? []) as any[]) {
    const acct = d.provider_profiles?.stripe_connect_account_id
    if (!acct || !d.provider_profiles?.stripe_connect_payouts_enabled) continue // waits for the pro's payout setup
    const params = new URLSearchParams()
    params.append('amount', String(Math.round(Number(d.amount) * 100)))
    params.append('currency', 'usd')
    params.append('destination', acct)
    params.append('description', d.kind === 'referral_bonus' ? 'MowList yard sign referral bonus' : 'MowList discount covered by MowList')
    params.append('metadata[pending_transfer_id]', d.id)
    params.append('metadata[kind]', d.kind)
    if (d.booking_id) params.append('metadata[booking_id]', d.booking_id)
    const res = await stripe('transfers', 'POST', params, `mowlist_owed_${d.id}`)
    if (res.ok) {
      await supabaseAdmin.from('pending_transfers')
        .update({ status: 'paid', stripe_transfer_id: res.data.id, paid_at: new Date().toISOString(), attempts: d.attempts + 1, last_error: null })
        .eq('id', d.id)
      owed.paid++
    } else {
      await supabaseAdmin.from('pending_transfers')
        .update({ attempts: d.attempts + 1, last_error: res.data?.error?.message || 'transfer failed' })
        .eq('id', d.id)
      owed.failed++
    }
  }

  return json({ ...summary, unclaimed, owed })
})
