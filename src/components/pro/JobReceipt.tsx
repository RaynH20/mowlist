import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { hydrateAddons } from '../../lib/addons'
import { yardSizeLabel } from '../../lib/labels'
import { areasSummary } from '../../lib/yardAreas'
import { parseLocalDate } from '../../lib/dates'
import { salesTaxOf, withSalesTax } from '../../lib/salesTax'

const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`
const FREQ: Record<string, string> = { weekly: 'Weekly', biweekly: 'Every 2 weeks', one_time: 'One-time' }

function fmtDay(d: string | null | undefined) {
  if (!d) return '—'
  try {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? parseLocalDate(d) : new Date(d)
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
  } catch {
    return d
  }
}

/** Job number shown to pros, customers and support: first 8 characters of the id. */
export function jobNumber(id: string) {
  return `#${String(id).slice(0, 8).toUpperCase()}`
}

/**
 * Pro-side receipt for a finished job: job number, what was done, the
 * customer's notes, and a line-by-line breakdown of what the customer paid
 * and what the pro got (add-ons, overgrown surcharge, MowList fee, tip).
 */
export default function JobReceipt({ job }: { job: any }) {
  const [tip, setTip] = useState<number>(0)

  useEffect(() => {
    let cancelled = false
    supabase.from('tips').select('amount').eq('booking_id', job.id).eq('status', 'succeeded').maybeSingle()
      .then(({ data }) => { if (!cancelled && data) setTip(Number(data.amount) || 0) })
    return () => { cancelled = true }
  }, [job.id])

  const addons = hydrateAddons(job.selected_addons)
  const addonTotal = addons.reduce((n, a) => n + Number(a.price || 0), 0)
  const listPrice = Number(job.estimated_price || 0)
  const surcharge = Number(job.surcharge_amount || 0)
  // PA sales tax: MowList collects it and pays it to the state. It's not part
  // of the pro's pay or MowList's fee.
  const taxRate = Number(job.sales_tax_rate || 0)
  // A friend's code / MowBucks discount is paid by MowList, not the pro.
  const discount = Math.min(Math.max(0, Number(job.discount_amount || 0)), Math.max(0, listPrice + surcharge - 1))
  const charged = job.final_price != null ? Number(job.final_price) : withSalesTax(listPrice + surcharge - discount, taxRate)
  const tax = Number(job.sales_tax_amount || 0) > 0
    ? Number(job.sales_tax_amount)
    : job.final_price != null ? Math.round((charged - charged / (1 + taxRate)) * 100) / 100 : salesTaxOf(listPrice + surcharge - discount, taxRate)
  // The job's price for the pro: what the customer paid before tax, plus the discount MowList covered.
  const preTax = Math.round((charged - tax + discount) * 100) / 100
  const mow = Math.max(0, listPrice - addonTotal)
  const payout = Number(job.provider_payout_amount || 0)
  const fee = Math.max(0, preTax - payout)
  const feePct = preTax > 0 ? Math.round((fee / preTax) * 100) : 0
  const areas = areasSummary(job.yard_areas)
  const notes = typeof job.notes === 'string' ? job.notes.trim() : ''

  const Row = ({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) => (
    <div className={`flex justify-between gap-3 py-1 ${strong ? 'font-semibold text-slate-900' : muted ? 'text-slate-500' : 'text-slate-700'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )

  return (
    <div className="rounded-xl bg-white border border-slate-200 p-4 text-sm space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">Job number</p>
          <p className="font-semibold text-slate-900 tracking-wide">{jobNumber(job.id)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-slate-500">Mowed</p>
          <p className="font-medium text-slate-900">{fmtDay(job.scheduled_date)}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="text-xs text-slate-500">Yard</p>
          <p className="font-medium text-slate-900">{yardSizeLabel(job.yard_size_category)}{areas ? ` · ${areas}` : ''}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Plan</p>
          <p className="font-medium text-slate-900">{FREQ[job.service_frequency] || 'One-time'}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Customer approved</p>
          <p className="font-medium text-slate-900">{fmtDay(job.customer_approved_at || job.payment_captured_at)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-500">Sent to your Stripe</p>
          <p className="font-medium text-slate-900">{job.provider_paid_at ? fmtDay(job.provider_paid_at) : 'Pending'}</p>
        </div>
      </div>

      {notes && (
        <div>
          <p className="text-xs text-slate-500 mb-1">Customer's notes</p>
          <p className="whitespace-pre-wrap text-slate-700 bg-slate-50 rounded-lg p-2">{notes}</p>
        </div>
      )}

      <div>
        <p className="text-xs text-slate-500 mb-1">What the customer paid</p>
        <div className="divide-y divide-slate-100">
          <Row label={`Lawn mowing (${yardSizeLabel(job.yard_size_category)})`} value={money(mow)} />
          {addons.map((a) => <Row key={a.id} label={a.name} value={money(Number(a.price || 0))} />)}
          {surcharge > 0 && <Row label={'Overgrown grass (over 9")'} value={money(surcharge)} />}
          {discount > 0 && <Row label="Discount (paid by MowList, not you)" value={`−${money(discount)}`} muted />}
          {tax > 0 && <Row label="PA sales tax (MowList pays it to the state)" value={money(tax)} muted />}
          <Row label="Customer total" value={money(charged)} strong />
        </div>
      </div>

      <div>
        <p className="text-xs text-slate-500 mb-1">What you got</p>
        <div className="divide-y divide-slate-100">
          <Row label={tax > 0 || discount > 0 ? 'Job price (before tax and discount)' : 'Customer total'} value={money(preTax)} />
          <Row label={`MowList fee (${feePct}%)`} value={`−${money(fee)}`} muted />
          <Row label="Your payout" value={money(payout)} strong />
          {tip > 0 && <Row label="Tip (100% yours)" value={`+${money(tip)}`} />}
          {tip > 0 && <Row label="Total to you" value={money(payout + tip)} strong />}
        </div>
      </div>

      <p className="text-xs text-slate-500">
        No taxes are taken out. As an independent business, you report this income yourself. Card processing fees are paid by MowList.
      </p>
    </div>
  )
}
