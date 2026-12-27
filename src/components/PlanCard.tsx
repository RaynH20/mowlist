import { useEffect, useState } from 'react'
import GateCodeTip from './GateCodeTip'
import { Repeat, Loader2, Check, XCircle, ChevronDown } from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  PRO_PREFERENCES, setPlanPreference, cancelServicePlan, frequencyLabel,
  type ServicePlan, type ProPreference,
} from '../lib/plans'
import { parseLocalDate } from '../lib/dates'
import { reportError } from '../lib/errorReporting'

interface PlanCardProps {
  plan: ServicePlan
  onChanged?: () => void
  /** Show as one tappable summary row; the choices and "Stop plan" open on tap. */
  collapsible?: boolean
  /** Short street for the summary row, e.g. "1 Public Square". */
  addressLabel?: string | null
}

/** A customer's weekly / every-2-weeks plan: next visit, who mows, cancel. */
export default function PlanCard({ plan, onChanged, collapsible = false, addressLabel }: PlanCardProps) {
  const [open, setOpen] = useState(!collapsible)
  const [preference, setPreference] = useState<ProPreference>(plan.pro_preference)
  const [regularName, setRegularName] = useState<string | null>(null)
  const [saving, setSaving] = useState<ProPreference | null>(null)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!plan.preferred_provider_id) { setRegularName(null); return }
    supabase
      .from('provider_profiles')
      .select('display_name')
      .eq('id', plan.preferred_provider_id)
      .maybeSingle()
      .then(({ data }) => setRegularName((data as any)?.display_name || null))
  }, [plan.preferred_provider_id])

  const choose = async (p: ProPreference) => {
    if (p === preference) return
    setSaving(p)
    setError(null)
    const { error } = await setPlanPreference(plan.id, p)
    setSaving(null)
    if (error) {
      setError('Could not save. Please try again.')
      reportError(error, 'set_plan_preference', { plan_id: plan.id })
      return
    }
    setPreference(p)
    onChanged?.()
  }

  const handleCancel = async () => {
    setCancelling(true)
    setError(null)
    const { error } = await cancelServicePlan(plan.id)
    setCancelling(false)
    if (error) {
      setError('Could not cancel the plan. Please try again.')
      reportError(error, 'cancel_service_plan', { plan_id: plan.id })
      return
    }
    setConfirmCancel(false)
    onChanged?.()
  }

  const next = parseLocalDate(plan.next_visit_date)
  const nextLabel = next
    ? next.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    : '—'

  const prefLabel = PRO_PREFERENCES.find((p) => p.id === preference)?.label || ''
  const summary = [frequencyLabel(plan.frequency), addressLabel || null].filter(Boolean).join(' · ')

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      {collapsible ? (
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="w-full flex items-center gap-3 text-left min-h-[44px] -my-1"
        >
          <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
            <Repeat size={18} className="text-[#16A34A]" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900">{summary}</p>
            <p className="text-xs text-slate-600">
              {prefLabel} · Next visit <span className="font-medium text-slate-800">{nextLabel}</span>
            </p>
          </div>
          <ChevronDown size={18} className={`text-slate-400 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : (
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center flex-shrink-0">
          <Repeat size={18} className="text-[#16A34A]" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-slate-900">Your plan · {frequencyLabel(plan.frequency)}</p>
          <p className="text-sm text-slate-600">
            Next visit set up for <span className="font-medium text-slate-800">{nextLabel}</span>
            {preference === 'keep' && (
              <> · {regularName ? <>with <span className="font-medium text-slate-800">{regularName}</span></> : 'your first pro becomes your regular'}</>
            )}
          </p>
        </div>
      </div>
      )}

      {open && (<>
      <p className="text-xs font-semibold text-slate-500 mt-4 mb-2">Who mows each visit?</p>
      <div className="grid grid-cols-1 gap-2">
        {PRO_PREFERENCES.map((p) => (
          <button
            key={p.id}
            onClick={() => choose(p.id)}
            disabled={saving !== null}
            className={`p-3 border text-left rounded-xl transition-all flex justify-between items-start gap-2 ${
              preference === p.id ? 'border-[#22C55E] bg-green-50/50' : 'border-slate-200'
            }`}
          >
            <div>
              <div className="font-semibold text-slate-800 text-sm">{p.label}</div>
              <div className="text-slate-500 text-xs mt-0.5">{p.description}</div>
            </div>
            {saving === p.id
              ? <Loader2 size={14} className="animate-spin text-slate-400 mt-0.5" />
              : preference === p.id && <Check size={14} className="text-[#22C55E] flex-shrink-0 mt-0.5" />}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-500 mt-2">
        Each visit is set up 2 days ahead and your saved card is held, not charged, until you approve the work.
      </p>

      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}

      <div className="mt-3 pt-3 border-t border-slate-100">
        {confirmCancel ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-900">Stop your plan?</p>
            <p className="text-xs text-slate-600 mt-1">
              No more visits will be set up. A visit that's already on your list stays there; cancel it free from the visit itself.
            </p>
            <GateCodeTip text="If you gave your pro a gate code, you may want to change it after your last visit." />
            <div className="flex gap-2 mt-3">
              <button
                onClick={() => setConfirmCancel(false)}
                disabled={cancelling}
                className="flex-1 bg-white border border-slate-200 text-slate-700 py-3 rounded-lg text-sm font-semibold"
              >
                Keep plan
              </button>
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="flex-1 bg-red-600 hover:bg-red-700 text-white py-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {cancelling ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                Yes, stop it
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setConfirmCancel(true)}
            className="text-sm text-red-600 hover:text-red-700 font-medium inline-flex items-center gap-1.5 min-h-[44px]"
          >
            <XCircle size={14} /> Stop plan
          </button>
        )}
      </div>
      </>)}
    </div>
  )
}
