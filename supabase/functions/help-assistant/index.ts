// Supabase Edge Function: help-assistant
//
// The AI helper behind the Help button. It answers questions using ONLY the
// MowList FAQ (https://mowlist.com/faq.json, the same file the FAQ page shows),
// and says when a person should take over (a specific charge, a refund, damage,
// a complaint, anything about one person's own job or account).
//
// Deploy with "Verify JWT" OFF (signed-out visitors use Help too).
// Secrets: ANTHROPIC_API_KEY (required for AI answers; without it the Help
// panel falls back to searching the FAQ), SITE_URL (optional, default
// https://mowlist.com), HELP_DAILY_LIMIT (optional, default 40 questions per
// visitor per day).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') || ''
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://mowlist.com').replace(/\/$/, '')
const DAILY_LIMIT = Number(Deno.env.get('HELP_DAILY_LIMIT') || 40)
const MODEL = 'claude-haiku-5-5'

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

async function sha256(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// The FAQ, cached for 10 minutes.
let faqText = ''
let faqAt = 0
async function loadFaq(): Promise<string> {
  if (faqText && Date.now() - faqAt < 10 * 60 * 1000) return faqText
  const res = await fetch(`${SITE_URL}/faq.json`, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`faq.json ${res.status}`)
  const data = await res.json()
  const lines: string[] = []
  for (const s of data.sections || []) {
    lines.push(`## ${s.title}`)
    for (const it of s.items || []) lines.push(`Q: ${it.q}\nA: ${it.a}`)
  }
  if (data.contact) lines.push(`## Contact\n${data.contact}`)
  faqText = lines.join('\n\n')
  faqAt = Date.now()
  return faqText
}

const systemPrompt = (faq: string, signedIn: boolean) => `You are the MowList Helper, the help chat on mowlist.com. MowList is a lawn mowing marketplace in Northeast Pennsylvania: customers book a mow, a local independent pro does it, and the customer's card is held until they approve the work.

Answer using ONLY the MowList FAQ below. Rules:
- Keep answers short: 1 to 3 sentences, plain words, no markdown headings. A short list is fine for steps.
- Never make up prices, policies, dates, promises or features. If the FAQ doesn't answer it, say you're not sure and offer to pass it to a person.
- You can't see anyone's account, bookings, payments or pro. Never pretend to. You can't cancel, refund, change or book anything; tell them where in the site to do it, as the FAQ says.
- Hand off to a person when the question is about one specific charge, a refund, damage to property, an injury, a complaint about a pro, a safety issue, a bug, or anything the FAQ doesn't cover, or when they ask for a person.
- Don't give legal, tax or financial advice beyond what the FAQ says.
- Stay on MowList topics. Politely decline anything else.
- The person is ${signedIn ? 'signed in' : 'not signed in'}.

End every reply with a last line that is exactly "HANDOFF: yes" or "HANDOFF: no".

MowList FAQ:
${faq}`

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!ANTHROPIC_API_KEY) return json({ fallback: true })

  let body: any
  try { body = await req.json() } catch { return json({ error: 'Bad request' }, 400) }

  // Last 8 turns, each trimmed. The last one must be the visitor's question.
  const raw = Array.isArray(body?.messages) ? body.messages.slice(-8) : []
  const messages = raw
    .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m?.content === 'string' && m.content.trim())
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 800) }))
  while (messages.length && messages[0].role !== 'user') messages.shift()
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'Ask a question first.' }, 400)

  // Who is asking (for the daily limit only).
  let userId: string | null = null
  const auth = req.headers.get('Authorization') || ''
  if (auth.startsWith('Bearer ')) {
    const { data } = await db.auth.getUser(auth.slice(7))
    userId = data?.user?.id ?? null
  }
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim()
  const visitor = userId ? `u:${userId}` : `ip:${await sha256(ip + SUPABASE_URL)}`
  const { data: count } = await db.rpc('ml_help_chat_hit', { p_visitor: visitor })
  if (Number(count || 0) > DAILY_LIMIT) {
    return json({ reply: "You've asked a lot of questions today. Send us a message instead and a real person will reply within 24 hours.", handoff: true })
  }

  let faq = ''
  try { faq = await loadFaq() } catch (e) {
    console.error('faq load failed', e)
    return json({ fallback: true })
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 400,
      system: systemPrompt(faq, !!userId),
      messages,
    }),
  })
  if (!res.ok) {
    console.error('anthropic', res.status, await res.text())
    return json({ fallback: true })
  }
  const data = await res.json()
  const text: string = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').trim()
  const handoff = /HANDOFF:\s*yes\s*$/i.test(text)
  const reply = text.replace(/\n?\s*HANDOFF:\s*(yes|no)\s*$/i, '').trim()
  if (!reply) return json({ fallback: true })
  return json({ reply, handoff })
})
