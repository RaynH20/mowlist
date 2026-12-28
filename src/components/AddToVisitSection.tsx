import { useState } from 'react'
import { Loader2, Plus, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { ADDON_CATALOG } from '../lib/addons'
import { CUSTOMER_CAN_CHANGE } from '../lib/changeDay'
import { customerTotal, withSalesTax } from '../lib/salesTax'

// "Add to this visit": add or remove bagging, hedge trimming or leaf cleanup
// on this one mow (add-to-visit edge function). On a plan, other visits stay
// as they are.
export default function AddToVisitSection({ booking, onDone }: { booking: any; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  if (!CUSTOMER_CAN_CHANGE.includes(String(booking.booking_status))) return null

  const current: any[] = Array.isArray(booking.selected_addons) ? booking.selected_addons : []
  const has = (id: string) => current.some((a) => a?.id === id)
  const taxRate = Number(booking.sales_tax_rate || 0)

  const change = async (id: string, action: 'add' | 'remove') => {
    setBusy(id); setError('')
    const { data, error: fnErr } = await supabase.functions.invoke('add-to-visit', { body: { booking_id: booking.id, addon_id: id, action } })
    let msg = (data as any)?.error
    if (!msg && fnErr) { try { msg = (await (fnErr as any).context?.json?.())?.error } catch { /* ignore */ } }
    setBusy(null)
    if (msg || fnErr) { setError(msg || "That didn't go through. Please try again."); return }
    onDone()
  }

  return (
    <div>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1F5135] min-h-[44px]">
          <Plus size={16} /> Add to this visit
        </button>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <p className="font-semibold text-slate-900">Extras for this mow</p>
            <button type="button" onClick={() => setOpen(false)} className="p-1 text-slate-500" aria-label="Close"><X size={18} /></button>
          </div>
          <p className="text-xs text-slate-500">Mowing, edging and blow-off are always included. {booking.plan_id ? 'Changes here are for this visit only.' : ''}</p>
          {ADDON_CATALOG.map((a) => {
            const on = has(a.id)
            return (
              <div key={a.id} className="flex items-center justify-between gap-3 py-2 border-t border-slate-100">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900">{a.icon} {a.name} <span className="text-slate-500 font-normal">+${a.price}</span></p>
                  <p className="text-xs text-slate-500">{a.description}</p>
                </div>
                <button type="button" disabled={!!busy} onClick={() => change(a.id, on ? 'remove' : 'add')}
                  className={`flex-shrink-0 min-h-[40px] min-w-[84px] rounded-lg text-sm font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-60 ${on ? 'border border-slate-300 text-slate-700' : 'bg-[#2E7D46] text-white'}`}>
                  {busy === a.id ? <Loader2 size={14} className="animate-spin" /> : on ? 'Remove' : 'Add'}
                </button>
              </div>
            )
          })}
          <p className="text-xs text-slate-500 pt-1">
            This mow is now ${customerTotal(Number(booking.estimated_price || 0), 0, Number(booking.discount_amount || 0), taxRate).total.toFixed(2)}{taxRate > 0 ? ' with tax' : ''}. You're still only charged after you approve the work.
          </p>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
