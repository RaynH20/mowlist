import { TIME_SLOTS, nextDays, dayLabel, slotOpen } from '../lib/changeDay'

// Day chips (scrolls sideways) + time chips. Used to move a mow.
export default function DayTimePicker({ days, date, time, onDate, onTime }: {
  days: number
  date: string
  time: string
  onDate: (d: string) => void
  onTime: (t: string) => void
}) {
  const list = nextDays(days).filter((d) => TIME_SLOTS.some((t) => slotOpen(t, d)))
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-medium text-slate-500 mb-1.5">Day</p>
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          {list.map((d) => (
            <button key={d} type="button" onClick={() => { onDate(d); if (time && !slotOpen(time, d)) onTime('') }}
              className={`flex-shrink-0 px-3 min-h-[40px] rounded-lg border text-sm font-medium ${date === d ? 'border-[#2E7D46] bg-green-50 text-[#1F5135]' : 'border-slate-200 text-slate-700 bg-white'}`}>
              {dayLabel(d)}
            </button>
          ))}
        </div>
      </div>
      {date && (
        <div>
          <p className="text-xs font-medium text-slate-500 mb-1.5">Time</p>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {TIME_SLOTS.map((t) => {
              const open = slotOpen(t, date)
              return (
                <button key={t} type="button" disabled={!open} onClick={() => onTime(t)}
                  className={`min-h-[40px] rounded-lg border text-sm font-medium disabled:opacity-40 ${time === t ? 'border-[#2E7D46] bg-green-50 text-[#1F5135]' : 'border-slate-200 text-slate-700 bg-white'}`}>
                  {t}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
