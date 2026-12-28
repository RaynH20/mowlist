import { useState } from 'react'
import { Ruler, Loader2, CheckCircle2, XCircle, Clock } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { SIZE_NAME, biggerSizes, resizedPrice, type SizeFlag } from '../../lib/yardSize'

/**
 * Pro, on site: "Yard is bigger than booked?" After the Before photo, the pro
 * picks the real size. The customer approves the new price or keeps the
 * booking (migration 45, resize-booking function).
 */
export default function YardSizeCheck({ job, onChanged }: { job: any; onChanged?: () => void }) {
  const [open, setOpen] = useState(false)
  const [pick, setPick] = useState<SizeFlag | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const status: string | null = job.size_flag_status ?? null
  const onSite = ['arrived', 'in_progress', 'mowing'].includes(job.booking_status)
  const hasBefore = !!job.before_photo_url
  const options = biggerSizes(job.yard_size_category)
  const bookedName = SIZE_NAME[job.yard_size_category] || 'the booked size'
  const flaggedName = SIZE_NAME[job.size_flag_to] || ''

  const call = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    const { error: e } = await supabase.rpc(fn, args)
    setBusy(false)
    if (e) {
      setError(e.message || 'That didn’t work. Please try again.')
      return false
    }
    onChanged?.()
    return true
  }

  if (status === 'pending') {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold text-amber-900"><Clock size={16} /> Waiting for the customer</p>
        <p className="text-amber-900 mt-1">
          {job.size_flag_to === 'over'
            ? 'You reported the lawn is over half an acre. The customer has been told.'
            : `You reported a ${flaggedName} yard. We asked the customer to OK the new price.`}{' '}
          You can wait, or mow at the booked price now.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() => call('pro_withdraw_size_flag', { p_booking_id: job.id })}
          className="mt-3 min-h-[44px] px-4 rounded-lg border border-amber-300 bg-white font-semibold text-amber-900 disabled:opacity-60"
        >
          {busy ? 'Saving…' : `Mow at the booked price (${bookedName})`}
        </button>
        {error && <p className="text-red-700 mt-2">{error}</p>}
      </div>
    )
  }
  if (status === 'accepted') {
    return (
      <p className="flex items-center gap-2 rounded-xl border border-[#CFE6D4] bg-[#EAF5EC] p-3 text-sm text-[#1F5135]">
        <CheckCircle2 size={16} /> The customer approved the {SIZE_NAME[job.yard_size_category]} price (${Number(job.estimated_price).toFixed(2)}). Go ahead and mow.
      </p>
    )
  }
  if (status === 'declined') {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
        <XCircle size={16} className="mt-0.5 flex-shrink-0" /> The customer kept the booked size. Mow at the booked price, or hand the job back if it isn’t worth it.
      </p>
    )
  }
  if (status || !onSite || options.length === 0) return null

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-2 text-sm font-semibold text-[#1E40AF] underline">
        <Ruler size={16} /> Yard bigger than booked?
      </button>
    )
  }

  return (
    <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
      <p className="font-semibold text-slate-900 mb-1">This was booked as {bookedName}. What is it really?</p>
      {!hasBefore && <p className="text-amber-800 mb-2">Take the Before photo first, so the customer can see the yard.</p>}
      <div className="grid grid-cols-3 gap-2 my-3">
        {options.map((o) => {
          const price = o === 'over' ? null : resizedPrice(Number(job.estimated_price), job.yard_size_category, o, job.service_frequency, (job as any).selected_addons ?? [])
          return (
            <button
              key={o}
              type="button"
              aria-pressed={pick === o}
              onClick={() => setPick(o)}
              className={`py-2.5 px-1 rounded-xl border text-xs font-semibold ${pick === o ? 'border-[#1E40AF] bg-white text-[#1E40AF] ring-2 ring-blue-100' : 'border-slate-200 bg-white text-slate-700'}`}
            >
              {SIZE_NAME[o]}
              {price != null && <span className="block font-normal text-slate-500">${price.toFixed(2)}</span>}
            </button>
          )
        })}
      </div>
      <p className="text-xs text-slate-600 mb-3">The customer sees your Before photo and approves the new price, or keeps the booking. Only report it if the yard is clearly bigger.</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!pick || !hasBefore || busy}
          onClick={async () => { if (pick && (await call('pro_flag_yard_size', { p_booking_id: job.id, p_size: pick }))) setOpen(false) }}
          className="min-h-[44px] px-4 rounded-lg bg-[#1E40AF] text-white font-semibold disabled:opacity-50 inline-flex items-center gap-2"
        >
          {busy && <Loader2 size={16} className="animate-spin" />} Ask the customer
        </button>
        <button type="button" onClick={() => { setOpen(false); setPick(null) }} className="min-h-[44px] px-4 rounded-lg border border-slate-200 bg-white text-slate-700">
          Cancel
        </button>
      </div>
      {error && <p className="text-red-700 mt-2">{error}</p>}
    </div>
  )
}
