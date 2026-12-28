import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { MessageCircle, X, Send, Loader2, ArrowLeft, User } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth-context'
import faqData from '../../public/faq.json'

// The Help button on every page.
//   * Chat: the MowList Helper (help-assistant edge function) answers from the
//     FAQ. If the AI isn't set up or fails, it searches the FAQ right here.
//   * "Message a person": goes to contact@mowlist.com (contact-message) with
//     what they asked the helper, and they get a "we got it" email.

type Msg = { role: 'user' | 'assistant'; content: string; handoff?: boolean }
const FAQ: { q: string; a: string }[] = faqData.sections.flatMap((s: any) => s.items)
const STARTERS = ['When is my card charged?', 'How do I cancel?', "I'm not happy with my mow", 'Can I tip my pro?']
const GREETING = "Hi! I'm the MowList Helper. Ask me about prices, paying, mow day, cancelling or becoming a pro."
const STOP = new Set('a an the i my me is are do does can how what when where why to of for on in it if and or you your we our be with at this that have has get'.split(' '))

function searchFaq(question: string): { reply: string; handoff: boolean } {
  const words = question.toLowerCase().replace(/[^a-z0-9$ ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w))
  const scored = FAQ.map((f) => {
    const q = f.q.toLowerCase(); const a = f.a.toLowerCase()
    const score = words.reduce((n, w) => n + (q.includes(w) ? 3 : 0) + (a.includes(w) ? 1 : 0), 0)
    return { f, score }
  }).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score)
  if (!scored.length) return { reply: "I couldn't find that in our FAQ. Want to send it to a person? We reply within 24 hours.", handoff: true }
  const [top, next] = scored
  return {
    reply: `${top.f.a}${next && next.score >= top.score - 1 ? `\n\nRelated: ${next.f.q}` : ''}`,
    handoff: false,
  }
}

