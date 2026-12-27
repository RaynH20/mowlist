import { useEffect, useState } from 'react'
import { Heart, Loader2, CheckCircle2 } from 'lucide-react'
import { supabase } from '../lib/supabase'

const PRESETS = [3, 5, 10]
const TIP_DAYS = 14

/**
 * After a mow is approved: let the customer tip their pro. 100% goes to the
 * pro, charged to the card used for the mow (create-tip edge function).
 */
export default function TipYourProSection({ booking, proName }: { booking: any; proName: string }) {
  const [existing, setExisting] = useState<number | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [choice, setChoice] = useState<number | 'other' | null>(null)
  const [other, setOther] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    supabase
      .from('tips')
      .select('amount')
      .eq('booking_id', booking.id)
      .eq('status', 'succeeded')
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        setExisting(data ? Number(data.amount) : null)
        setLoaded(true)
      })
    return () => { cancelled = true }
  }, [booking.id])

  const doneAt = booking.customer_approved_at || booking.payment_captured_at
  const tooLate = doneAt && Date.now() - new Date(doneAt).getTime() > TIP_DAYS * 86400000
  if (!loaded || (tooLate && existing === null)) return null

  const firstName = (proName || 'your pro').split(' ')[0]

  if (existing !== null) {
    return (
      <div className="bg-[#EAF5EC] rounded-2xl border border-[#CFE6D4] p-4 flex items-center gap-3">
        <CheckCircle2 className="text-[#2E7D46] flex-shrink-0" size={22} />
        <p className="text-sm text-[#1F5135]">
          You tipped <span className="font-semibold">${existing.toFixed(2)}</span>. {firstName} gets all of it. Thank you!
        </p>
      </div>
    )
  }

  const amount = choice === 'other' ? Number(other) : choice ?? 0
  const valid = Number.isFinite(amount) && amount >= 1 && amount <= 100

  const send = async () => {
    if (!valid) return setError('Tips can be $1 to $100.')
    setError('')
    setSending(true)
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('create-tip', {
        body: { booking_id: booking.id, amount: Math.round(amount * 100) / 100 },
      })
      const serverError = (data as { error?: string } | null)?.error
      if (fnErr || serverError) throw new Error(serverError || '')
      setExisting(Math.round(amount * 100) / 100)
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      setError(msg || "The tip didn't go through, so nothing was charged. Please try again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Heart className="text-[#2E7D46]" size={18} />
        <p className="text-sm font-semibold text-slate-900">Add a tip for {firstName}?</p>
      </div>
      <p className="text-xs text-slate-500 mb-3">Optional. 100% goes to {firstName}, charged to the card you used for this mow.</p>
      <div className="grid grid-cols-4 gap-2 mb-3">
        {PRESETS.map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={choice === v}
            onClick={() => { setChoice(v); setError('') }}
            className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors ${
              choice === v ? 'border-[#2E7D46] bg-[#2E7D46] text-white' : 'border-slate-200 text-slate-700 hover:border-[#2E7D46]'
            }`}
          >
            ${v}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={choice === 'other'}
          onClick={() => { setChoice('other'); setError('') }}
          className={`min-h-[44px] rounded-xl border text-sm font-semibold transition-colors ${
            choice === 'other' ? 'border-[#2E7D46] bg-[#2E7D46] text-white' : 'border-slate-200 text-slate-700 hover:border-[#2E7D46]'
          }`}
        >
          Other
        </button>
      </div>
      {choice === 'other' && (
        <label className="flex items-center gap-2 mb-3">
          <span className="text-sm text-slate-600">$</span>
          <input
            type="number"
            inputMode="decimal"
            min={1}
            max={100}
            step="1"
            value={other}
            onChange={(e) => setOther(e.target.value)}
            placeholder="Amount"
            aria-label="Tip amount in dollars"
            className="w-32 p-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
          />
        </label>
      )}
      {error && <p className="text-sm text-red-700 mb-3" role="alert">{error}</p>}
      {choice !== null && (
        <button
          type="button"
          onClick={send}
          disabled={!valid || sending}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2E7D46] text-white font-semibold hover:bg-[#1F5135] disabled:opacity-50"
        >
          {sending ? <><Loader2 size={18} className="animate-spin" /> Sending tip…</> : valid ? `Tip $${amount.toFixed(2)}` : 'Enter an amount'}
        </button>
      )}
    </div>
  )
}
