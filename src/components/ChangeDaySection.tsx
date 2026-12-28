import { useState } from 'react'
import { CalendarClock, Loader2 } from 'lucide-react'
import DayTimePicker from './DayTimePicker'
import { CUSTOMER_CAN_CHANGE, PRO_CAN_ASK, REASON_TEXT, customerAnswerMove, customerChangeDay, dayInSentence } from '../lib/changeDay'

// Customer side of moving a mow:
//   * the pro asked to move it → Accept new day / Keep my date
//   * before the pro is on the way → Change day
export default function ChangeDaySection({ booking, proName, onDone }: { booking: any; proName?: string; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [busy, setBusy] = useState<'save' | 'accept' | 'decline' | null>(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const first = (proName || 'Your pro').split(' ')[0]
  const status = String(booking.booking_status)

  const run = async (kind: 'save' | 'accept' | 'decline', fn: () => Promise<{ data?: any; error?: string }>) => {
    setBusy(kind); setError(''); setNote('')
    const r = await fn()
    setBusy(null)
    if (r.error) { setError(r.error); return }
    if (kind === 'decline') setNote("Got it. We're sending your mow to other local pros for your original day.")
    else if (r.data?.hold_moved) setNote("Done. Your card hold was released and will be placed again 2 days before the new day.")
    setOpen(false)
    onDone()
  }

  if (booking.move_request_status === 'pending' && booking.move_request_date && PRO_CAN_ASK.includes(status)) {
    return (
      <div className="rounded-2xl border-2 border-orange-300 bg-orange-50 p-4">
        <p className="font-semibold text-slate-900 flex items-center gap-2"><CalendarClock size={18} className="text-orange-600" /> {first} asked to move your mow</p>
        <p className="text-sm text-slate-700 mt-1">
          {first} can't make {dayInSentence(booking.scheduled_date)} because of {REASON_TEXT[booking.move_request_reason] || 'something that came up'}
          {booking.move_request_note ? ` (“${booking.move_request_note}”)` : ''}. New day: <span className="font-semibold">{dayInSentence(booking.move_request_date)}{booking.move_request_time ? ` at ${booking.move_request_time}` : ''}</span>.
        </p>
        <p className="text-xs text-slate-600 mt-1">If you keep your date, we send the job to other local pros instead.</p>
        {error && <p className="text-sm text-red-600 mt-2" role="alert">{error}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3">
          <button type="button" disabled={!!busy} onClick={() => run('accept', () => customerAnswerMove(booking.id, true))}
            className="min-h-[44px] rounded-xl bg-[#2E7D46] text-white font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {busy === 'accept' && <Loader2 size={16} className="animate-spin" />} Accept new day
          </button>
          <button type="button" disabled={!!busy} onClick={() => run('decline', () => customerAnswerMove(booking.id, false))}
            className="min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {busy === 'decline' && <Loader2 size={16} className="animate-spin" />} Keep my date
          </button>
        </div>
      </div>
    )
  }

  if (!CUSTOMER_CAN_CHANGE.includes(status)) return note ? <p className="text-sm text-green-700 bg-green-50 rounded-xl p-3">{note}</p> : null

  return (
    <div>
      {note && <p className="text-sm text-green-700 bg-green-50 rounded-xl p-3 mb-2">{note}</p>}
      {!open ? (
        <button type="button" onClick={() => { setOpen(true); setError('') }}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1F5135] min-h-[44px]">
          <CalendarClock size={16} /> Change day
        </button>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <p className="font-semibold text-slate-900">Move this mow</p>
          <DayTimePicker days={30} date={date} time={time} onDate={setDate} onTime={setTime} />
          {booking.provider_id && <p className="text-xs text-slate-500">We'll let your pro know. If they can't make the new day, another local pro takes it.</p>}
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setOpen(false)} disabled={!!busy} className="flex-1 min-h-[44px] rounded-xl border border-slate-300 text-slate-700 font-medium">Never mind</button>
            <button type="button" disabled={!date || !time || !!busy} onClick={() => run('save', () => customerChangeDay(booking.id, date, time))}
              className="flex-1 min-h-[44px] rounded-xl bg-[#2E7D46] text-white font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50">
              {busy === 'save' && <Loader2 size={16} className="animate-spin" />} Move it
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
