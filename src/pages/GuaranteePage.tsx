import { Link } from 'react-router-dom'
import { Shield, Camera, RotateCcw, Ban, UserX, Ruler, ArrowRight } from 'lucide-react'

// Every promise on this page maps to something the app actually does:
//   - charge only after approval / 24h  → manual capture + review window
//   - dispute → payment stays on hold   → capture-payment refuses disputed jobs
//   - free redo                         → disputed → pro re-does → review again
//   - refund if not fixed               → MowList cancels the hold (admin, Stripe)
//   - free cancel before on the way     → cancel-booking edge function
//   - no-show → re-sent to other pros   → recover_no_show_bookings() cron
//   - overgrown fee needs photo proof   → pro_flag_overgrown() requires a before photo
// Change the code and this page together.

const promises = [
  {
    icon: Camera,
    title: "You're charged only after you see the work",
    body: 'Your card is held, not charged. When the mow is done you get before and after photos. You pay when you approve, or 24 hours later if you don\'t report a problem.',
  },
  {
    icon: RotateCcw,
    title: 'Not right? Free redo',
    body: 'Tap "Dispute" on the job within the 24-hour review window and tell us what was missed. Your payment stays on hold and your pro comes back to fix it at no extra cost.',
  },
  {
    icon: Shield,
    title: "Still not right? You don't pay",
    body: "If the redo doesn't fix it, or your pro can't come back, MowList cancels the charge.",
  },
  {
    icon: UserX,
    title: 'Pro no-show? We find you another',
    body: "If your pro misses the scheduled date, we send your job to other local pros for the earliest opening. You aren't charged for a visit that didn't happen.",
  },
  {
    icon: Ban,
    title: 'Cancel free until your pro is on the way',
    body: 'One tap on your mow’s page. Any hold on your card is released right away. After your pro is on the way, cancelling costs a $15 trip fee that goes to the pro.',
  },
  {
    icon: Ruler,
    title: 'No surprise fees',
    body: "The only extra charge is the overgrown-lawn surcharge you agree to when booking, and only if the grass is over 9 inches. Your pro has to photograph it first, and you can dispute it before you're charged.",
  },
]

export default function GuaranteePage() {
  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-10">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
            <Shield className="text-[#2E7D46]" size={32} />
          </div>
          <h1 className="text-4xl font-bold text-slate-900 mb-4">Not right? You don't pay.</h1>
          <p className="text-lg text-slate-600">
            The MowList Done Right Policy: you approve every mow before you're charged.
          </p>
        </div>

        <div className="space-y-4">
          {promises.map((p) => (
            <div key={p.title} className="flex items-start gap-4 p-5 rounded-xl border border-slate-200">
              <div className="w-10 h-10 bg-green-50 rounded-full flex items-center justify-center flex-shrink-0">
                <p.icon className="text-[#2E7D46]" size={20} />
              </div>
              <div>
                <h2 className="font-semibold text-slate-900">{p.title}</h2>
                <p className="text-slate-600 text-sm mt-1 leading-relaxed">{p.body}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-10 p-5 rounded-xl bg-slate-50 text-sm text-slate-600">
          <p className="font-semibold text-slate-900 mb-1">How to use it</p>
          <p>
            Open the job in <Link to="/dashboard/services" className="text-[#1F5135] font-semibold underline">My Mows</Link>,
            then tap <span className="font-semibold">Dispute</span> (during review) or <span className="font-semibold">Get help</span> (anytime).
            You can also email <a href="mailto:contact@mowlist.com" className="text-[#1F5135] font-semibold underline">contact@mowlist.com</a>.
          </p>
          <p className="mt-3 text-xs text-slate-500">
            This policy covers the mowing and add-ons you booked through MowList. Pros are independent businesses: MowList doesn't employ, supervise or insure them. Full details are in our{' '}
            <Link to="/terms" className="underline">Terms of Service</Link>.
          </p>
        </div>

        <div className="text-center mt-10">
          <Link
            to="/book"
            className="inline-flex items-center gap-2 bg-[#2E7D46] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#1F5135] transition-colors"
          >
            Book a mow <ArrowRight size={20} />
          </Link>
        </div>
      </div>
    </div>
  )
}
