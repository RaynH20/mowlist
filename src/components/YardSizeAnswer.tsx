import { useEffect, useState } from 'react'
import { Ruler, Loader2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { SIZE_NAME, resizedPrice } from '../lib/yardSize'

/**
 * Customer: the pro reported the yard is bigger than booked (migration 45).
 * Shows the pro's Before photo, the new price, and two answers.
 */
export default function YardSizeAnswer({ booking, proName, onDone }: { booking: any; proName: string; onDone?: () => void }) {
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null)
  const [error, setError] = useState('')
  const [photo, setPhoto] = useState<string | null>(booking.before_photo_url || null)

  useEffect(() => {
    if (photo) return
    supabase.from('booking_photos').select('photo_url').eq('booking_id', booking.id).eq('photo_role', 'before')
      .order('uploaded_at', { ascending: true }).limit(1).maybeSingle()
      .then(({ data }) => { if (data?.photo_url) setPhoto(data.photo_url) })
  }, [booking.id, photo])

  if (booking.size_flag_status !== 'pending') return null

  const first = (proName || 'Your pro').split(' ')[0]
  const isOver = booking.size_flag_to === 'over'
  const oldPrice = Number(booking.estimated_price)
  const newPrice = isOver ? null : resizedPrice(oldPrice, booking.yard_size_category, booking.size_flag_to, booking.service_frequency, booking.selected_addons ?? [])

  const accept = async () => {
    setBusy('accept')
    setError('')
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('resize-booking', { body: { booking_id: booking.id } })
      const serverError = (data as { error?: string } | null)?.error
      if (fnErr || serverError) throw new Error(serverError || '')
      onDone?.()
    } catch (err) {
      setError((err instanceof Error && err.message) || "That didn't go through, so nothing changed. Please try again.")
    } finally {
      setBusy(null)
    }
  }
  const decline = async () => {
    setBusy('decline')
    setError('')
    const { error: e } = await supabase.rpc('customer_decline_size_flag', { p_booking_id: booking.id })
    setBusy(null)
    if (e) setError(e.message)
    else onDone?.()
  }

  return (
    <div className="bg-amber-50 rounded-2xl border border-amber-200 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-amber-900">
        <Ruler size={16} /> {first} says your yard is bigger than booked
      </p>
      <p className="text-sm text-amber-900 mt-1">
        {isOver
          ? `You booked a ${SIZE_NAME[booking.yard_size_category]} yard, but ${first} says the lawn is over half an acre, which we can't book online yet. ${first} can mow at the booked price or hand the job back.`
          : `You booked a ${SIZE_NAME[booking.yard_size_category]} yard. ${first} says it's ${SIZE_NAME[booking.size_flag_to]}.`}
      </p>
      {photo && <img src={photo} alt="Your pro's Before photo of the yard" className="mt-3 w-full max-h-64 object-cover rounded-xl" />}
      {!isOver && newPrice != null && (
        <p className="text-sm text-slate-800 mt-3">
          New price: <span className="font-semibold">${newPrice.toFixed(2)}</span> <span className="text-slate-500">(was ${oldPrice.toFixed(2)})</span>
          {Number(booking.sales_tax_rate || 0) > 0 ? ' plus PA sales tax' : ''}{booking.plan_id ? '. Your plan’s next visits will use this size too.' : '.'}
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
        {!isOver && newPrice != null && (
          <button type="button" onClick={accept} disabled={!!busy}
            className="min-h-[44px] rounded-xl bg-[#2E7D46] text-white font-semibold hover:bg-[#1F5135] disabled:opacity-60 inline-flex items-center justify-center gap-2">
            {busy === 'accept' && <Loader2 size={16} className="animate-spin" />} Approve ${newPrice.toFixed(2)}
          </button>
        )}
        <button type="button" onClick={decline} disabled={!!busy}
          className="min-h-[44px] rounded-xl border border-amber-300 bg-white font-semibold text-amber-900 disabled:opacity-60 inline-flex items-center justify-center gap-2">
          {busy === 'decline' && <Loader2 size={16} className="animate-spin" />} {isOver ? 'OK' : 'Keep my booking as is'}
        </button>
      </div>
      <p className="text-xs text-slate-600 mt-3">Either way, you're only charged after you approve the finished mow.</p>
      {error && <p className="text-sm text-red-700 mt-2" role="alert">{error}</p>}
    </div>
  )
}
