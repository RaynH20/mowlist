import { useEffect, useState } from 'react'
import GateCodeTip from './GateCodeTip'
import { Heart, Shuffle, Ban, Loader2, Undo2 } from 'lucide-react'
import { setProChoice, getMyProChoices, type ProChoice } from '../lib/plans'
import { reportError } from '../lib/errorReporting'

interface ProChoiceSectionProps {
  providerId: string
  proName: string
  /** The customer gave a gate code on this job: suggest changing it after switching pros. */
  hadGateCode?: boolean
}

/**
 * After a finished job: what should happen with this pro next time?
 *   Keep this pro · Try someone new for the next visit only · Don't send this pro again
 */
export default function ProChoiceSection({ providerId, proName, hadGateCode = false }: ProChoiceSectionProps) {
  const [current, setCurrent] = useState<'keep' | 'skip_next' | 'blocked' | null>(null)
  const [busy, setBusy] = useState<ProChoice | null>(null)
  const [confirmBlock, setConfirmBlock] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [available, setAvailable] = useState(true)

  useEffect(() => {
    getMyProChoices()
      .then((m) => setCurrent(m[providerId] ?? null))
      .catch(() => setAvailable(false))
  }, [providerId])

  const act = async (action: ProChoice) => {
    setBusy(action)
    setError(null)
    const { error } = await setProChoice(providerId, action)
    setBusy(null)
    setConfirmBlock(false)
    if (error) {
      if (/set_pro_choice|PGRST202/i.test(error.message || '')) { setAvailable(false); return }
      setError('Could not save. Please try again.')
      reportError(error, 'set_pro_choice', { provider_id: providerId, action })
      return
    }
    setCurrent(action === 'block' ? 'blocked' : action === 'unblock' ? null : action)
  }

  if (!available) return null
  const first = proName || 'this pro'

  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-semibold text-slate-900">Next time</p>

      {current === 'blocked' ? (
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-xs text-slate-600">We won't send {first} to you again.</p>
          <button onClick={() => act('unblock')} disabled={busy !== null}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1">
            {busy === 'unblock' ? <Loader2 size={12} className="animate-spin" /> : <Undo2 size={12} />} Undo
          </button>
        </div>
      ) : confirmBlock ? (
        <div className="mt-2">
          <p className="text-xs text-slate-600">
            {first} won't be sent to any of your future jobs. They aren't told why.
          </p>
          <div className="flex gap-2 mt-2">
            <button onClick={() => setConfirmBlock(false)} disabled={busy !== null}
              className="flex-1 bg-white border border-slate-200 text-slate-700 py-3 rounded-lg text-sm font-semibold">
              Never mind
            </button>
            <button onClick={() => act('block')} disabled={busy !== null}
              className="flex-1 bg-slate-900 text-white py-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-1">
              {busy === 'block' ? <Loader2 size={12} className="animate-spin" /> : <Ban size={12} />} Don't send again
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 mt-2">
          <button onClick={() => act('keep')} disabled={busy !== null}
            className={`p-2.5 border rounded-lg text-left text-sm flex items-center gap-2 ${
              current === 'keep' ? 'border-[#2E7D46] bg-green-50/50' : 'border-slate-200'
            }`}>
            {busy === 'keep' ? <Loader2 size={14} className="animate-spin" /> : <Heart size={14} className="text-[#1F5135]" />}
            <span><span className="font-semibold">Keep {first}</span><span className="text-slate-500 text-xs block">Make them your regular pro</span></span>
          </button>
          <button onClick={() => act('skip_next')} disabled={busy !== null}
            className={`p-2.5 border rounded-lg text-left text-sm flex items-center gap-2 ${
              current === 'skip_next' ? 'border-[#2E7D46] bg-green-50/50' : 'border-slate-200'
            }`}>
            {busy === 'skip_next' ? <Loader2 size={14} className="animate-spin" /> : <Shuffle size={14} className="text-blue-600" />}
            <span>
              <span className="font-semibold">Try someone new for the next visit only</span>
              <span className="text-slate-500 text-xs block">
                {current === 'skip_next' ? `Done. Your next visit goes to whoever is fastest, other than ${proName || 'this pro'}. If nobody else can take it, ${proName || 'this pro'} may still be sent. After that, your plan goes back to normal.` : 'Whoever is fastest gets your next visit. No complaint needed.'}
              </span>
            </span>
          </button>
          <button onClick={() => setConfirmBlock(true)} disabled={busy !== null}
            className="p-2.5 border border-slate-200 rounded-lg text-left text-sm flex items-center gap-2">
            <Ban size={14} className="text-red-600" />
            <span><span className="font-semibold">Don't send {first} again</span></span>
          </button>
        </div>
      )}
      {hadGateCode && (current === 'skip_next' || current === 'blocked') && (
        <GateCodeTip text={`${first === 'this pro' ? 'This pro' : first} had your gate code. If you’d like, you can change it before your next visit.`} />
      )}
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
    </div>
  )
}
