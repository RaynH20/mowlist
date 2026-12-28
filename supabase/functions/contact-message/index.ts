// Supabase Edge Function: contact-message
//
// Receives the Contact page form, saves it to contact_messages and emails it
// to contact@mowlist.com (reply-to is the sender, so "Reply" in your inbox
// answers them). Signed-in senders are identified from their login token, so
// they don't need to type their email.
//
// Deploy with "Verify JWT" OFF (signed-out visitors can write in too).
// Secrets used: RESEND_API_KEY, MAIL_FROM (optional), CONTACT_TO (optional,
// default contact@mowlist.com).
// Spam guards: hidden "website" field, max 5 messages per hour per address.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') || ''
const MAIL_FROM = Deno.env.get('MAIL_FROM') || 'MowList <jobs@mowlist.com>'
const CONTACT_TO = Deno.env.get('CONTACT_TO') || 'contact@mowlist.com'

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const TOPICS: Record<string, string> = {
  booking: 'Question about a booking',
  payment: 'Payment or refund',
  problem: 'Problem with a mow',
  become_pro: 'Becoming a pro',
  pro_support: 'Help for pros',
  suggestion: 'Idea or suggestion',
  business: 'Business, press or partnership',
  other: 'Something else',
  help_chat: 'From the Help chat',
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Bad request' }, 400)
  }

  // Hidden field that people never see; bots fill it in. Pretend it worked.
  if (typeof body.website === 'string' && body.website.trim() !== '') return json({ ok: true })

  const topic = typeof body.topic === 'string' && TOPICS[body.topic] ? body.topic : ''
  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 5000) : ''
  let name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : ''
  let email = typeof body.email === 'string' ? body.email.trim().slice(0, 200) : ''
  const page = typeof body.page === 'string' ? body.page.slice(0, 200) : null
  // Help chat: what they asked the helper before writing to a person.
  const transcript = topic === 'help_chat' && typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 6000) : ''
  if (!topic) return json({ error: 'Please choose what this is about.' }, 400)
  if (!message) return json({ error: 'Please write a message.' }, 400)

  // Signed in? Use the account's email and name.
  let userId: string | null = null
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (token && token.split('.').length === 3) {
    const { data } = await db.auth.getUser(token)
    if (data?.user) {
      userId = data.user.id
      email = email || data.user.email || ''
      if (!name) {
        const { data: c } = await db.from('customer_profiles').select('first_name, last_name').eq('user_id', userId).maybeSingle()
        const cn = [c?.first_name, c?.last_name].filter(Boolean).join(' ')
        if (cn) name = cn
        else {
          const { data: p } = await db.from('provider_profiles').select('display_name').eq('user_id', userId).maybeSingle()
          name = p?.display_name || ''
        }
      }
    }
  }

  // Suggestions may be anonymous; everything else needs a way to reply.
  if (topic !== 'suggestion' && !EMAIL_RE.test(email)) return json({ error: 'Please enter an email so we can reply.' }, 400)
  if (email && !EMAIL_RE.test(email)) return json({ error: 'That email address doesn\'t look right.' }, 400)

  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
  const ipHash = ip ? await sha256(ip + SUPABASE_URL) : null
  if (ipHash) {
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count } = await db.from('contact_messages').select('id', { count: 'exact', head: true })
      .eq('ip_hash', ipHash).gte('created_at', since)
    if ((count ?? 0) >= 5) return json({ error: 'Too many messages. Please try again in an hour, or email contact@mowlist.com.' }, 429)
  }

  const { data: row, error: insErr } = await db.from('contact_messages')
    .insert({ topic, name: name || null, email: email || null, message: transcript ? `${message}\n\n--- Help chat ---\n${transcript}`.slice(0, 5000) : message, user_id: userId, page, ip_hash: ipHash })
    .select('id').single()
  if (insErr) {
    console.error('insert failed', insErr.message)
    return json({ error: 'Could not send your message. Please email contact@mowlist.com.' }, 500)
  }

  if (RESEND_API_KEY) {
    const who = [name, email].filter(Boolean).join(' · ') || 'Anonymous'
    const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1B2E22">
<p style="margin:0 0 4px"><b>${esc(TOPICS[topic])}</b></p>
<p style="margin:0 0 12px;color:#5A5F5B">From: ${esc(who)}${userId ? ' (signed in)' : ''}${page ? ` · sent from ${esc(page)}` : ''}</p>
<div style="white-space:pre-wrap;border-left:3px solid #2E7D46;padding-left:12px">${esc(message)}</div>${transcript ? `<p style="margin:16px 0 4px;color:#5A5F5B"><b>What they asked the Help chat first</b></p><div style="white-space:pre-wrap;font-size:13px;color:#5A5F5B;border-left:3px solid #CBD5E1;padding-left:12px">${esc(transcript)}</div>` : ''}
<p style="margin:16px 0 0;color:#5A5F5B;font-size:13px">Message ${row.id}${email ? '. Reply to this email to answer them.' : '. No email given (anonymous suggestion).'}</p></div>`
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: MAIL_FROM,
        to: [CONTACT_TO],
        subject: `[Contact] ${TOPICS[topic]}${name ? ` from ${name}` : ''}`,
        html,
        ...(email ? { reply_to: email } : {}),
      }),
    })
    if (res.ok) await db.from('contact_messages').update({ emailed: true }).eq('id', row.id)
    else console.error('resend', res.status, await res.text())

    // Let them know it arrived. Fixed wording (never echoes their message),
    // so the form can't be used to send spam to someone else.
    if (email && topic !== 'suggestion') {
      const ack = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: MAIL_FROM,
          to: [email],
          reply_to: CONTACT_TO,
          subject: 'We got your message',
          html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1B2E22">
<p>Hi${name ? ` ${esc(name.split(' ')[0])}` : ''},</p>
<p>Thanks for writing to MowList. A real person will reply to this email within 24 hours.</p>
<p>If it's about a mow that's happening now, open the mow's page on mowlist.com for live updates. You can also reply to this email to add anything.</p>
<p style="color:#5A5F5B;font-size:13px">MowList · contact@mowlist.com</p></div>`,
        }),
      })
      if (!ack.ok) console.error('resend ack', ack.status, await ack.text())
    }
  }

  return json({ ok: true })
})
