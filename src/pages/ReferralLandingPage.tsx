import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Gift, Check } from 'lucide-react'
import { REFERRAL_AMOUNT, rememberReferralCode } from '../lib/referrals'

// /r/:code: a friend's link or a pro's yard sign. The code is saved and
// applied automatically at checkout.
export default function ReferralLandingPage() {
  const { code = '' } = useParams()
  const clean = code.trim().toUpperCase()

  useEffect(() => {
    if (clean) rememberReferralCode(clean)
  }, [clean])

  return (
    <div className="flex-1 flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-sm border border-slate-100 p-8 text-center">
        <div className="mx-auto w-14 h-14 rounded-full bg-green-50 flex items-center justify-center mb-4">
          <Gift size={28} className="text-[#16A34A]" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900">${REFERRAL_AMOUNT} off your first mow</h1>
        <p className="text-slate-600 mt-2">
          {clean.startsWith('PRO-') ? 'Your local pro' : 'A friend'} invited you to MowList. Pick your yard size and a day, and a vetted local pro mows it.
        </p>
        <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-green-50 border border-green-200 px-4 py-2 text-sm text-green-900">
          <Check size={16} className="text-[#16A34A]" /> Code <span className="font-mono font-semibold">{clean}</span> saved
        </div>
        <Link
          to="/book"
          className="mt-6 block w-full bg-[#22C55E] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#16A34A] transition-colors"
        >
          Book a mow
        </Link>
        <p className="text-xs text-slate-500 mt-4">
          The ${REFERRAL_AMOUNT} comes off at checkout. New customers only, one per household. You're only charged after you approve the work.
        </p>
      </div>
    </div>
  )
}
