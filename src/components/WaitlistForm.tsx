import { useState } from 'react'
import { Bell, Check, Loader2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth-context'

// "Tell me when MowList comes to my area." Saves to area_waitlist (migration 51).
export default function WaitlistForm({ zip, kind = 'customer', placeName, compact = false }: {
  zip: string
  kind?: 'customer' | 'pro'
  placeName?: string
  compact?: boolean
}) {
  const { user } = useAuth()
  const [email, setEmail] = useState(user?.email || '')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter your email.'); return }
    if (!/^\d{5}$/.test(zip)) { setError('Enter a 5-digit ZIP code first.'); return }
    setBusy(true)
    const { error: insErr } = await (supabase as any).from('area_waitlist').insert({
      email: email.trim(), zip, kind, page: typeof window !== 'undefined' ? window.location.pathname : null,
    })
    setBusy(false)
    // 23505 = already on the list for this ZIP. That's fine.
    if (insErr && insErr.code !== '23505') { setError("That didn't save. Please try again, or email contact@mowlist.com."); return }
    setDone(true)
  }

  if (done) {
    return (
      <p className={`flex items-start gap-2 rounded-xl bg-green-50 border border-green-200 p-3 text-green-800 ${compact ? 'text-xs' : 'text-sm'}`}>
        <Check size={16} className="flex-shrink-0 mt-0.5" />
        <span>You're on the list. We'll email you when MowList {kind === 'pro' ? 'has jobs' : 'starts booking'}{placeName ? ` in ${placeName}` : ' near you'}.</span>
      </p>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value.slice(0, 200))}
          placeholder="Your email"
          autoComplete="email"
          aria-label="Your email"
          className="flex-1 min-h-[44px] rounded-xl border border-slate-200 px-3 text-sm focus:border-[#2E7D46] focus:ring-2 focus:ring-green-100 outline-none bg-white"
        />
        <button type="submit" disabled={busy} className="min-h-[44px] rounded-xl bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold px-4 text-sm inline-flex items-center justify-center gap-2 disabled:opacity-60">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Bell size={16} />} Tell me when you launch
        </button>
      </div>
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
    </form>
  )
}
