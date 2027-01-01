// Supabase Edge Function: send-job-email
//
// Called by a Database Webhook on bookings (UPDATE). Emails the customer and
// the pro at the moments that matter, so nobody has to keep checking the app.
//
//   Customer: pro booked · pro can't make it (finding another) · pro on the
//             way · done, check photos (or: fix sent) · paid · card didn't go
//             through (automatic holds only) · cancelled (by them or MowList)
//             · still looking for a pro (evening before) · no pro found
//   Pro:      new job · customer approved (paid) · problem reported · cancelled
//             · missed a job (strike 1 or 2 of 3) · account paused / closed
//   MowList:  auto-release failed · no pro found · a pro was paused
//
// Secrets: RESEND_API_KEY (required), CRON_SECRET (the webhook sends it as
// x-cron-secret), MAIL_FROM (optional, e.g. "MowList <jobs@mowlist.com>"),
// SITE_URL (optional, default https://mowlist.com).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const CRON_SECRET = Deno.env.get('CRON_SECRET') || ''
const MAIL_FROM = Deno.env.get('MAIL_FROM') || 'MowList <jobs@mowlist.com>'
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://mowlist.com').replace(/\/$/, '')

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const COLORS = {
  scheduled: '#2563EB', happening: '#7C3AED', review: '#F97316', done: '#16A34A', problem: '#DC2626', cancelled: '#64748B',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
}

function fmtDate(d: string | null) {
  if (!d) return 'your scheduled day'
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y, m - 1, day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

function emailHtml(opts: { color: string; tag: string; title: string; body: string; button?: { label: string; url: string } }) {
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td style="background:${opts.color};padding:18px 24px;color:#ffffff;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase">${esc(opts.tag)}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 8px;font-size:22px;color:#0f172a">${esc(opts.title)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#334155">${opts.body}</p>
${opts.button ? `<a href="${opts.button.url}" style="display:inline-block;background:${opts.color};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">${esc(opts.button.label)}</a>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">MowList · Questions? Reply to this email or write contact@mowlist.com</td></tr>
</table></td></tr></table></body></html>`
}

async function send(to: string | null | undefined, subject: string, html: string) {
  if (!to) return 'no-address'
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, html, reply_to: 'contact@mowlist.com' }),
  })
  if (!res.ok) return `resend ${res.status}: ${await res.text()}`
  return 'sent'
}

