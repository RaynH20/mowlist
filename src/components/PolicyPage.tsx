import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'

// Simple policy page: title + plain sections. Used by Refunds and Weather.
export default function PolicyPage({ title, intro, sections }: {
  title: string
  intro: string
  sections: { heading: string; body: ReactNode }[]
}) {
  return (
    <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-10">
          <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-3">{title}</h1>
          <p className="text-lg text-slate-600">{intro}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-100 p-6 md:p-8 space-y-7">
          {sections.map((s) => (
            <section key={s.heading}>
              <h2 className="text-lg font-bold text-slate-900 mb-2">{s.heading}</h2>
              <div className="text-slate-600 leading-relaxed space-y-2">{s.body}</div>
            </section>
          ))}
          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-2">Questions?</h2>
            <p className="text-slate-600">
              See the <Link to="/faq" className="font-semibold text-[#1F5135] underline">FAQ</Link>, or{' '}
              <Link to="/contact" className="font-semibold text-[#1F5135] underline">send us a message</Link>. A real person replies within 24 hours.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
