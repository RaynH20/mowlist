import { useState } from 'react'
import { AlertTriangle, Loader2, Check } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { OVERGROWN_HEIGHT_INCHES } from '../lib/addons'
import { reportError } from '../lib/errorReporting'

interface OvergrownFlagProps {
  bookingId: string
  /** Most the surcharge can be (customer agreed to it at booking) */
  surchargeMax: number
  /** Surcharge currently applied (0 if not flagged) */
  surchargeAmount: number
  /** Re-fetch the job after a change */
  onChanged?: () => void
  /** Told the new state after a successful add / remove */
  onFlagChange?: (flag: boolean) => void
}

/**
 * Pro-side control for the overgrown-lawn surcharge. The database only
 * accepts the flag while the pro is on site and after a before photo exists
 * (see pro_flag_overgrown in 2026-12-21_trust_features.sql), so this can't
 * be used to add a surprise charge.
 */
export default function OvergrownFlag({ bookingId, surchargeMax, surchargeAmount, onChanged, onFlagChange }: OvergrownFlagProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [applied, setApplied] = useState(surchargeAmount > 0)

  if (!surchargeMax || surchargeMax <= 0) return null

  const toggle = async (flag: boolean) => {
    setBusy(true)
    setError(null)
    const { error: rpcErr } = await supabase.rpc('pro_flag_overgrown', {
      p_booking_id: bookingId,
      p_flag: flag,
    })
    setBusy(false)
    if (rpcErr) {
      setError(rpcErr.message)
      reportError(rpcErr, 'overgrown_flag', { booking_id: bookingId, flag })
      return
    }
    setApplied(flag)
    onFlagChange?.(flag)
    onChanged?.()
  }

  if (applied) {
    return (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm">
        <div className="flex items-start gap-2">
          <Check size={16} className="text-amber-700 mt-0.5 flex-shrink-0" />
          <div className="flex-1">
            <p className="font-semibold text-amber-900">Overgrown surcharge added: +${surchargeMax.toFixed(2)}</p>
            <p className="text-xs text-amber-800 mt-0.5">The customer sees your before photo and can dispute it.</p>
          </div>
          <button
            onClick={() => toggle(false)}
            disabled={busy}
            className="text-xs font-semibold text-amber-800 underline disabled:opacity-50 min-h-[44px] min-w-[44px] px-2 -my-2 -mr-2"
          >
            {busy ? 'Removing…' : 'Remove'}
          </button>
        </div>
        {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <button
        onClick={() => toggle(true)}
        disabled={busy}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-sm py-2.5 disabled:opacity-50"
      >
        {busy ? <Loader2 size={16} className="animate-spin" /> : <AlertTriangle size={16} />}
        Grass over {OVERGROWN_HEIGHT_INCHES}"? Add +${surchargeMax.toFixed(0)} surcharge
      </button>
      <p className="text-[11px] text-slate-500 mt-1.5 text-center">
        Take your before photo first, with your boot or mower beside the tall grass so the height shows.
      </p>
      {error && <p className="text-xs text-red-600 mt-2 text-center">{error}</p>}
    </div>
  )
}