serve(async (req) => {
  if ((req.headers.get('x-cron-secret') || '') !== CRON_SECRET || !CRON_SECRET) {
    return json({ error: 'Not allowed' }, 401)
  }
  if (!RESEND_API_KEY) return json({ error: 'RESEND_API_KEY not set' }, 500)

  const payload = await req.json().catch(() => null)
  const b = payload?.record
  const old = payload?.old_record
  if (!b || payload?.table !== 'bookings' || payload?.type !== 'UPDATE') return json({ skipped: 'not a bookings update' })

  const statusChanged = b.booking_status !== old?.booking_status
  const proChanged = b.provider_id && b.provider_id !== old?.provider_id
  // The pro handed the visit back ("Can't make this one?") or missed it, and
  // it's back to finding a pro. (Not when the customer asked for someone new.)
  const proDropped = !!old?.provider_id && !b.provider_id && b.booking_status !== 'cancelled' && (
    (b.released_by_provider_id === old.provider_id && old.released_by_provider_id !== old.provider_id) ||
    (b.missed_by_provider_id === old.provider_id && old.missed_by_provider_id !== old.provider_id)
  )
  let paymentFailed = b.payment_status === 'failed' && old?.payment_status !== 'failed' && b.booking_status !== 'cancelled'
  // The 24-hour auto-release gave up after repeated failures (migration 37):
  // tell MowList so someone can charge it by hand or contact the customer.
  if (b.auto_capture_gave_up_at && !old?.auto_capture_gave_up_at) {
    const r = await send('contact@mowlist.com', `Auto-release failed: job ${String(b.id).slice(0, 8)}`, emailHtml({
      color: COLORS.problem, tag: 'MowList admin', title: 'A job couldn’t be charged automatically',
      body: `Job ${esc(String(b.id))} (${esc(fmtDate(b.scheduled_date))}) passed its 24-hour review window, but the card couldn’t be charged after ${Number(b.auto_capture_attempts || 0)} tries. Last error: ${esc(String(b.auto_capture_last_error || 'unknown'))}. The pro hasn’t been paid yet.`,
    }))
    return json({ ok: true, results: { admin: r } })
  }
  // ── Jobs no pro has claimed (migration 57, set by hold-plan-visits) ──
  if (b.unclaimed_warned_at && !old?.unclaimed_warned_at && !b.provider_id && b.booking_status !== 'cancelled') {
    const { data: cu } = await db.from('users').select('email').eq('id', b.customer_id).maybeSingle()
    const r = await send(cu?.email, `Still looking for a pro for ${fmtDate(b.scheduled_date)}`, emailHtml({
      color: COLORS.scheduled, tag: 'Finding a pro', title: 'We’re still finding your pro',
      body: `No pro has taken your mow on ${esc(fmtDate(b.scheduled_date))} yet. We’re still offering it to pros nearby. If no one can make it, we’ll release the hold on your card (you won’t be charged) and email you so you can pick another day. Nothing for you to do now.`,
      button: { label: 'See your mow', url: `${SITE_URL}/job/${b.id}` },
    }))
    return json({ ok: true, results: { unclaimed_customer: r } })
  }
  if (b.no_pro_found_at && !old?.no_pro_found_at) {
    const { data: cu } = await db.from('users').select('email').eq('id', b.customer_id).maybeSingle()
    const { data: ad } = await db.from('addresses').select('street_1, city, zip_code').eq('id', b.address_id).maybeSingle()
    let planVisit = false
    if (b.plan_id) {
      const { data: plan } = await db.from('service_plans').select('status').eq('id', b.plan_id).maybeSingle()
      planVisit = !!plan && plan.status === 'active'
    }
    const when = fmtDate(b.scheduled_date)
    const results: Record<string, string> = {}
    results.customer = await send(cu?.email, `We couldn’t find a pro for ${when}`, emailHtml({
      color: COLORS.cancelled, tag: 'No pro found', title: 'No pro was free this time',
      body: `Sorry, no pro nearby could take your mow on ${esc(when)}. We released the hold on your card, so you weren’t charged (your bank may take a few days to show it).${planVisit ? ' Your plan continues, and your next visit is still on.' : ' Pick another day and we’ll send it out again.'}`,
      button: planVisit ? { label: 'See your plan', url: `${SITE_URL}/dashboard/services` } : { label: 'Pick a new day', url: `${SITE_URL}/book` },
    }))
    results.admin = await send('contact@mowlist.com', `No pro found: ${when}${ad?.zip_code ? `, ${ad.zip_code}` : ''}`, emailHtml({
      color: COLORS.problem, tag: 'MowList admin', title: 'A job went unclaimed',
      body: `Job ${esc(String(b.id))} for ${esc(when)} at ${esc(ad ? `${ad.street_1}, ${ad.city} ${ad.zip_code || ''}` : 'unknown address')} got no pro. The hold was released and the customer was emailed${planVisit ? ' (their plan continues)' : ''}. This area may need more pros.`,
    }))
    return json({ ok: true, results })
  }

  // Moving a mow to another day (migration 52).
  const proEmail = async (proId = b.provider_id) => {
    if (!proId) return null
    const { data: pp } = await db.from('provider_profiles').select('user_id').eq('id', proId).maybeSingle()
    const { data: pu } = pp ? await db.from('users').select('email').eq('id', pp.user_id).maybeSingle() : { data: null }
    return pu?.email || null
  }
  const dayText = (d: string, t?: string | null) => `${fmtDate(d)}${t ? ` at ${t}` : ''}`
  if (b.move_request_status !== old?.move_request_status && ['pending', 'accepted', 'declined'].includes(b.move_request_status)) {
    const REASON: Record<string, string> = { rain: 'the weather', equipment: 'an equipment problem', sick: 'being sick', other: 'something that came up' }
    if (b.move_request_status === 'pending') {
      const { data: cu } = await db.from('users').select('email').eq('id', b.customer_id).maybeSingle()
      const r = await send(cu?.email, 'Your pro asked to move your mow', emailHtml({
        color: COLORS.review, tag: 'Your answer needed', title: `Move to ${dayText(b.move_request_date, b.move_request_time)}?`,
        body: `Your pro can’t make ${esc(fmtDate(b.scheduled_date))} because of ${esc(REASON[b.move_request_reason] || 'something that came up')}${b.move_request_note ? ` (“${esc(String(b.move_request_note))}”)` : ''}. Accept the new day, or keep your date and we’ll send the job to other local pros. You’re still only charged after you approve the finished mow.`,
        button: { label: 'Answer your pro', url: `${SITE_URL}/job/${b.id}` },
      }))
      return json({ ok: true, results: { move_customer: r } })
    }
    const ok = b.move_request_status === 'accepted'
    const r = await send(await proEmail(b.provider_id || old?.provider_id), ok ? 'The customer moved the mow to your new day' : 'The customer kept the original day', emailHtml({
      color: ok ? COLORS.done : COLORS.cancelled, tag: 'Move request', title: ok ? `Now ${dayText(b.scheduled_date, b.scheduled_time_window)}` : 'The job went back to other pros',
      body: ok ? 'The mow is on your schedule for the new day.' : 'The customer kept their date, so the job was offered to other pros. It’s off your schedule. No penalty.',
      button: { label: ok ? 'Open the job' : 'Find other jobs', url: ok ? `${SITE_URL}/pro/available?booking=${b.id}` : `${SITE_URL}/pro/available` },
    }))
    return json({ ok: true, results: { move_pro: r } })
  }
  if (b.date_changed_by === 'customer' && b.date_changed_at !== old?.date_changed_at && b.provider_id) {
    const r = await send(await proEmail(), 'A customer changed the day of a job', emailHtml({
      color: COLORS.scheduled, tag: 'New day', title: `Now ${dayText(b.scheduled_date, b.scheduled_time_window)}`,
      body: `The customer moved this mow from ${esc(fmtDate(old?.scheduled_date))}. If you can’t make the new day, hand the job back from the job page and it goes to other pros.`,
      button: { label: 'Open the job', url: `${SITE_URL}/pro/available?booking=${b.id}` },
    }))
    return json({ ok: true, results: { date_pro: r } })
  }

  // The customer added or removed an add-on on an upcoming mow (add-to-visit).
  const addonIds = (x: any) => (Array.isArray(x) ? x.map((a: any) => String(a?.id)).sort().join(',') : '')
  if (b.provider_id && old && addonIds(b.selected_addons) !== addonIds(old.selected_addons)
      && ['booked', 'provider_assigned'].includes(b.booking_status)) {
    const names = (Array.isArray(b.selected_addons) ? b.selected_addons : []).map((a: any) => esc(String(a?.name || a?.id))).join(', ')
    const r = await send(await proEmail(), 'A customer changed the add-ons on a job', emailHtml({
      color: COLORS.scheduled, tag: 'Job updated', title: names ? `Add-ons now: ${names}` : 'No add-ons on this job now',
      body: `For ${esc(fmtDate(b.scheduled_date))}. Your pay for this job is now $${Number(b.provider_payout_amount || 0).toFixed(2)}. If you can’t do the extra work, hand the job back from the job page.`,
      button: { label: 'Open the job', url: `${SITE_URL}/pro/available?booking=${b.id}` },
    }))
    return json({ ok: true, results: { addons_pro: r } })
  }

  // Yard bigger than booked (migration 45): ask the customer, then tell the pro.
  if (b.size_flag_status !== old?.size_flag_status && ['pending', 'accepted', 'declined'].includes(b.size_flag_status)) {
    const sizeName = (x: string) => ({ small: 'Small', standard: 'Medium', medium: 'Medium', large: 'Large', over: 'over half an acre' } as Record<string, string>)[x] || x
    const jobLink = `${SITE_URL}/job/${b.id}`
    if (b.size_flag_status === 'pending') {
      const { data: cu } = await db.from('users').select('email').eq('id', b.customer_id).maybeSingle()
      const isOver = b.size_flag_to === 'over'
      const r = await send(cu?.email, isOver ? 'Your pro says your lawn is bigger than we can book online' : 'Your pro says your yard is bigger than booked', emailHtml({
        color: COLORS.review, tag: 'Your answer needed', title: isOver ? 'Your lawn is over half an acre' : `Your yard looks ${sizeName(b.size_flag_to)}, not ${sizeName(b.size_flag_old_size || b.yard_size_category)}`,
        body: isOver
          ? 'Your pro is at your property and says the lawn is over half an acre, which we can’t book online yet. Open the job to see their photo. They can mow at the booked price or hand the job back.'
          : 'Your pro is at your property and took a photo. Open the job to see it, then approve the new price or keep your booking as is. Your card is still only charged after you approve the finished mow.',
        button: { label: 'Open your mow', url: jobLink },
      }))
      return json({ ok: true, results: { size_customer: r } })
    }
    if (b.provider_id) {
      const { data: pp } = await db.from('provider_profiles').select('user_id').eq('id', b.provider_id).maybeSingle()
      const { data: pu } = pp ? await db.from('users').select('email').eq('id', pp.user_id).maybeSingle() : { data: null }
      const ok = b.size_flag_status === 'accepted'
      const r = await send(pu?.email, ok ? 'The customer approved the new yard size' : 'The customer kept the booked yard size', emailHtml({
        color: ok ? COLORS.done : COLORS.cancelled, tag: 'Yard size', title: ok ? `Approved: ${sizeName(b.size_flag_to)} yard, $${Number(b.estimated_price).toFixed(2)}` : 'The customer kept the booked size',
        body: ok ? 'You can go ahead and mow. You’ll be paid at the new price.' : 'Mow at the booked price, or hand the job back if it isn’t worth it.',
        button: { label: 'Open the job', url: `${SITE_URL}/pro/available?booking=${b.id}` },
      }))
      return json({ ok: true, results: { size_pro: r } })
    }
  }

  if (!statusChanged && !proChanged && !paymentFailed && !proDropped) return json({ skipped: 'no change' })

  // "Card didn't go through" is only for the automatic holds MowList places
  // 2 days ahead. A card declined at checkout is shown on the checkout page.
  let isPlanVisit = false
  if (paymentFailed || (statusChanged && b.booking_status === 'cancelled')) {
    if (b.plan_id) {
      const { data: plan } = await db.from('service_plans').select('template_booking_id').eq('id', b.plan_id).maybeSingle()
      isPlanVisit = !!plan && plan.template_booking_id !== b.id
    }
    if (paymentFailed && !isPlanVisit && !b.hold_scheduled) paymentFailed = false
  }
  if (!statusChanged && !proChanged && !paymentFailed && !proDropped) return json({ skipped: 'checkout decline' })

  // People
  const { data: customer } = await db.from('users').select('email').eq('id', b.customer_id).maybeSingle()
  let pro: { display_name: string | null; email: string | null } | null = null
  if (b.provider_id) {
    const { data: pp } = await db.from('provider_profiles').select('display_name, user_id').eq('id', b.provider_id).maybeSingle()
    if (pp) {
      const { data: pu } = await db.from('users').select('email').eq('id', pp.user_id).maybeSingle()
      pro = { display_name: pp.display_name, email: pu?.email ?? null }
    }
  }
  const { data: addr } = await db.from('addresses').select('street_1, city').eq('id', b.address_id).maybeSingle()

  const proFirst = esc(pro?.display_name || 'Your pro')
  const when = fmtDate(b.scheduled_date)
  const where = addr ? esc(`${addr.street_1}, ${addr.city}`) : 'your address'
  const jobUrl = `${SITE_URL}/job/${b.id}`
  const proUrl = `${SITE_URL}/pro/available?booking=${b.id}`
  // Customer price includes PA sales tax (round(cents × rate), same as the charge).
  const fullCents = Math.round((Number(b.estimated_price) + Number(b.surcharge_amount || 0)) * 100)
  const preTaxCents = fullCents - Math.min(Math.max(0, Math.round(Number(b.discount_amount || 0) * 100)), Math.max(0, fullCents - 100))
  const withTaxCents = preTaxCents + Math.round(preTaxCents * Math.max(0, Number(b.sales_tax_rate || 0)))
  const price = Number(b.final_price ?? withTaxCents / 100).toFixed(2)
  const payout = Number(b.provider_payout_amount || 0).toFixed(2)
  const results: Record<string, string> = {}

  // ----- Customer -----
  if (paymentFailed) {
    results.customer = await send(customer?.email, 'Your card didn’t go through', emailHtml({
      color: COLORS.problem, tag: 'Action needed', title: 'Your card didn’t go through',
      body: `We couldn’t hold your card for your mow on ${when}. Add a working card and we’ll try it on our next check (or again tomorrow). If it still doesn’t work the day before, this visit is cancelled${isPlanVisit ? ' (your plan continues)' : ''}. You haven’t been charged.`,
      button: { label: 'Update card', url: `${SITE_URL}/dashboard/payment` },
    }))
  } else if (proDropped) {
    const missed = b.missed_by_provider_id === old.provider_id
    results.customer = await send(customer?.email, `We’re finding you another pro for ${when}`, emailHtml({
      color: COLORS.scheduled, tag: 'Finding a pro', title: missed ? 'Your pro didn’t make it' : 'Your pro can’t make this one',
      body: `${missed ? 'Your pro didn’t show up, so' : 'Your pro had to hand this visit back, so'} we’re sending your mow on ${when} to other pros nearby. Nothing for you to do: your card hold stays the same, and we’ll email you when a new pro is booked.`,
      button: { label: 'See your mow', url: jobUrl },
    }))
  } else if (proChanged && ['provider_assigned', 'booked'].includes(b.booking_status)) {
    results.customer = await send(customer?.email, `${pro?.display_name || 'Your pro'} is booked for ${when}`, emailHtml({
      color: COLORS.scheduled, tag: 'Pro booked', title: `${proFirst} will mow your lawn`,
      body: `${proFirst} is booked for ${when} at ${where}. Nothing for you to do. We’ll email you when they head over.`,
      button: { label: 'See your mow', url: jobUrl },
    }))
  } else if (statusChanged && b.booking_status === 'on_the_way') {
    results.customer = await send(customer?.email, `${pro?.display_name || 'Your pro'} is on the way`, emailHtml({
      color: COLORS.happening, tag: 'Happening now', title: `${proFirst} is on the way`,
      body: 'No need to be home. Just make sure the yard and any gate are reachable.',
      button: { label: 'Watch it live', url: jobUrl },
    }))
  } else if (statusChanged && b.booking_status === 'pending_review') {
    const fixed = old?.booking_status === 'disputed'
    results.customer = await send(customer?.email, fixed ? 'Your pro sent a fix: check the new photos' : 'Your lawn is done: check the photos', emailHtml({
      color: COLORS.review, tag: 'Your turn', title: fixed ? 'Your pro fixed it' : 'Your lawn is done',
      body: fixed
        ? `${proFirst} fixed what you reported and sent a new After photo. Approve to pay $${price}, or report it again. If you do nothing, it approves automatically in 24 hours.`
        : `${proFirst} finished and uploaded before and after photos. Approve to pay $${price}, or report a problem. If you do nothing, it approves automatically in 24 hours.`,
      button: { label: 'Check photos', url: jobUrl },
    }))
  } else if (statusChanged && b.booking_status === 'completed') {
    results.customer = await send(customer?.email, `Paid: $${price} for your mow`, emailHtml({
      color: COLORS.done, tag: 'Done', title: 'All done. Thanks!',
      body: `You paid $${price} for your mow on ${when}. Next time, keep ${proFirst} or try someone new, right from your job page.`,
      button: { label: 'Rate your pro', url: jobUrl },
    }))
  } else if (statusChanged && b.booking_status === 'cancelled' && old?.booking_status !== 'cancelled') {
    const fee = Number(b.cancellation_fee || 0)
    const { data: ev } = await db.from('booking_status_events')
      .select('metadata_json').eq('booking_id', b.id).eq('status', 'cancelled')
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    const cardDeclined = (ev?.metadata_json as any)?.source === 'plan_card_declined'
      || (b.cancelled_by === 'system' && b.payment_status === 'failed')
    if (cardDeclined) {
      results.customer = await send(customer?.email, `Your mow on ${when} was cancelled`, emailHtml({
        color: COLORS.cancelled, tag: 'Cancelled', title: 'This visit was cancelled',
        body: `We couldn’t hold your card in time, so this ${isPlanVisit ? 'one visit' : 'mow'} was cancelled. You weren’t charged${isPlanVisit ? ', and your plan continues. Update your card to keep your next visit' : ''}.`,
        button: { label: 'Update card', url: `${SITE_URL}/dashboard/payment` },
      }))
    } else if (b.cancelled_by === 'customer') {
      // A receipt for the customer's own cancel (says whether a fee was charged).
      results.customer = await send(customer?.email, `Cancelled: your mow on ${when}`, emailHtml({
        color: COLORS.cancelled, tag: 'Cancelled', title: 'Your mow is cancelled',
        body: fee > 0
          ? `Your pro was already on the way, so a $${fee.toFixed(2)} trip fee was charged and goes to them. The rest of the hold on your card was released.`
          : 'You weren’t charged. Any hold on your card has been released (your bank may take a few days to show it).',
        button: { label: 'Book again', url: `${SITE_URL}/book` },
      }))
    }
  }

  // ----- Pro who missed a job (no-show strikes, migration 57) -----
  if (proDropped && b.missed_by_provider_id === old.provider_id) {
    const pid = old.provider_id
    const { data: mp } = await db.from('provider_profiles').select('user_id, display_name, paused_at, pause_reason').eq('id', pid).maybeSingle()
    const { data: mu } = mp ? await db.from('users').select('email').eq('id', mp.user_id).maybeSingle() : { data: null }
    const { data: strikes } = await db.rpc('ml_recent_strikes', { p_provider_id: pid })
    const { data: last } = await db.from('pro_strikes').select('booking_id').eq('provider_id', pid)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    const missedOn = fmtDate(old?.scheduled_date ?? null)
    const n = Number(strikes || 0)
    if (mp?.paused_at && last?.booking_id === b.id) {
      const closed = mp.pause_reason === 'probation_no_show'
      results.pro_strike = await send(mu?.email, closed ? 'Your MowList pro account is closed' : 'Your MowList pro account is paused', emailHtml({
        color: COLORS.problem, tag: closed ? 'Account closed' : 'Account paused',
        title: closed ? 'You missed a job while on probation' : 'You’ve missed 3 jobs',
        body: closed
          ? `You didn’t start the mow on ${esc(missedOn)}, and you were on probation. Your pro account is closed, and your upcoming jobs went to other pros. Any money you’ve already earned is still paid out. Questions? Reply to this email.`
          : `You didn’t start the mow on ${esc(missedOn)}. That’s 3 missed jobs in 90 days, so your account is paused while we review it. You can’t take new jobs for now, and your upcoming jobs went to other pros. Money you’ve already earned is still paid out. We’ll email you soon. Questions? Reply to this email.`,
      }))
      const who = `${mp.display_name || 'A pro'} (${mu?.email || 'no email'})`
      results.admin = await send('contact@mowlist.com', `${closed ? 'Pro removed' : 'Pro paused'}: ${mp.display_name || mu?.email || pid}`, emailHtml({
        color: COLORS.problem, tag: 'MowList admin', title: closed ? 'A pro on probation missed a job' : 'A pro missed 3 jobs',
        body: closed
          ? `${esc(who)} missed the ${esc(missedOn)} mow while on probation, so their account was closed automatically. Their upcoming jobs went to other pros.`
          : `${esc(who)} missed 3 jobs in 90 days (latest: ${esc(missedOn)}). Their account is paused and their upcoming jobs went to other pros.<br><br>Your call, in Supabase SQL Editor:<br>Probation (90 days, one more miss and they’re out):<br><code>SELECT public.ml_reinstate_pro('${esc(String(mu?.email || ''))}');</code><br>Remove:<br><code>SELECT public.ml_remove_pro('${esc(String(mu?.email || ''))}');</code>`,
      }))
    } else if (!mp?.paused_at && n > 0) {
      results.pro_strike = await send(mu?.email, `You missed a job on ${missedOn}`, emailHtml({
        color: COLORS.problem, tag: `Missed job · ${Math.min(n, 3)} of 3`, title: 'A job didn’t get started',
        body: `The mow on ${esc(missedOn)} wasn’t started, so it went to other pros. That’s ${n} missed job${n === 1 ? '' : 's'} in the last 90 days. At 3, your account is paused. Can’t make a job? Hand it back from the job page before the day. That never counts against you.`,
        button: { label: 'See your jobs', url: `${SITE_URL}/pro/available` },
      }))
    }
  }

  // ----- Pro -----
  if (proChanged && ['provider_assigned', 'booked'].includes(b.booking_status)) {
    results.pro = await send(pro?.email, `New job: ${when}`, emailHtml({
      color: COLORS.scheduled, tag: 'New job', title: `You’re booked for ${when}`,
      body: `${where}. You’ll make $${payout}. When you head over, tap “I’m on my way”. Can’t make it? Hand it back from the job before you leave.`,
      button: { label: 'Open job', url: proUrl },
    }))
  } else if (statusChanged && b.booking_status === 'completed' && old?.booking_status === 'pending_review') {
    results.pro = await send(pro?.email, `Approved: $${payout} is on its way`, emailHtml({
      color: COLORS.done, tag: 'Paid', title: `You earned $${payout}`,
      body: `The customer’s job on ${when} is approved. Your payout is on its way to your bank.`,
      button: { label: 'See earnings', url: `${SITE_URL}/pro/earnings` },
    }))
  } else if (statusChanged && b.booking_status === 'cancelled' && b.provider_id) {
    const fee = Number(b.cancellation_fee || 0)
    const who = b.cancelled_by === 'system' ? 'MowList' : 'The customer'
    results.pro = await send(pro?.email, `Cancelled: ${when} mow`, emailHtml({
      color: COLORS.cancelled, tag: 'Job cancelled', title: `${who} cancelled the ${when} mow`,
      body: fee > 0
        ? `${where}. They cancelled after you were on the way, so you get the $${fee.toFixed(2)} trip fee.`
        : `${where}. It was cancelled before you headed over. It’s off your schedule. Nothing to do.`,
      button: { label: 'See your jobs', url: `${SITE_URL}/pro/available` },
    }))
  } else if (statusChanged && b.booking_status === 'disputed') {
    results.pro = await send(pro?.email, 'Customer reported a problem', emailHtml({
      color: COLORS.problem, tag: 'Fix needed', title: 'The customer reported a problem',
      body: `For the job on ${when} at ${where}. Open the job to see what they flagged, fix it, and send a new After photo. Your payout is held until then.`,
      button: { label: 'Open job', url: proUrl },
    }))
  }

  // ----- Referrals (migration 55): tell whoever shared the code -----
  if (statusChanged && b.booking_status === 'completed' && b.referral_id) {
    const { data: rf } = await db.from('referrals').select('referrer_user_id, status, reward_amount, code').eq('id', b.referral_id).maybeSingle()
    if (rf && rf.status === 'rewarded') {
      const { data: ru } = await db.from('users').select('email').eq('id', rf.referrer_user_id).maybeSingle()
      const isPro = String(rf.code || '').startsWith('PRO-')
      const amt = Number(rf.reward_amount || 10).toFixed(2)
      results.referrer = await send(ru?.email, isPro ? `You earned a $${amt} yard sign bonus` : `You earned $${amt} in MowBucks`, emailHtml({
        color: COLORS.done, tag: isPro ? 'Yard sign bonus' : 'MowBucks',
        title: isPro ? `$${amt} bonus for a new customer` : `$${amt} in MowBucks is yours`,
        body: isPro
          ? `A new customer used your code ${esc(String(rf.code))} and their first mow is done. Your $${amt} bonus is sent to your Stripe account within the hour (once your payouts are set up).`
          : `A friend used your code and their first mow is done. Your $${amt} in MowBucks comes off your next mow automatically. Keep sharing your code to earn more.`,
        button: isPro ? { label: 'See earnings', url: `${SITE_URL}/pro/earnings` } : { label: 'Book a mow', url: `${SITE_URL}/book` },
      }))
    }
  }


  return json({ ok: true, results })
})