export default function HelpWidget() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'chat' | 'message'>('chat')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  // Message-a-person form
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [msgs, thinking, open])
  useEffect(() => { if (user?.email && !email) setEmail(user.email) }, [user])

  if (pathname.startsWith('/admin')) return null
  // The pro app has a bottom tab bar on phones; sit above it.
  const lift = pathname.startsWith('/pro') ? 'bottom-20 md:bottom-6' : 'bottom-4 md:bottom-6'

  const ask = async (text: string) => {
    const q = text.trim()
    if (!q || thinking) return
    const next: Msg[] = [...msgs, { role: 'user', content: q }]
    setMsgs(next)
    setInput('')
    setThinking(true)
    let answer: { reply: string; handoff: boolean } | null = null
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('help-assistant', {
        body: { messages: next.map(({ role, content }) => ({ role, content })) },
      })
      if (!fnErr && data?.reply) answer = { reply: String(data.reply), handoff: !!data.handoff }
    } catch { /* fall back below */ }
    if (!answer) answer = searchFaq(q)
    setMsgs([...next, { role: 'assistant', content: answer.reply, handoff: answer.handoff }])
    setThinking(false)
  }

  const toPerson = () => {
    const lastQ = [...msgs].reverse().find((m) => m.role === 'user')?.content || ''
    if (!note) setNote(lastQ)
    setSent(false); setError('')
    setView('message')
  }

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!note.trim()) { setError('Tell us what you need help with.'); return }
    if (!user && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Enter your email so we can reply.'); return }
    setSending(true)
    try {
      const transcript = msgs.map((m) => `${m.role === 'user' ? 'Them' : 'Helper'}: ${m.content}`).join('\n')
      const { data, error: fnErr } = await supabase.functions.invoke('contact-message', {
        body: { topic: 'help_chat', name, email, message: note, transcript, page: pathname, website: '' },
      })
      const serverError = (data as any)?.error
      if (fnErr || serverError) throw new Error(serverError || 'send failed')
      setSent(true)
    } catch (err) {
      const m = err instanceof Error && err.message !== 'send failed' ? err.message : ''
      setError(m || "That didn't go through. Please try again, or email contact@mowlist.com.")
    } finally {
      setSending(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`fixed right-4 ${lift} z-40 inline-flex items-center gap-2 rounded-full bg-[#1F5135] text-white pl-4 pr-5 min-h-[48px] shadow-lg hover:bg-[#2E7D46] focus:outline-none focus:ring-4 focus:ring-green-200`}
        aria-label="Open help"
      >
        <MessageCircle size={20} /> <span className="font-semibold">Help</span>
      </button>
    )
  }

  return (
    <div className="fixed inset-0 md:inset-auto md:right-6 md:bottom-6 z-50 md:w-[380px] md:h-[560px] md:max-h-[calc(100vh-3rem)] bg-white md:rounded-2xl shadow-2xl border border-slate-200 flex flex-col" role="dialog" aria-label="MowList help">
      <div className="flex items-center gap-2 px-4 py-3 bg-[#1F5135] text-white md:rounded-t-2xl">
        {view === 'message' && (
          <button type="button" onClick={() => setView('chat')} className="p-1 -ml-1 rounded hover:bg-white/10" aria-label="Back to chat"><ArrowLeft size={20} /></button>
        )}
        <div className="flex-1">
          <p className="font-semibold leading-tight">{view === 'chat' ? 'MowList Helper' : 'Message a person'}</p>
          <p className="text-xs text-white/70">{view === 'chat' ? 'Answers from our FAQ' : 'We reply by email within 24 hours'}</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded hover:bg-white/10" aria-label="Close help"><X size={20} /></button>
      </div>

      {view === 'chat' ? (
        <>
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 text-sm">
            <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-slate-100 px-3 py-2 text-slate-800">{GREETING}</div>
            {msgs.length === 0 && (
              <div className="flex flex-wrap gap-2">
                {STARTERS.map((s) => (
                  <button key={s} type="button" onClick={() => ask(s)} className="rounded-full border border-[#CFE6D4] bg-[#EAF5EC] px-3 py-1.5 text-[#1F5135] hover:bg-[#d9eedd]">{s}</button>
                ))}
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
                <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 ${m.role === 'user' ? 'rounded-tr-sm bg-[#2E7D46] text-white' : 'rounded-tl-sm bg-slate-100 text-slate-800'}`}>
                  {m.content}
                </div>
                {m.role === 'assistant' && m.handoff && (
                  <button type="button" onClick={toPerson} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-3 py-1.5 text-slate-700 hover:bg-slate-50">
                    <User size={14} /> Message a person
                  </button>
                )}
              </div>
            ))}
            {thinking && <div className="inline-flex items-center gap-2 text-slate-500"><Loader2 size={14} className="animate-spin" /> Looking that up…</div>}
            <div ref={endRef} />
          </div>
          <div className="border-t border-slate-200 p-3">
            <form onSubmit={(e) => { e.preventDefault(); ask(input) }} className="flex gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, 800))}
                placeholder="Ask a question"
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 px-3 text-sm focus:border-[#2E7D46] focus:ring-2 focus:ring-green-100 outline-none"
                aria-label="Your question"
              />
              <button type="submit" disabled={!input.trim() || thinking} className="min-w-[44px] min-h-[44px] rounded-xl bg-[#2E7D46] text-white inline-flex items-center justify-center disabled:opacity-50" aria-label="Send">
                <Send size={18} />
              </button>
            </form>
            <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
              <span>AI helper. It can't see your account.</span>
              <button type="button" onClick={toPerson} className="font-semibold text-[#1F5135] underline">Message a person</button>
            </div>
          </div>
        </>
      ) : sent ? (
        <div className="flex-1 p-6 text-center flex flex-col items-center justify-center">
          <p className="text-lg font-semibold text-slate-900">Sent</p>
          <p className="text-slate-600 mt-2 text-sm">A real person will reply to {email || 'your email'} within 24 hours. We also sent you a quick "we got it" email.</p>
          <button type="button" onClick={() => { setView('chat') }} className="mt-5 rounded-xl border border-slate-300 px-4 min-h-[44px] text-sm font-medium text-slate-700">Back to chat</button>
        </div>
      ) : (
        <form onSubmit={sendMessage} className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
          <p className="text-slate-600">Tell us what's going on. If it's about a specific mow, include the date or address.</p>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 120))} className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-200 px-3 outline-none focus:border-[#2E7D46]" autoComplete="name" />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Email for our reply</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value.slice(0, 200))} className="mt-1 w-full min-h-[44px] rounded-xl border border-slate-200 px-3 outline-none focus:border-[#2E7D46]" autoComplete="email" />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">What do you need help with?</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 3000))} rows={5} className="mt-1 w-full rounded-xl border border-slate-200 p-3 outline-none focus:border-[#2E7D46]" />
          </label>
          {msgs.length > 0 && <p className="text-xs text-slate-500">Your chat with the helper is included so you don't have to repeat yourself.</p>}
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="submit" disabled={sending} className="w-full min-h-[48px] rounded-xl bg-[#2E7D46] text-white font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {sending && <Loader2 size={16} className="animate-spin" />} Send to MowList
          </button>
          <p className="text-xs text-slate-500 text-center">Something urgent on a mow happening now? Open the mow's page and tap Get help. <Link to="/faq" onClick={() => setOpen(false)} className="underline">See the FAQ</Link></p>
        </form>
      )}
    </div>
  )
}
