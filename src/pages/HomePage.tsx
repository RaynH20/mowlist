import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Search, MapPin, Star, Shield, Clock, CheckCircle, ArrowRight,
  Scissors, Calendar, Pause, CreditCard, Sparkles, Award,
  Phone, MessageCircle, ChevronDown, TrendingUp, BadgeCheck
} from 'lucide-react'
import faqData from '../../public/faq.json'

const ALL_FAQ: { q: string; a: string }[] = faqData.sections.flatMap((s) => s.items)
const HOME_FAQ_QUESTIONS = [
  'How much does a mow cost?',
  'When is my card charged?',
  'Do I need to be home?',
  'How do I cancel?',
  'What if I\'m not happy with the mow?',
  'Are the pros checked or insured?',
]

export default function HomePage() {
  const [zipCode, setZipCode] = useState('')
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const navigate = useNavigate()

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    // Keep only digits so the ZIP lands cleanly in /book's prefilled field.
    const zip = zipCode.replace(/\D/g, '').slice(0, 5)
    if (zip) {
      navigate(`/book?zip=${encodeURIComponent(zip)}`)
    } else {
      navigate('/book')
    }
  }

  // Picked from the main FAQ (public/faq.json) so the answers never drift apart.
  const faqs = HOME_FAQ_QUESTIONS
    .map((q) => ALL_FAQ.find((f) => f.q === q))
    .filter((f): f is { q: string; a: string } => !!f)

  return (
    <div className="bg-white">
      {/* Pro strip: lets mowers see there's a page for them without opening the menu */}
      <Link
        to="/for-pros"
        className="group block mt-16 bg-[#1E40AF] hover:bg-[#1E3A8A] text-white transition-colors"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-center gap-2 text-sm sm:text-[15px] font-medium text-center">
          <span className="min-[380px]:hidden">Have a mower?</span>
          <span className="hidden min-[380px]:inline sm:hidden">Have a mower? Earn with MowList.</span>
          <span className="hidden sm:inline">Have a mower? Pick your jobs and get paid after every mow.</span>
          <span className="inline-flex items-center gap-1 font-bold underline-offset-2 group-hover:underline whitespace-nowrap">
            Become a pro <ArrowRight size={16} aria-hidden="true" />
          </span>
        </div>
      </Link>

      {/* ================================================================
          HERO — full-width with background image, dark overlay
          ================================================================ */}
      <section className="relative min-h-[680px] md:min-h-[760px] flex items-center overflow-hidden">
        {/* Background image */}
        <div
          className="absolute inset-0 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: 'url(/freshly-mowed-front-lawn.webp)' }}
          aria-hidden="true"
        />
        {/* Dark overlay for legibility */}
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900/80 via-slate-900/60 to-slate-900/80" aria-hidden="true" />
        {/* Subtle green tint at bottom */}
        <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#2E7D46]/20 to-transparent" aria-hidden="true" />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 md:py-28 w-full">
          <div className="max-w-3xl">
            {/* Trust badge above headline */}
            <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-sm border border-white/20 text-white text-sm font-medium px-3 py-1.5 rounded-full mb-6">
              <Sparkles size={14} className="text-[#3E9B55]" />
              Now launching in Wilkes-Barre, PA
            </div>

            <h1 className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold text-white leading-[1.05] tracking-tight mb-6">
              Your lawn,
              <br />
              <span>professionally mowed.</span>
            </h1>

            <p className="text-lg md:text-xl text-slate-200 mb-8 max-w-2xl leading-relaxed">
              Book a local lawn pro in 60 seconds. Flat pricing, no contracts, no surprises — just a great-looking yard.
            </p>

            {/* CTAs + zip */}
            <div className="flex flex-col sm:flex-row gap-3 mb-8">
              <form onSubmit={handleSearch} className="flex-1 max-w-md flex gap-2">
                <div className="relative flex-1">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                  <input
                    type="text"
                    placeholder="Enter your ZIP code"
                    value={zipCode}
                    onChange={(e) => setZipCode(e.target.value)}
                    className="w-full pl-10 pr-4 py-3.5 rounded-xl text-slate-900 bg-white shadow-lg focus:ring-2 focus:ring-[#2E7D46] focus:outline-none"
                    inputMode="numeric"
                    maxLength={5}
                  />
                </div>
                <button
                  type="submit"
                  className="bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold px-6 py-3.5 rounded-xl shadow-lg hover:shadow-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  See My Price
                  <ArrowRight size={18} />
                </button>
              </form>
            </div>

            {/* Trust indicators */}
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-200">
              <div className="flex items-center gap-1.5">
                <CheckCircle size={14} className="text-[#3E9B55]" />
                <span>Card held, not charged, until you approve</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Award size={14} className="text-[#3E9B55]" />
                <span>Pros rated after every job</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Shield size={14} className="text-[#3E9B55]" />
                <span>Before & after photos on every job</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle size={14} className="text-[#3E9B55]" />
                <span>Not right? You don't pay</span>
              </div>
            </div>
          </div>
        </div>

        {/* Scroll indicator */}
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-10 hidden md:block">
          <div className="w-6 h-10 border-2 border-white/30 rounded-full flex items-start justify-center p-1.5">
            <div className="w-1.5 h-2 bg-white/60 rounded-full animate-bounce" />
          </div>
        </div>
      </section>

      {/* ================================================================
          STATS BAR — thin strip with 4 big numbers
          ================================================================ */}
      <section className="bg-slate-900 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8">
            {[
              { num: '60 sec', label: 'To book' },
              { num: '$35', label: 'Weekly mowing from' },
              { num: '$0', label: 'Charged until you approve' },
              { num: '24hr', label: 'Review before you pay' },
            ].map((s, i) => (
              <div key={i} className="text-center">
                <div className="text-3xl md:text-4xl font-bold text-[#3E9B55] mb-1">{s.num}</div>
                <div className="text-sm text-slate-400">{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================================================================
          DONE RIGHT POLICY — trust banner
          ================================================================ */}
      <section className="bg-gradient-to-r from-[#2E7D46] to-[#1F5135] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 md:py-12">
          <div className="grid md:grid-cols-3 gap-8 items-center">
            <div className="md:col-span-2 flex items-start gap-4">
              <div className="w-14 h-14 bg-white/20 backdrop-blur rounded-2xl flex items-center justify-center flex-shrink-0">
                <Award size={28} />
              </div>
              <div>
                <h2 className="text-2xl md:text-3xl font-bold mb-2">Not right? You don't pay.</h2>
                <p className="text-white/90 text-lg">
                  You have 24 hours to look at the photos before you're charged. Report a problem and your pro comes back to fix it free. If it still isn't right, the charge is cancelled.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-white/90">
                <BadgeCheck size={18} className="flex-shrink-0" />
                <span>Pros verify their ID with Stripe to get paid</span>
              </div>
              <div className="flex items-center gap-2 text-white/90">
                <Shield size={18} className="flex-shrink-0" />
                <span>Card not charged until you approve</span>
              </div>
              <div className="flex items-center gap-2 text-white/90">
                <CheckCircle size={18} className="flex-shrink-0" />
                <span>Before & after photos on every job</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          HOW IT WORKS — 3 steps
          ================================================================ */}
      <section className="py-20 md:py-28 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-14">
            <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">How it works</p>
            <h2 className="text-3xl md:text-5xl font-bold text-slate-900 mb-4">
              A great-looking lawn in <span className="text-[#2E7D46]">3 simple steps</span>
            </h2>
            <p className="text-lg text-slate-600 max-w-2xl mx-auto">
              No phone calls, no contracts, no haggling. Book online and we'll handle the rest.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-6 relative">
            {/* Connector line on desktop */}
            <div className="hidden md:block absolute top-12 left-[16%] right-[16%] h-0.5 bg-gradient-to-r from-transparent via-slate-200 to-transparent" aria-hidden="true" />

            {[
              {
                step: '1',
                icon: Calendar,
                title: 'Book in 60 seconds',
                desc: 'Enter your ZIP, pick your service, choose a date. See the full price, tax included, before you book.',
              },
              {
                step: '2',
                icon: Phone,
                title: 'Get matched with a local pro',
                desc: 'A local pro claims your job. See their profile, rating, and reviews before they arrive.',
              },
              {
                step: '3',
                icon: Scissors,
                title: 'Sit back, enjoy',
                desc: 'Your pro handles everything and sends before and after photos. Pay only after you approve them. No contract required.',
              },
            ].map((s, i) => (
              <div key={i} className="relative h-full">
                <div className="h-full bg-blue-50 border border-blue-200 rounded-2xl p-6 hover:shadow-lg transition-shadow">
                  <div className="w-12 h-12 bg-[#2E7D46] rounded-xl flex items-center justify-center text-white font-bold text-lg mb-4 relative z-10">
                    {s.step}
                  </div>
                  <s.icon className="text-[#1E40AF] mb-3" size={28} />
                  <h3 className="text-xl font-semibold text-slate-900 mb-2">{s.title}</h3>
                  <p className="text-slate-600">{s.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ================================================================
          BEFORE/AFTER — big visual proof
          ================================================================ */}
      <section className="py-20 md:py-28 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid md:grid-cols-2 gap-12 items-center">
            <div className="order-2 md:order-1">
              <div className="relative rounded-3xl overflow-hidden shadow-2xl">
                <img
                  src="/lawn-mowing-before-and-after.webp"
                  alt="Before and after lawn mowing: an overgrown front lawn with dandelions, then the same lawn freshly mowed with clean edges"
                  width={1200}
                  height={600}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-auto"
                />
              </div>
            </div>
            <div className="order-1 md:order-2">
              <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">The proof</p>
              <h2 className="text-3xl md:text-5xl font-bold text-slate-900 mb-6 leading-tight">
                See the finished lawn <span className="text-[#2E7D46]">before you pay.</span>
              </h2>
              <p className="text-lg text-slate-600 mb-6">
                Every MowList job ends with before and after photos, so you can see exactly what you're paying for before you approve it.
              </p>
              <ul className="space-y-3">
                {[
                  'Fresh mow with sharp blades (no torn tips)',
                  'Even cut across the whole lawn',
                  'Hard surfaces blown clean',
                  'Grass clippings removed from beds and curbs',
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-2 text-slate-700">
                    <CheckCircle size={20} className="text-[#2E7D46] flex-shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          WHY MOWLIST — 4 value props in a grid
          ================================================================ */}
      <section className="py-20 md:py-28 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-14">
            <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">Why MowList</p>
            <h2 className="text-3xl md:text-5xl font-bold text-slate-900 mb-4">
              Lawn care without the runaround.
            </h2>
            <p className="text-lg text-slate-600 max-w-2xl mx-auto">
              No phone tag, no waiting on a quote, and no paying for a job you haven't seen.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                icon: Award,
                title: 'Top-Rated Pros',
                desc: 'Pros verify their identity through Stripe and are rated by customers after every job. You can choose to get only top-rated pros on your plan.',
              },
              {
                icon: TrendingUp,
                title: 'Upfront Pricing',
                desc: 'See the full price before you book. Lawn mowing only, plus optional add-ons. No surprise fees.',
              },
              {
                icon: Calendar,
                title: 'Flexible Schedule',
                desc: 'Cancel a visit free before your pro is on the way, switch pros after any visit, or stop your plan anytime.',
              },
              {
                icon: CreditCard,
                title: 'Secure Payments',
                desc: 'Powered by Stripe. Your card is charged only after you approve the photos. Not right? Your pro fixes it free, or you don\'t pay.',
              },
            ].map((b, i) => {
              const tone = [
                { card: 'bg-[#EAF5EC] border-[#CFE6D4]', icon: 'bg-[#2E7D46]' },
                { card: 'bg-blue-50 border-blue-100', icon: 'bg-[#1E40AF]' },
                { card: 'bg-[#EAF5EC] border-[#CFE6D4]', icon: 'bg-[#1F5135]' },
                { card: 'bg-blue-50 border-blue-100', icon: 'bg-[#3B82F6]' },
              ][i % 4]
              return (
              <div key={i} className={`${tone.card} border rounded-2xl p-6 hover:shadow-md transition-all`}>
                <div className={`w-11 h-11 ${tone.icon} rounded-xl flex items-center justify-center mb-4`}>
                  <b.icon className="text-white" size={22} />
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{b.title}</h3>
                <p className="text-slate-700 text-sm leading-relaxed">{b.desc}</p>
              </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ================================================================
          PRO SPOTLIGHT — person + image, "meet your pro" feel
          ================================================================ */}
      <section className="py-20 md:py-28 bg-gradient-to-br from-slate-900 to-slate-800 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid md:grid-cols-2 gap-12 items-center">
            <div>
              <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">The people behind the mower</p>
              <h2 className="text-3xl md:text-5xl font-bold mb-6 leading-tight">
                Real pros. Real neighbors. <span className="text-[#2E7D46]">Real accountability.</span>
              </h2>
              <p className="text-lg text-slate-300 mb-8">
                MowList pros are independent locals, from full-time lawn care businesses to neighbors with a good mower. Their rating, their earnings and their next booking all depend on doing right by you.
              </p>
              <div className="grid grid-cols-2 gap-6">
                <div>
                  <div className="text-3xl font-bold text-[#2E7D46] mb-1">85%</div>
                  <div className="text-sm text-slate-400">Of every job goes to the pro</div>
                </div>
                <div>
                  <div className="text-3xl font-bold text-[#2E7D46] mb-1">90%</div>
                  <div className="text-sm text-slate-400">For founding pros</div>
                </div>
                <div>
                  <div className="text-3xl font-bold text-[#2E7D46] mb-1">$0</div>
                  <div className="text-sm text-slate-400">Lead fees or sign-up costs</div>
                </div>
                <div>
                  <div className="text-3xl font-bold text-[#2E7D46] mb-1">You</div>
                  <div className="text-sm text-slate-400">Choose which jobs to take</div>
                </div>
              </div>
              <Link
                to="/for-pros"
                className="inline-flex items-center gap-2 mt-8 text-[#2E7D46] hover:text-white font-semibold transition-colors"
              >
                Learn how to become a MowList pro
                <ArrowRight size={18} />
              </Link>
            </div>
            <div className="relative">
              <div className="rounded-3xl overflow-hidden shadow-2xl">
                <img
                  src="/mowlist-lawn-mowing-pro.webp"
                  alt="Local lawn care pro in a MowList shirt and cap mowing a front lawn with a push mower"
                  width={1200}
                  height={675}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-auto"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          GIVE $10, GET $10 — MowBucks referrals (migration 55)
          ================================================================ */}
      <section className="py-14 md:py-16 bg-[#EAF5EC] border-y border-[#CFE6D4]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 grid md:grid-cols-3 gap-8 items-center">
          <div className="md:col-span-2">
            <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">MowBucks</p>
            <h2 className="text-2xl md:text-4xl font-bold text-slate-900 mb-3">Give $10, get $10.</h2>
            <p className="text-slate-700 text-lg">
              Share your code with a friend. They get $10 off their first mow. Once it's done, you get $10 in MowBucks, and they come off your next mow automatically.
            </p>
            <p className="text-xs text-slate-500 mt-3">New customers only, one per household. MowBucks aren't cash.</p>
          </div>
          <div className="flex flex-col gap-3">
            <Link to="/dashboard" className="bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold px-6 py-3 rounded-xl text-center">Get my code</Link>
            <Link to="/book" className="bg-white border border-slate-300 text-slate-800 font-semibold px-6 py-3 rounded-xl text-center">Have a code? Book a mow</Link>
          </div>
        </div>
      </section>

      {/* ================================================================
          PRICING TEASER — 3 plans, link to full pricing
          ================================================================ */}
      <section className="py-20 md:py-28 bg-slate-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-14">
            <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">Pricing</p>
            <h2 className="text-3xl md:text-5xl font-bold text-slate-900 mb-4">
              Simple, flat pricing. <span className="text-[#2E7D46]">No surprises.</span>
            </h2>
            <p className="text-lg text-slate-600 max-w-2xl mx-auto">
              Lawn mowing only. Add extras at checkout. Cancel anytime.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto mb-10">
            {[
              { name: 'One-time', price: '$55', unit: '/visit', desc: 'Perfect for a quick cleanup', highlight: false },
              { name: 'Weekly', price: '$35', unit: '/visit', desc: 'Most popular — save every visit', highlight: true },
              { name: 'Every 2 weeks', price: '$45', unit: '/visit', desc: 'For slower-growing lawns', highlight: false },
            ].map((plan, i) => (
              <div
                key={i}
                className={`rounded-2xl p-6 ${
                  plan.highlight
                    ? 'bg-[#1F5135] text-white ring-4 ring-[#2E7D46] ring-offset-4 ring-offset-slate-50'
                    : i === 0
                      ? 'bg-[#EAF5EC] border-2 border-[#CFE6D4] text-[#1F5135]'
                      : 'bg-blue-50 border-2 border-blue-100 text-[#1E40AF]'
                }`}
              >
                {plan.highlight && (
                  <span className="inline-block text-xs font-bold bg-[#3E9B55] text-white px-2 py-0.5 rounded-full mb-2">
                    Most popular
                  </span>
                )}
                <h3 className={`text-lg font-semibold mb-1 ${plan.highlight ? 'text-white' : 'text-slate-900'}`}>
                  {plan.name}
                </h3>
                <div className="mb-3">
                  <span className="text-4xl font-bold">{plan.price}</span>
                  <span className={`text-sm ${plan.highlight ? 'text-green-100' : 'text-slate-500'}`}>
                    {plan.unit}
                  </span>
                </div>
                <p className={`text-sm ${plan.highlight ? 'text-green-50' : 'text-slate-700'}`}>
                  {plan.desc}
                </p>
              </div>
            ))}
          </div>

          <div className="text-center">
            <Link
              to="/pricing"
              className="inline-flex items-center gap-2 bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold px-6 py-3 rounded-xl shadow-md hover:shadow-lg transition-all"
            >
              See full pricing & add-ons
              <ArrowRight size={18} />
            </Link>
          </div>
        </div>
      </section>

      {/* ================================================================
          APP INFOGRAPHIC — phone mockup with feature
          ================================================================ */}
      <section className="py-20 md:py-28 bg-gradient-to-br from-[#2E7D46] to-[#1F5135] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid md:grid-cols-2 gap-12 items-center">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wider mb-2 text-white/80">Manage from anywhere</p>
              <h2 className="text-3xl md:text-5xl font-bold mb-6 leading-tight">
                Your lawn on autopilot.
              </h2>
              <p className="text-lg text-white/90 mb-8">
                Keep your pro or try someone new, skip a visit, and see photos from every mow, all from your MowList account.
              </p>
              <ul className="space-y-4 mb-8">
                {[
                  'Keep your pro, or switch after any visit',
                  'See your pro\'s photo and ETA on visit day',
                  'Before/after photos after every service',
                  'Manage multiple properties from one account',
                ].map((item, i) => (
                  <li key={i} className="flex items-center gap-3">
                    <div className="w-6 h-6 bg-white/20 backdrop-blur rounded-full flex items-center justify-center flex-shrink-0">
                      <CheckCircle size={14} />
                    </div>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <Link
                to="/book"
                className="inline-flex items-center gap-2 bg-white text-[#1F5135] hover:bg-slate-50 font-semibold px-6 py-3 rounded-xl shadow-md transition-all"
              >
                Start your first booking
                <ArrowRight size={18} />
              </Link>
            </div>
            <div className="relative">
              <div className="rounded-3xl overflow-hidden shadow-2xl ring-8 ring-white/20">
                <img
                  src="/book-lawn-mowing-on-your-phone.webp"
                  alt="Illustration of booking a lawn mow on a phone: pick a date, confirm, pay, and the lawn gets mowed"
                  width={1000}
                  height={1000}
                  loading="lazy"
                  decoding="async"
                  className="w-full h-auto"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================
          FAQ — collapsible
          ================================================================ */}
      <section className="py-20 md:py-28 bg-white">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12">
            <p className="text-sm font-semibold text-[#2E7D46] uppercase tracking-wider mb-2">FAQ</p>
            <h2 className="text-3xl md:text-5xl font-bold text-slate-900 mb-4">
              Common questions
            </h2>
          </div>

          <div className="space-y-3">
            {faqs.map((f, i) => {
              const isOpen = openFaq === i
              return (
                <div
                  key={i}
                  className="bg-slate-50 border border-slate-100 rounded-2xl overflow-hidden"
                >
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : i)}
                    className="w-full flex items-center justify-between gap-4 p-5 text-left hover:bg-slate-100 transition-colors"
                  >
                    <span className="font-semibold text-slate-900">{f.q}</span>
                    <ChevronDown
                      size={20}
                      className={`text-slate-400 flex-shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {/* Always in the page (for search engines), shown when open. */}
                  <div hidden={!isOpen} className="px-5 pb-5 text-slate-600 leading-relaxed">
                    {f.a}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* ================================================================
          FINAL CTA — last big push
          ================================================================ */}
      <section className="py-20 md:py-28 bg-gradient-to-br from-slate-900 via-slate-900 to-[#1E40AF] text-white relative overflow-hidden">
        {/* Decorative gradient blob */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-[#2E7D46]/20 rounded-full blur-3xl" aria-hidden="true" />
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-[#1E40AF]/30 rounded-full blur-3xl" aria-hidden="true" />

        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <Award className="text-[#3E9B55] mx-auto mb-6" size={48} />
          <h2 className="text-4xl md:text-6xl font-bold mb-6 leading-tight">
            Your weekends back.
            <br />
            <span className="text-[#3E9B55]">Starting at $35.</span>
          </h2>
          <p className="text-xl text-slate-300 mb-10 max-w-2xl mx-auto">
            Book your first mow in about 60 seconds and see your price before you sign up.
          </p>

          <form onSubmit={handleSearch} className="max-w-md mx-auto mb-6">
            <div className="flex flex-col sm:flex-row gap-3 bg-white p-2 rounded-2xl shadow-2xl">
              <div className="relative flex-1">
                <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                <input
                  type="text"
                  placeholder="Enter your ZIP code"
                  value={zipCode}
                  onChange={(e) => setZipCode(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-xl text-slate-900 bg-slate-50 focus:ring-2 focus:ring-[#2E7D46] focus:outline-none focus:bg-white"
                  inputMode="numeric"
                  maxLength={5}
                />
              </div>
              <button
                type="submit"
                className="bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold px-6 py-3 rounded-xl transition-all flex items-center justify-center gap-2 whitespace-nowrap"
              >
                See My Price
                <ArrowRight size={18} />
              </button>
            </div>
          </form>

          <p className="text-sm text-slate-400">
            Card held, not charged, until you approve. No contracts. Cancel anytime.
          </p>
        </div>
      </section>
    </div>
  )
}
