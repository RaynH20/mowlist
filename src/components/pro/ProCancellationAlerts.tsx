import { useCallback, useEffect, useState } from 'react'
import { XCircle, DollarSign } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth-context'
import { useLiveRefresh } from '../../lib/useLiveBooking'
import { parseLocalDate } from '../../lib/dates'

export interface ProCancellation {
  id: string
  scheduled_date: string | null
  scheduled_time_window: string | null
  cancellation_fee: number | null
  cancelled_by: string | null
  cancelled_at: string | null
  customer_name: string
  where: string
}

const ACK_KEY = 'mowlist_pro_cancel_seen'

function seenIds(): string[] {
  try { return JSON.parse(localStorage.getItem(ACK_KEY) || '[]') } catch { return [] }
}
function markSeen(id: string) {
  try {
    const ids = seenIds().filter((x) => x !== id).slice(-50)
    ids.push(id)
    localStorage.setItem(ACK_KEY, JSON.stringify(ids))
  } catch { /* storage unavailable: popup may show again, that's fine */ }
}

/** This pro's jobs cancelled in the last 24 hours. */
export async function getRecentCancellations(providerProfileId: string): Promise<ProCancellation[]> {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { data } = await supabase
    .from('bookings')
    .select('id, customer_id, scheduled_date, scheduled_time_window, cancellation_fee, cancelled_by, cancelled_at, updated_at, address:addresses(street_1, city)')
    .eq('provider_id', providerProfileId)
    .eq('booking_status', 'cancelled')
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(10)
  const rows = (data as any[]) || []
  if (rows.length === 0) return []
  const ids = [...new Set(rows.map((r) => r.customer_id))]
  const { data: profiles } = await supabase
    .from('customer_profiles').select('user_id, first_name').in('user_id', ids)
  const names = new Map(((profiles as any[]) || []).map((p) => [p.user_id, p.first_name]))
  return rows.map((r) => ({
    id: r.id,
    scheduled_date: r.scheduled_date,
    scheduled_time_window: r.scheduled_time_window,
    cancellation_fee: r.cancellation_fee != null ? Number(r.cancellation_fee) : null,
    cancelled_by: r.cancelled_by ?? null,
    cancelled_at: r.cancelled_at ?? r.updated_at,
    customer_name: names.get(r.customer_id) || 'The customer',
    where: r.address ? `${r.address.street_1}, ${r.address.city}` : '',
  }))
}

export function cancellationHeadline(c: ProCancellation): string {
  const when = parseLocalDate(c.scheduled_date)?.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const who = c.cancelled_by === 'system' ? 'MowList' : c.customer_name
  return `${who} cancelled the ${when ? `${when} ` : ''}mow`
}

/**
 * Pops up on any pro page the moment one of the pro's jobs is cancelled
 * (live), and on the next visit for any cancellation they haven't seen.
 */
export function ProCancellationAlerts() {
  const { user } = useAuth()
  const [profileId, setProfileId] = useState<string | null>(null)
  const [queue, setQueue] = useState<ProCancellation[]>([])

  useEffect(() => {
    if (!user) return
    supabase.from('provider_profiles').select('id').eq('user_id', user.id).maybeSingle()
      .then(({ data }) => setProfileId((data as any)?.id ?? null))
  }, [user])

  const check = useCallback(async () => {
    if (!profileId) return
    const recent = await getRecentCancellations(profileId)
    const seen = new Set(seenIds())
    setQueue(recent.filter((c) => !seen.has(c.id)))
  }, [profileId])

  useEffect(() => { check() }, [check])
  useLiveRefresh('bookings', profileId ? `provider_id=eq.${profileId}` : null, check, 30_000)

  const current = queue[0]
  if (!current) return null
  const fee = current.cancellation_fee || 0

  const dismiss = () => {
    markSeen(current.id)
    setQueue((q) => q.slice(1))
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-xl">
        <div className="bg-slate-600 text-white px-5 py-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
          <XCircle size={16} /> Job cancelled
        </div>
        <div className="p-5">
          <p className="text-lg font-bold text-slate-900">{cancellationHeadline(current)}</p>
          {current.where && <p className="text-sm text-slate-600 mt-1">{current.where}</p>}
          {fee > 0 ? (
            <div className="mt-4 rounded-xl border-2 border-green-300 bg-green-50 p-3 flex items-start gap-2">
              <DollarSign size={18} className="text-green-700 mt-0.5" />
              <p className="text-sm text-green-900">
                They cancelled after you were on the way, so you get the <span className="font-bold">${fee.toFixed(2)} trip fee</span>.
              </p>
            </div>
          ) : (
            <p className="text-sm text-slate-600 mt-3">
              It was cancelled before you headed over, so there’s nothing to do. It’s off your schedule.
            </p>
          )}
          <button onClick={dismiss} className="mt-5 w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-xl font-bold">
            Got it
          </button>
        </div>
      </div>
    </div>
  )
}
