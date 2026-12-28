import { Link } from 'react-router-dom'
import { CheckCircle, Plus } from 'lucide-react'
import { BASE_PRICES, YARD_SIZES, getStartingPrice } from '../lib/pricing'
import { ADDON_CATALOG } from '../lib/addons'

export default function PricingPage() {
  // Plans are LAWN MOWING ONLY (driveway/walkway blow-off included).
  // Edging is included. Bagging, hedges and leaf cleanup are add-ons below.
  const plans = [
    {
      name: 'One-Time',
      description: 'Perfect for occasional service or a quick cleanup',
      price: `from $${getStartingPrice('one-time')}`,
      priceUnit: '/visit',
      features: [
        'Professional lawn mowing',
        'Edging, trimming and blow-off included',
        'Independent local pro',
        'Pay only after you approve',
      ],
      cta: 'Book Now',
      highlighted: false,
    },
    {
      name: 'Weekly',
      description: 'Best for consistent lawn care',
      price: `from $${getStartingPrice('weekly')}`,
      priceUnit: '/visit',
      features: [
        'Professional lawn mowing every week',
        'Keep your pro, or get the best rated or fastest available',
        'Try someone new after any visit',
        'Card charged only after you approve each visit',
        'Stop your plan anytime',
        'Save vs. one-time',
      ],
      cta: 'Get Started',
      highlighted: true,
    },
    {
      name: 'Every 2 Weeks',
      description: 'Great for growing seasons',
      price: `from $${getStartingPrice('biweekly')}`,
      priceUnit: '/visit',
      features: [
        'Professional lawn mowing every two weeks',
        'Keep your pro, or get the best rated or fastest available',
        'Try someone new after any visit',
        'Card charged only after you approve each visit',
        'Stop your plan anytime',
      ],
      cta: 'Get Started',
      highlighted: false,
    },
  ]

  // Base prices are LAWN MOWING ONLY. Add-on prices are added on top.
  // Numbers come from src/lib/pricing.ts (shared with the /book instant quote).
  const yardSizes = YARD_SIZES.map((y) => ({
    size: y.label,
    sqft: y.sqft,
    weekly: `$${BASE_PRICES[y.id].weekly}`,
    biweekly: `$${BASE_PRICES[y.id].biweekly}`,
    oneTime: `$${BASE_PRICES[y.id]['one-time']}`,
  }))

  // Optional services — added to any plan for an extra fee.
  // Comes from src/lib/addons.ts so it always matches what /book charges.
  const addOns = ADDON_CATALOG.map((a) => ({ name: a.name, price: `+$${a.price}`, desc: a.description }))

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-12">
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-6">
            Simple, <span className="text-[#2E7D46]">Transparent</span> Pricing
          </h1>
          <p className="text-xl text-slate-600 max-w-2xl mx-auto">
            Lawn mowing at a fair price. Add extra services only when you need them.
          </p>
        </div>

        {/* Pricing Plans — 4 across on desktop */}
        <div className="py-12">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
            {plans.map((plan, index) => (
              <div
                key={index}
                className={`rounded-2xl p-6 flex flex-col ${
                  plan.highlighted
                    ? 'bg-[#1F5135] text-white ring-4 ring-[#2E7D46] ring-offset-2 lg:scale-105'
                    : index === 0
                      ? 'bg-[#EAF5EC] border-2 border-[#CFE6D4]'
                      : 'bg-blue-50 border-2 border-blue-100'
                }`}
              >
                {plan.highlighted && (
                  <span className="inline-block text-xs font-semibold bg-[#3E9B55] text-white px-2 py-0.5 rounded-full mb-2 self-start">
                    Most popular
                  </span>
                )}
                <h3 className={`text-xl font-bold mb-1 ${plan.highlighted ? 'text-white' : 'text-slate-900'}`}>
                  {plan.name}
                </h3>
                <p className={`text-sm mb-4 ${plan.highlighted ? 'text-green-100' : 'text-slate-500'}`}>
                  {plan.description}
                </p>
                <div className="mb-5">
                  <span className="text-3xl font-bold">{plan.price}</span>
                  <span className={`text-sm ml-1 ${plan.highlighted ? 'text-green-100' : 'text-slate-500'}`}>
                    {plan.priceUnit}
                  </span>
                </div>
                <ul className="space-y-2 mb-6 flex-1">
                  {plan.features.map((feature, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <CheckCircle size={16} className={`${plan.highlighted ? 'text-white' : 'text-[#2E7D46]'} flex-shrink-0 mt-0.5`} />
                      <span className={plan.highlighted ? 'text-green-50' : 'text-slate-700'}>{feature}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  to="/book"
                  className={`block text-center py-2.5 rounded-lg font-semibold transition-colors ${plan.highlighted ? 'bg-white text-[#1F5135] hover:bg-[#EAF5EC]' : 'bg-[#2E7D46] text-white hover:bg-[#1F5135]'}`}
                >
                  {plan.cta}
                </Link>
              </div>
            ))}
          </div>
        </div>

        {/* Yard Size Pricing */}
        <div className="py-12 bg-slate-50 rounded-2xl">
          <div className="text-center mb-8 px-4">
            <h2 className="text-3xl font-bold text-slate-900 mb-3">Pricing by Yard Size</h2>
            <p className="text-slate-600">Lawn mowing only. Add extras at checkout.</p>
          </div>
          <div className="max-w-4xl mx-auto px-4">
            <div className="bg-white rounded-xl overflow-hidden shadow-sm">
              <table className="w-full">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="text-left p-4 font-semibold text-slate-900">Yard Size</th>
                    <th className="text-left p-4 font-semibold text-slate-900">Weekly</th>
                    <th className="text-left p-4 font-semibold text-slate-900">Every 2 Weeks</th>
                    <th className="text-left p-4 font-semibold text-slate-900">One-Time</th>
                  </tr>
                </thead>
                <tbody>
                  {yardSizes.map((yard, index) => (
                    <tr key={index} className="border-t">
                      <td className="p-4">
                        <div className="font-medium text-slate-900">{yard.size}</div>
                        <div className="text-sm text-slate-500">{yard.sqft} sqft</div>
                      </td>
                      <td className="p-4 text-[#2E7D46] font-semibold">{yard.weekly}</td>
                      <td className="p-4 text-[#2E7D46] font-semibold">{yard.biweekly}</td>
                      <td className="p-4 text-[#2E7D46] font-semibold">{yard.oneTime}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500 text-center mt-3">Prices are per visit and include mowing, edging and blow-off. Plus 6% PA sales tax. No booking fees.</p>
          </div>
        </div>

        {/* Add-ons */}
        <div className="py-12">
          <div className="text-center mb-8">
            <h2 className="text-3xl font-bold text-slate-900 mb-3">Add-Ons</h2>
            <p className="text-slate-600 max-w-2xl mx-auto">
              Need more than just mowing? Add any of these to any plan.
              You can mix and match per visit.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 max-w-6xl mx-auto">
            {addOns.map((addon, index) => (
              <div
                key={index}
                className={`${index % 2 === 0 ? 'bg-[#EAF5EC] border-[#CFE6D4]' : 'bg-blue-50 border-blue-100'} border-2 rounded-xl p-5 flex flex-col`}
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <h3 className="font-semibold text-slate-900 flex items-center gap-2">
                    <Plus size={16} className="text-[#2E7D46]" />
                    {addon.name}
                  </h3>
                  <span className="text-[#2E7D46] font-bold whitespace-nowrap">{addon.price}</span>
                </div>
                <p className="text-sm text-slate-600">{addon.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* FAQ */}
        <div className="py-12">
          <div className="max-w-2xl mx-auto">
            <h2 className="text-2xl font-bold text-slate-900 mb-6 text-center">Pricing Questions?</h2>
            <div className="space-y-4">
              <div className="bg-[#EAF5EC] border border-[#CFE6D4] rounded-xl p-6">
                <h3 className="font-semibold text-slate-900 mb-2">What's included in the base price?</h3>
                <p className="text-slate-600">Mowing, edging along walks and driveways, trimming around the edges, and clippings blown off hard surfaces, every visit, no extra charge. Bagging, hedge trimming and leaf cleanup are optional add-ons listed above.</p>
              </div>
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-6">
                <h3 className="font-semibold text-slate-900 mb-2">Do I need to be home?</h3>
                <p className="text-slate-600">No! Most customers aren't home during service. We'll send you updates and a completion photo when we're done.</p>
              </div>
              <div className="bg-[#EAF5EC] border border-[#CFE6D4] rounded-xl p-6">
                <h3 className="font-semibold text-slate-900 mb-2">Can I cancel anytime?</h3>
                <p className="text-slate-600">Yes. Cancel free with one tap any time before your pro is on the way, and any hold on your card is released right away. After that, you can still cancel for a $15 trip fee, which goes to your pro for their time and gas.</p>
              </div>
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-6">
                <h3 className="font-semibold text-slate-900 mb-2">What about really big or weird yards?</h3>
                <p className="text-slate-600">Large covers lawns up to 20,000 sq ft (about half an acre). We can't book bigger lawns or commercial properties online yet, but <Link to="/contact?topic=booking&about=large-yard" className="font-semibold text-[#1F5135] underline">tell us about yours</Link> and we'll let you know as soon as a pro can take it.</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
