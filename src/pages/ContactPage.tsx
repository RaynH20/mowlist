import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Mail, MapPin, CalendarDays, CreditCard, AlertTriangle, Sprout, Wrench, Lightbulb, Briefcase, MessageCircle,
  CheckCircle2, ArrowRight, Loader2,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth-context'

type Topic = 'booking' | 'payment' | 'problem' | 'become_pro' | 'pro_support' | 'suggestion' | 'business' | 'other'

const TOPICS: { id: Topic; label: string; icon: typeof Mail; hint: string }[] = [
  { id: 'booking', label: 'A booking', icon: CalendarDays, hint: 'Include the date or address of the mow so we can find it fast.' },
  { id: 'payment', label: 'Payment or refund', icon: CreditCard, hint: 'Tell us which mow and what looks wrong. Never send card numbers.' },
  { id: 'problem', label: 'Problem with a mow', icon: AlertTriangle, hint: 'Tell us what happened and which mow it was.' },
  { id: 'become_pro', label: 'Becoming a pro', icon: Sprout, hint: 'Ask anything about mowing with MowList.' },
  { id: 'pro_support', label: 'Help for pros', icon: Wrench, hint: 'Jobs, payouts, your profile or the app.' },
  { id: 'suggestion', label: 'Idea or suggestion', icon: Lightbulb, hint: "What would make MowList better? Your email is optional for ideas." },
  { id: 'business', label: 'Business or press', icon: Briefcase, hint: 'Partnerships, property managers, media.' },
  { id: 'other', label: 'Something else', icon: MessageCircle, hint: '' },
]

const isTopic = (v: string | null): v is Topic => !!v && TOPICS.some((t) => t.id === v)

