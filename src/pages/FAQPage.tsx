import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, Search } from 'lucide-react'
import faqData from '../../public/faq.json'

// One source for every FAQ answer: public/faq.json. The help assistant reads
// the same file, so change answers there, not here.
type Item = { q: string; a: string }
type Section = { id: string; title: string; items: Item[] }
const SECTIONS = faqData.sections as Section[]

export default function FAQPage() {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1)
    if (!words.length) return SECTIONS
    return SECTIONS
      .map((s) => ({ ...s, items: s.items.filter((it) => {
        const text = `${it.q} ${it.a}`.toLowerCase()
        return words.every((w) => text.includes(w))
      }) }))
      .filter((s) => s.items.length > 0)
  }, [query])

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-12">
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-4">
            Frequently Asked <span className="text-[#2E7D46]">Questions</span>
          </h1>
          <p className="text-lg text-slate-600">Prices, paying, mow day, problems, plans and pros.</p>
        </div>

        <label className="relative block mb-8">
          <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search, e.g. tip, rain, cancel"
            className="w-full min-h-[48px] pl-11 pr-4 rounded-xl border border-slate-200 focus:border-[#2E7D46] focus:ring-2 focus:ring-green-100 outline-none"
          />
        </label>

        {shown.length === 0 && (
          <p className="text-center text-slate-600 py-8">
            No answer for that yet. <Link to="/contact" className="font-semibold text-[#1F5135] underline">Send us a message</Link> and a real person will reply within 24 hours.
          </p>
        )}

        <div className="space-y-10">
          {shown.map((s) => (
            <section key={s.id} id={s.id}>
              <h2 className="text-xl font-bold text-slate-900 mb-3">{s.title}</h2>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                {s.items.map((it) => {
                  const key = `${s.id}:${it.q}`
                  const isOpen = open === key || query.trim().length > 1
                  return (
                    <div key={key}>
                      <button
                        type="button"
                        onClick={() => setOpen(open === key ? null : key)}
                        aria-expanded={isOpen}
                        className="w-full flex items-center justify-between gap-4 text-left px-4 py-4 min-h-[52px] hover:bg-slate-50"
                      >
                        <span className="font-semibold text-slate-900">{it.q}</span>
                        <ChevronDown size={18} className={`flex-shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                      </button>
                      <p hidden={!isOpen} className="px-4 pb-4 -mt-1 text-slate-600 leading-relaxed">{it.a}</p>
                    </div>
                  )
                })}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-12 rounded-2xl bg-[#EAF5EC] border border-[#CFE6D4] p-6 text-center">
          <p className="font-semibold text-slate-900">Still need help?</p>
          <p className="text-slate-600 mt-1">Tap Help at the bottom of any page, or <Link to="/contact" className="font-semibold text-[#1F5135] underline">send us a message</Link>. A real person replies within 24 hours.</p>
        </div>
      </div>
    </div>
  )
}
