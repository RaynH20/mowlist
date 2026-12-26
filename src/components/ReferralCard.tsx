import { useEffect, useState } from 'react'
import { Gift, Copy, Share2, Check, Loader2 } from 'lucide-react'
import { REFERRAL_AMOUNT, getReferralSummary, referralLink, shareReferral, type ReferralSummary } from '../lib/referrals'

// Customer: "Give $10, get $10" with their MowBucks balance.
// Pro: "Your yard sign code" with the bonuses it has earned.
export default function ReferralCard({ variant }: { variant: 'customer' | 'pro' }) {
  const [summary, setSummary] = useState<ReferralSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [note, setNote] = useState('')

  useEffect(() => {
    let cancelled = false
    getReferralSummary().then((s) => {
      if (!cancelled) { setSummary(s); setLoading(false) }
    })
    return () => { cancelled = true }
  }, [])

  if (loading) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5 flex items-center gap-2 text-sm text-slate-500">
        <Loader2 size={16} className="animate-spin" /> Loading your code…
      </div>
    )
  }
  if (!summary?.code) return null

  const isPro = variant === 'pro'
  const onShare = async () => {
    const r = await shareReferral(summary.code, isPro)
    setNote(r === 'copied' ? 'Link copied. Paste it in a text or post.' : r === 'failed' ? 'Couldn’t share. Copy the code instead.' : '')
  }
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(summary.code)
      setNote('Code copied.')
    } catch {
      setNote('')
    }
  }

  return (
    <div className="bg-white rounded-xl shadow-sm border border-green-200 p-5">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-full bg-green-50 flex items-center justify-center flex-shrink-0">
          <Gift size={20} className="text-[#16A34A]" />
        </div>
        <div className="min-w-0">
          <h2 className="font-semibold text-slate-900">
            {isPro ? 'Your yard sign code' : `Give $${REFERRAL_AMOUNT}, get $${REFERRAL_AMOUNT}`}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {isPro
              ? `Put it on your yard signs, truck and flyers. New customers get $${REFERRAL_AMOUNT} off their first mow, and you get a $${REFERRAL_AMOUNT} bonus once it's approved. MowList pays the discount, so your pay for that mow doesn't change.`
              : `Friends get $${REFERRAL_AMOUNT} off their first mow. You get $${REFERRAL_AMOUNT} in MowBucks once their mow is approved. MowBucks come off your next mow automatically.`}
          </p>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2">
        <div className="flex-1 min-w-0 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5 font-mono font-semibold tracking-wide text-slate-900 truncate">
          {summary.code}
        </div>
        <button type="button" onClick={onCopy} aria-label="Copy code"
          className="p-2.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50">
          <Copy size={18} />
        </button>
        <button type="button" onClick={onShare}
          className="px-4 py-2.5 rounded-lg bg-[#22C55E] text-white font-semibold text-sm hover:bg-[#16A34A] flex items-center gap-1.5">
          <Share2 size={16} /> Share
        </button>
      </div>
      <p className="text-xs text-slate-500 mt-2 break-all">{referralLink(summary.code)}</p>
      {note && <p className="text-xs text-[#16A34A] mt-1 flex items-center gap-1"><Check size={12} /> {note}</p>}

      <div className="mt-4 grid grid-cols-2 gap-2 text-center">
        {isPro ? (
          <>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-lg font-bold text-slate-900">${(summary.bonuses_paid + summary.bonuses_pending).toFixed(0)}</div>
              <div className="text-xs text-slate-500">Bonuses earned{summary.bonuses_pending > 0 ? ` ($${summary.bonuses_pending.toFixed(0)} on the way)` : ''}</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-lg font-bold text-slate-900">{summary.invited}</div>
              <div className="text-xs text-slate-500">New customers ({summary.rewarded} mowed)</div>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-lg bg-green-50 p-2.5">
              <div className="text-lg font-bold text-[#16A34A]">${summary.mowbucks.toFixed(2)}</div>
              <div className="text-xs text-slate-600">MowBucks</div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-lg font-bold text-slate-900">{summary.invited}</div>
              <div className="text-xs text-slate-500">Friends invited ({summary.rewarded} mowed)</div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