export default function ContactPage() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const initial = params.get('topic')
  const [topic, setTopic] = useState<Topic | null>(isTopic(initial) ? initial : null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const about = params.get('about')
  const zipParam = (params.get('zip') || '').replace(/\D/g, '').slice(0, 5)
  const [message, setMessage] = useState(
    about === 'large-yard'
      ? `My lawn is over half an acre (more than 20,000 sq ft).${zipParam ? ` ZIP: ${zipParam}.` : ''}\nAddress, about how big it is, and how often I'd like it mowed: `
      : ''
  )
  const [website, setWebsite] = useState('') // hidden spam trap
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  const current = TOPICS.find((t) => t.id === topic)
  const emailOptional = topic === 'suggestion'
  const isCustomer = user?.role === 'customer'

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!topic) return setError('Please choose what this is about.')
    if (!message.trim()) return setError('Please write a message.')
    if (!user && !emailOptional && !email.trim()) return setError('Please enter your email so we can reply.')
    setSending(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('contact-message', {
        body: { topic, name, email: user ? '' : email, message, website, page: document.referrer || '/contact' },
      })
      const serverError = (data as { error?: string } | null)?.error
      if (fnErr || serverError) throw new Error(serverError || 'send failed')
      setSent(true)
    } catch (err) {
      const msg = err instanceof Error && err.message !== 'send failed' ? err.message : ''
      setError(msg || "Your message didn't go through. Please try again, or email contact@mowlist.com.")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-12">
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-4">
            Contact <span className="text-[#2E7D46]">MowList</span>
          </h1>
          <p className="text-lg text-slate-600 max-w-2xl mx-auto">
            Questions, problems or ideas: we read every message and reply within one business day.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-10">
          <a href="mailto:contact@mowlist.com" className="flex items-center gap-4 p-5 rounded-xl bg-[#EAF5EC] border border-[#CFE6D4] hover:border-[#2E7D46] transition-colors">
            <span className="w-11 h-11 rounded-full bg-[#2E7D46] text-white flex items-center justify-center flex-shrink-0"><Mail size={20} /></span>
            <span>
              <span className="block text-sm text-slate-600">Email us directly</span>
              <span className="block font-semibold text-[#1F5135]">contact@mowlist.com</span>
            </span>
          </a>
          <div className="flex items-center gap-4 p-5 rounded-xl bg-blue-50 border border-blue-100">
            <span className="w-11 h-11 rounded-full bg-[#1E40AF] text-white flex items-center justify-center flex-shrink-0"><MapPin size={20} /></span>
            <span>
              <span className="block text-sm text-slate-600">Based in</span>
              <span className="block font-semibold text-[#1E40AF]">Wilkes-Barre, PA</span>
            </span>
          </div>
        </div>

        {sent ? (
          <div className="rounded-2xl p-8 bg-[#EAF5EC] border border-[#CFE6D4] text-center">
            <CheckCircle2 className="mx-auto mb-3 text-[#2E7D46]" size={44} />
            <h2 className="text-2xl font-bold text-slate-900 mb-2">Thanks, your message is in.</h2>
            <p className="text-slate-600">
              {topic === 'suggestion' && !user && !email
                ? 'We read every idea. Thank you for helping make MowList better.'
                : `We'll reply to ${user?.email || email} within one business day.`}
            </p>
          </div>
        ) : (
          <form onSubmit={submit} className="rounded-2xl p-6 md:p-8 bg-slate-50 border border-slate-200" noValidate>
            <h2 className="text-2xl font-bold text-slate-900 mb-1">Send us a message</h2>
            <p className="text-slate-600 mb-5">What is this about?</p>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-6" role="radiogroup" aria-label="What is this about?">
              {TOPICS.map((t) => {
                const on = topic === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setTopic(t.id)}
                    className={`flex items-center gap-2 text-left px-3 py-3 rounded-xl border text-sm font-medium transition-colors ${
                      on ? 'bg-[#2E7D46] border-[#2E7D46] text-white' : 'bg-white border-slate-200 text-slate-700 hover:border-[#2E7D46]'
                    }`}
                  >
                    <t.icon size={18} className={on ? 'text-white' : 'text-[#2E7D46]'} />
                    {t.label}
                  </button>
                )
              })}
            </div>

            {topic === 'problem' && isCustomer && (
              <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
                Fastest fix: if the mow was in the last 24 hours, report it from{' '}
                <Link to="/dashboard/services" className="font-semibold underline">My Mows</Link>. Your card isn't charged while we sort it out.
              </div>
            )}
            {topic === 'become_pro' && (
              <div className="mb-5 p-4 rounded-xl bg-blue-50 border border-blue-100 text-sm text-blue-900">
                Ready to sign up?{' '}
                <Link to="/for-pros" className="font-semibold underline inline-flex items-center gap-1">See how it works <ArrowRight size={14} /></Link>
              </div>
            )}

            {user ? (
              <p className="mb-4 text-sm text-slate-600">
                Signed in as <span className="font-semibold text-slate-900">{user.email}</span>. We'll reply there.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">Your name</span>
                  <input
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full p-3 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
                  />
                </label>
                <label className="block">
                  <span className="block text-sm font-medium text-slate-700 mb-1">
                    Your email{emailOptional ? <span className="text-slate-500 font-normal"> (optional)</span> : ''}
                  </span>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full p-3 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
                  />
                </label>
              </div>
            )}

            <label className="block mb-2">
              <span className="block text-sm font-medium text-slate-700 mb-1">Message</span>
              <textarea
                rows={6}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={5000}
                className="w-full p-3 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
              />
            </label>
            {current?.hint && <p className="text-sm text-slate-500 mb-5">{current.hint}</p>}

            {/* Spam trap: hidden from people and screen readers */}
            <div aria-hidden="true" className="absolute -left-[9999px] w-px h-px overflow-hidden">
              <label>
                Website
                <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
            </div>

            {error && <p className="mb-4 text-sm text-red-700" role="alert">{error}</p>}

            <button
              type="submit"
              disabled={sending}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#2E7D46] text-white py-3 rounded-lg font-semibold hover:bg-[#1F5135] transition-colors disabled:opacity-60"
            >
              {sending ? <><Loader2 size={18} className="animate-spin" /> Sending…</> : 'Send message'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
