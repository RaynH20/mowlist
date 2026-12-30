import PlatformDisclaimer from '../components/PlatformDisclaimer'
import { Link } from 'react-router-dom'
import { YARD_SIZES, BASE_PRICES } from '../lib/pricing'
import { DollarSign, Calendar, Star, MapPin, ArrowRight, CheckCircle, Clock, Shield } from 'lucide-react'

export default function ForProsPage() {
  const benefits = [
    {
      icon: DollarSign,
      title: 'Keep 85%',
      description: 'No lead fees, no subscriptions, no sign-up costs. Our first 10 pros in each area keep 90% their first season.',
    },
    {
      icon: Calendar,
      title: 'Flexible Schedule',
      description: 'Work when you want. Accept or decline jobs based on your availability.',
    },
    {
      icon: MapPin,
      title: 'Fast, Protected Pay',
      description: 'Customers pay up front with a card hold. You get paid as soon as they approve, or automatically 24 hours after you finish, and it reaches your bank in about 2 business days.',
    },
    {
      icon: Star,
      title: 'Build Your Reputation',
      description: 'Collect ratings and reviews to attract more customers.',
    },
  ]

  const requirements = [
    '18 or older',
    'Your own mower and trimmer',
    'A smartphone with data',
    'A way to get to jobs',
    'A bank account for Stripe payouts',
  ]

  const howItWorks = [
    { step: 1, title: 'Apply Online', description: 'Fill out our provider application.' },
    { step: 2, title: 'Verify & Onboard', description: 'Verify your identity and set up payouts with Stripe.' },
    { step: 3, title: 'Start Earning', description: 'Accept jobs and grow your business!' },
  ]

  return (
    <div className="pt-16 pb-16 bg-white">
        {/* Hero */}
        <div className="relative overflow-hidden min-h-[480px] md:min-h-[580px] flex items-center">
          <img
            src="/earn-mowing-lawns-with-your-own-mower.webp"
            alt="Man in his open garage looking at his phone beside his push mower, thinking about mowing lawns for extra income with MowList"
            width={1600}
            height={900}
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover object-[75%_center]"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-slate-900/85 via-slate-900/55 to-transparent" aria-hidden="true" />
          <div className="relative w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16"><div className="max-w-xl text-left">
            <p className="text-sm font-semibold text-[#3E9B55] uppercase tracking-wider mb-3">For lawn care pros</p>
            <h1 className="text-4xl md:text-5xl font-bold text-white mb-4 leading-tight">
              Become a MowList Pro
            </h1>
            <p className="text-2xl md:text-3xl font-semibold text-[#3E9B55] mb-5">
              Pick your jobs. Get paid after every mow.
            </p>
            <p className="text-lg text-slate-200 mb-8">
              Already have a mower? Get mowing jobs near you, paid by card, with no lead fees. Accept the jobs that fit your route and keep 85% of every job.
            </p>
            <Link
              to="/signup/pro"
              className="inline-flex items-center gap-2 bg-[#2E7D46] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#1F5135] transition-colors"
            >
              Apply Now <ArrowRight size={20} />
            </Link>
          </div>
          </div>
        </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-16">
        {/* Benefits */}
        <div className="py-16 bg-slate-50 rounded-2xl">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">Why Join MowList?</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 px-8">
            {benefits.map((benefit, index) => (
              <div key={index} className={`text-center rounded-xl p-6 shadow-sm ${index % 2 === 0 ? 'bg-blue-50 border border-blue-100' : 'bg-[#EAF5EC] border border-[#CFE6D4]'}`}>
                <div className="w-14 h-14 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <benefit.icon className="text-[#2E7D46]" size={28} />
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{benefit.title}</h3>
                <p className="text-slate-600 text-sm">{benefit.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* What you take home — must match PLATFORM_FEE_PERCENT and
            booking_fee_percent() (15% standard, 10% founding). */}
        <div className="py-16">
          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold text-slate-900 mb-3">What You Take Home</h2>
            <p className="text-slate-600">Weekly mow, per visit. Card processing is paid by MowList, not you.</p>
          </div>
          <div className="max-w-2xl mx-auto overflow-x-auto">
            <table className="w-full text-left border border-slate-200 rounded-xl overflow-hidden">
              <thead className="bg-slate-50 text-sm text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Yard</th>
                  <th className="px-4 py-3 font-semibold">Customer pays</th>
                  <th className="px-4 py-3 font-semibold">You keep (85%)</th>
                  <th className="px-4 py-3 font-semibold text-[#1F5135]">Founding pro (90%)</th>
                </tr>
              </thead>
              <tbody className="text-slate-800">
                {YARD_SIZES.map((y) => ({ yard: y.label, price: BASE_PRICES[y.id].weekly })).map((row) => (
                  <tr key={row.yard} className="border-t border-slate-100">
                    <td className="px-4 py-3">{row.yard}</td>
                    <td className="px-4 py-3">${row.price.toFixed(2)}</td>
                    <td className="px-4 py-3 font-semibold">${(row.price * 0.85).toFixed(2)}</td>
                    <td className="px-4 py-3 font-semibold text-[#1F5135]">${(row.price * 0.9).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="mt-4 space-y-1 text-sm text-slate-600">
              <li>• Add-ons (bagging, hedge trimming, leaf cleanup) pay the same split. Edging is part of every mow.</li>
              <li>• Overgrown lawns (over 9 inches) pay 50% more on the mow. Photograph it before you start.</li>
              <li>• Every-2-weeks and one-time jobs pay more per visit (longer grass, no repeat).</li>
              <li>• Founding pros: the first 10 pros in each new area keep 90% for their first season, and get a free MowList shirt after their first 10 completed mows. Wearing it is up to you.</li>
              <li>• Every pro gets a free MowList shirt after 50 completed mows, founding pro or not. Also optional to wear.</li>
            </ul>
          </div>
        </div>

        {/* How It Works */}
        <div className="py-16">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">How to Get Started</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 max-w-4xl mx-auto">
            {howItWorks.map((item, index) => (
              <div key={index} className="text-center">
                <div className="w-12 h-12 bg-[#2E7D46] text-white rounded-full flex items-center justify-center mx-auto mb-4 text-xl font-bold">
                  {item.step}
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{item.title}</h3>
                <p className="text-slate-600">{item.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Requirements */}
        <div className="py-16 bg-slate-50 rounded-2xl">
          <div className="max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold text-slate-900 mb-6 text-center">Provider Requirements</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {requirements.map((req, index) => (
                <div key={index} className="flex items-center gap-3 bg-white p-4 rounded-lg">
                  <CheckCircle className="text-[#2E7D46] flex-shrink-0" size={20} />
                  <span className="text-slate-700">{req}</span>
                </div>
              ))}
            </div>
            <PlatformDisclaimer audience="pro" className="mt-6" />
          </div>
        </div>

        {/* CTA */}
        <div className="py-16 text-center">
          <h2 className="text-3xl font-bold text-slate-900 mb-6">Ready to Grow Your Business?</h2>
          <Link
            to="/signup/pro"
            className="inline-flex items-center gap-2 bg-[#2E7D46] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#1F5135] transition-colors"
          >
            Apply Now <ArrowRight size={20} />
          </Link>
          <p className="text-slate-500 mt-4 text-sm">
            Already a pro?{' '}
            <Link to="/login/pro" className="text-[#2E7D46] font-semibold hover:underline">
              Sign in to your dashboard
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}
