import { useEffect } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { Shield, Camera, Clock, MapPin, ArrowRight, CheckCircle } from 'lucide-react'
import { findLandingCity, citySlug, LANDING_PAGE_CITIES } from '../lib/serviceAreas'
import { YARD_SIZES, BASE_PRICES } from '../lib/pricing'

// Prices come from src/lib/pricing.ts (same table as /pricing and /book).

const STATE_NAMES: Record<string, string> = { PA: 'Pennsylvania' }

function setMeta(name: string, content: string) {
  let el = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute('name', name)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}

export default function CityPage() {
  const { citySlug: slug } = useParams()
  const city = findLandingCity(slug)

  useEffect(() => {
    if (!city) return
    const prevTitle = document.title
    document.title = `Lawn Mowing in ${city.city}, ${city.stateCode} | Book Online | MowList`
    setMeta(
      'description',
      `Book lawn mowing in ${city.city}, ${city.stateCode} in under a minute. Upfront prices from $${BASE_PRICES.small.weekly}, vetted local pros, before-and-after photos, and you only pay after you approve the work.`
    )
    return () => { document.title = prevTitle }
  }, [city])

  if (!city) return <Navigate to="/service-areas" replace />

  const nearby = LANDING_PAGE_CITIES.filter((c) => c.city !== city.city)
  const isLaunching = city.status === 'launching'
  const bookZip = city.zipPrefixes.find((z) => z.length === 5)

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Hero */}
        <div className="text-center py-10">
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#16A34A] bg-green-50 px-3 py-1 rounded-full mb-4">
            <MapPin size={14} /> {city.city}, {STATE_NAMES[city.stateCode] || city.stateCode}
          </p>
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-4">
            Lawn Mowing in {city.city}, {city.stateCode}
          </h1>
          <p className="text-lg text-slate-600 max-w-2xl mx-auto mb-8">
            Pick your yard size and a date, and a local pro mows it. Upfront prices, photos of the finished job,
            and your card isn't charged until you approve the work.
          </p>
          <Link
            to={bookZip ? `/book?zip=${bookZip}` : '/book'}
            className="inline-flex items-center gap-2 bg-[#22C55E] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#16A34A] transition-colors"
          >
            Book a mow in {city.city} <ArrowRight size={20} />
          </Link>
          {isLaunching && (
            <p className="text-sm text-slate-500 mt-4">
              We're just launching in {city.city}. Book now and we'll match you with one of our first local pros.
            </p>
          )}
        </div>

        {/* Prices */}
        <section className="py-10">
          <h2 className="text-2xl font-bold text-slate-900 mb-2 text-center">{city.city} lawn mowing prices</h2>
          <p className="text-slate-600 text-center mb-6">Price per visit. Weekly is the best deal. No booking fees.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {YARD_SIZES.map((y) => (
              <div key={y.id} className="rounded-xl border border-slate-200 p-5 text-center">
                <p className="text-slate-900 font-semibold">{y.label} yard</p>
                <p className="text-xs text-slate-500 mb-2">{y.sqft} sq ft</p>
                <p className="text-3xl font-bold text-slate-900">${BASE_PRICES[y.id].weekly}<span className="text-sm font-normal text-slate-500"> weekly</span></p>
                <p className="text-xs text-slate-600 mt-1">${BASE_PRICES[y.id].biweekly} every 2 weeks · ${BASE_PRICES[y.id]['one-time']} one-time</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-500 text-center mt-3">
            Grass over 9 inches costs 50% more on the mow, only with photo proof. <Link to="/pricing" className="underline">See add-ons</Link>
          </p>
        </section>

        {/* Why */}
        <section className="py-10 grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            { icon: Clock, title: 'Book in a minute', body: 'No phone tag or waiting on quotes. Pick a size and a date.' },
            { icon: Camera, title: 'Photo proof', body: 'Before and after photos, and GPS confirms your pro was at your address.' },
            { icon: Shield, title: 'Pay after you approve', body: "Not right? We redo it free or you don't pay." },
          ].map((f) => (
            <div key={f.title} className="text-center">
              <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <f.icon className="text-[#22C55E]" size={22} />
              </div>
              <h3 className="font-semibold text-slate-900">{f.title}</h3>
              <p className="text-sm text-slate-600 mt-1">{f.body}</p>
            </div>
          ))}
        </section>

        {/* Pros */}
        <section className="py-10 rounded-2xl bg-slate-50 px-6 text-center">
          <h2 className="text-2xl font-bold text-slate-900 mb-2">Mow lawns in {city.city}?</h2>
          <p className="text-slate-600 mb-5">
            Keep 85% of every job (90% as a founding pro). No lead fees, paid by card.
          </p>
          <Link to="/for-pros" className="inline-flex items-center gap-2 text-[#16A34A] font-semibold hover:underline">
            Become a MowList pro <ArrowRight size={16} />
          </Link>
        </section>

        {/* Nearby */}
        {nearby.length > 0 && (
          <section className="py-10">
            <h2 className="text-lg font-bold text-slate-900 mb-3">Also mowing near {city.city}</h2>
            <div className="flex flex-wrap gap-2">
              {nearby.map((c) => (
                <Link
                  key={c.city}
                  to={`/lawn-mowing/${citySlug(c)}`}
                  className="inline-flex items-center gap-1.5 text-sm border border-slate-200 rounded-full px-3 py-1.5 text-slate-700 hover:border-[#22C55E] hover:text-[#16A34A]"
                >
                  <CheckCircle size={14} /> {c.city}, {c.stateCode}
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
