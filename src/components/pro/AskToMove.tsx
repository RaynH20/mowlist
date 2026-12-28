import { useState } from 'react'
import { CalendarClock, Loader2 } from 'lucide-react'
import DayTimePicker from '../DayTimePicker'
import { MOVE_REASONS, PRO_CAN_ASK, dayInSentence, proRequestMove, proWithdrawMove } from '../../lib/changeDay'

// Pro: "Ask to move" a job (weather, equipment, sick). The customer accepts
// the new day or keeps theirs (then the job goes to other pros).
export default function AskToMove({ job, onUpdate }: { job: any; onUpdate?: () => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  if (!PRO_CAN_ASK.includes(String(job.booking_status))) return null
  const pending = sent || job.move_request_status === 'pending'

  const refresh = () => { if (onUpdate) onUpdate(); else window.location.reload() }

  if (pending) {
    return (
      <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm">
        <p className="font-semibold text-slate-900 flex items-center gap-1.5"><CalendarClock size={15} className="text-orange-600" /> Waiting for the customer</p>
        <p className="text-slate-700 mt-0.5">
          You asked to move this to {job.move_request_date ? dayInSentence(job.move_request_date) : dayInSentence(date)}{(job.move_request_time || time) ? ` at ${job.move_request_time || time}` : ''}. Until they answer, it stays on {dayInSentence(job.scheduled_date)}.
        </p>
        {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
        <button type="button" disabled={busy} onClick={async () => {
          setBusy(true); setError('')
          const r = await proWithdrawMove(job.id)
          setBusy(false)
          if (r.error) { setError(r.error); return }
          setSent(false); refresh()
        }} className="mt-2 text-sm font-medium text-slate-700 underline min-h-[36px]">Take the request back</button>
      </div>
    )
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full text-sm text-slate-600 hover:text-slate-900 py-2 font-medium inline-flex items-center justify-center gap-1.5">
        <CalendarClock size={15} /> Rain or a problem? Ask to move
      </button>
    )
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
      <p className="text-sm font-semibold text-slate-900">Ask the customer to move this job</p>
      <div className="flex flex-wrap gap-2">
        {MOVE_REASONS.map((r) => (
          <button key={r.id} type="button" onClick={() => setReason(r.id)}
            className={`px-3 min-h-[40px] rounded-full border text-sm font-medium ${reason === r.id ? 'border-[#2563EB] bg-blue-50 text-[#1E40AF]' : 'border-slate-200 bg-white text-slate-700'}`}>
            {r.label}
          </button>
        ))}
      </div>
      <DayTimePicker days={8} date={date} time={time} onDate={setDate} onTime={setTime} />
      <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="Note for the customer (optional)"
        className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 text-sm bg-white" />
      <p className="text-xs text-slate-500">If they keep their day, the job goes to other pros. No strike.</p>
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="flex-1 bg-white border border-slate-200 text-slate-700 py-2 rounded-lg text-sm font-semibold">Cancel</button>
        <button type="button" disabled={!reason || !date || !time || busy} onClick={async () => {
          setBusy(true); setError('')
          const r = await proRequestMove(job.id, date, time, reason, note)
          setBusy(false)
          if (r.error) { setError(r.error); return }
          setSent(true); setOpen(false); refresh()
        }} className="flex-1 bg-[#2563EB] text-white py-2 rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50">
          {busy && <Loader2 size={14} className="animate-spin" />} Send request
        </button>
      </div>
    </div>
  )
}
