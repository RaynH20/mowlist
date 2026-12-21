import { useState, useEffect } from 'react'
import { Loader2, ShieldCheck, MapPin, X, CheckCircle2, Megaphone } from 'lucide-react'

export type RadarPhase = 'searching' | 'matched' | 'posted'

interface RadarMatchingProps {
  /** searching = offers going out to standby pros; matched = a pro accepted; posted = no standby pro took it, job is on the Job Board */
  phase: RadarPhase
  proName?: string | null
  cancelling?: boolean
  onCancel: () => void
  /** Close the overlay (after matched / posted). */
  onContinue: () => void
}

const SEARCH_MESSAGES = [
  'Finding your pro…',
  'Checking standby pros near you…',
  'Sending your job to the closest pro…',
  'Waiting for them to accept…',
]

/**
 * Full-screen "radar" shown on the booking pending page while MowList offers
 * the job to nearby standby pros. Purely visual — the page watches the
 * booking status (set by the database) and tells this which phase to show.
 */
export function RadarMatching({ phase, proName, cancelling, onCancel, onContinue }: RadarMatchingProps) {
  const [messageIndex, setMessageIndex] = useState(0)
  const [dots, setDots] = useState<{ id: number; top: string; left: string; delay: string }[]>([])

  // Decorative "pro" dots on the radar
  useEffect(() => {
    setDots(
      Array.from({ length: 4 }).map((_, i) => ({
        id: i,
        top: `${Math.floor(Math.random() * 60) + 20}%`,
        left: `${Math.floor(Math.random() * 60) + 20}%`,
        delay: `${i * 1.5}s`,
      }))
    )
  }, [])

  // Rotate the status line while searching
  useEffect(() => {
    if (phase !== 'searching') return
    const t = setInterval(() => setMessageIndex((i) => (i + 1) % SEARCH_MESSAGES.length), 4000)
    return () => clearInterval(t)
  }, [phase])

  return (
    <div className="fixed inset-0 bg-slate-900/95 backdrop-blur-md z-50 flex flex-col items-center justify-center p-4 text-white">
      <div className="max-w-md w-full text-center flex flex-col items-center">

        {phase === 'searching' && (
          <>
            {/* Radar Scanner Visual */}
            <div className="relative w-64 h-64 mb-8 flex items-center justify-center">
              <div className="absolute w-4 h-4 bg-emerald-500 rounded-full z-20 shadow-[0_0_15px_#10b981] animate-pulse">
                <MapPin className="w-4 h-4 text-white absolute -top-1 -left-1 scale-75" />
              </div>
              <div className="absolute inset-0 border border-emerald-500/10 rounded-full" />
              <div className="absolute w-[80%] h-[80%] border border-emerald-500/20 rounded-full" />
              <div className="absolute w-[60%] h-[60%] border border-emerald-500/30 rounded-full" />
              <div className="absolute w-[40%] h-[40%] border border-emerald-500/40 rounded-full" />
              <div className="absolute inset-0 rounded-full border border-emerald-500/30 overflow-hidden">
                <div className="absolute w-1/2 h-1/2 bg-gradient-to-tr from-emerald-500/0 to-emerald-400/20 origin-bottom-right bottom-1/2 right-1/2 animate-[spin_4s_linear_infinite]" />
              </div>
              <div className="absolute w-20 h-20 border-2 border-emerald-500 rounded-full animate-[ping_2s_cubic-bezier(0,0,0.2,1)_infinite]" />
              <div className="absolute w-40 h-40 border-2 border-emerald-500/60 rounded-full animate-[ping_2.5s_cubic-bezier(0,0,0.2,1)_infinite]" />
              {dots.map((dot) => (
                <div
                  key={dot.id}
                  style={{ top: dot.top, left: dot.left, animationDelay: dot.delay }}
                  className="absolute w-3 h-3 bg-emerald-400 rounded-full opacity-0 shadow-[0_0_10px_#34d399] animate-[pulse_3s_ease-in-out_infinite]"
                />
              ))}
            </div>

            <div className="space-y-4 mb-8">
              <div className="flex items-center justify-center gap-2">
                <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
                <span className="text-emerald-400 text-lg font-semibold tracking-wider uppercase">
                  Mow Radar Active
                </span>
              </div>
              <h3 className="text-xl font-bold tracking-tight max-w-xs mx-auto">
                {SEARCH_MESSAGES[messageIndex]}
              </h3>
              <p className="text-slate-400 text-sm">This usually takes a minute or two.</p>
            </div>

            <div className="flex items-center gap-2 mb-8 text-xs text-slate-400 border border-slate-800 bg-slate-950/40 px-4 py-2.5 rounded-xl max-w-sm shadow-sm">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>You won’t be charged until a pro accepts and you confirm.</span>
            </div>

            <button
              onClick={onCancel}
              disabled={cancelling}
              className="flex items-center gap-2 px-6 py-2.5 bg-slate-800 hover:bg-rose-950/40 hover:border-rose-900/50 border border-slate-700 text-slate-300 hover:text-rose-400 rounded-xl transition duration-200 disabled:opacity-50 text-sm font-semibold"
            >
              {cancelling ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
              Cancel request
            </button>
          </>
        )}

        {phase === 'matched' && (
          <div className="bg-slate-800/80 p-6 rounded-2xl border border-emerald-700/50 max-w-sm text-center flex flex-col items-center">
            <CheckCircle2 className="w-16 h-16 text-emerald-400 mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">Pro found!</h2>
            <p className="text-slate-300 text-sm leading-relaxed mb-6">
              {proName ? <><span className="font-semibold text-white">{proName}</span> accepted your job.</> : 'A local pro accepted your job.'}
            </p>
            <button
              onClick={onContinue}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl transition duration-200"
            >
              Continue
            </button>
          </div>
        )}

        {phase === 'posted' && (
          <div className="bg-slate-800/80 p-6 rounded-2xl border border-slate-700/50 max-w-sm text-center flex flex-col items-center">
            <Megaphone className="w-14 h-14 text-amber-400 mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">Your job is posted</h2>
            <p className="text-slate-300 text-sm leading-relaxed mb-6">
              We've posted your job to local pros — you'll be notified when one claims it.
            </p>
            <button
              onClick={onContinue}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl transition duration-200"
            >
              Got it
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
