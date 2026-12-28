import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Loader2, AlertCircle, Scissors, ChevronDown, Plus, CalendarDays, Repeat, History } from 'lucide-react'
import { useAuth } from '../../lib/auth-context'
import { getCustomerDashboardBookings, type CustomerBookingDetails } from '../../lib/customerDashboard'
import CustomerJobCard from '../../components/CustomerJobCard'
import PlanCard from '../../components/PlanCard'
import StageLegend from '../../components/StageLegend'
import { useLiveRefresh } from '../../lib/useLiveBooking'
import { getMyPlans, type ServicePlan } from '../../lib/plans'
import { jobStage } from '../../lib/jobStages'

// Use Record lookups instead of string comparisons to avoid TypeScript's strict
// literal-type comparison warnings (TS2367) on union types.
const TERMINAL_STATUSES: Record<string, boolean> = {
  cancelled: true,
  refunded: true,
  completed: true,
}

/** Still waiting on a pro, or a pro has it but hasn't started. These can go stale. */
const EXPIRABLE_STATUSES: Record<string, boolean> = {
  requested: true,
  pushed_to_radar: true,
  matching_pending: true,
  searching_failed: true,
  booked: true,
  provider_assigned: true,
}

/** A visit with no date yet still counts as "coming up" for this long. */
const TBD_GRACE_MS = 14 * 24 * 60 * 60 * 1000
const HISTORY_PAGE = 10

/** Today's date in Wilkes-Barre, as YYYY-MM-DD. */
function todayInWilkesBarre(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
}

function isTerminal(b: CustomerBookingDetails): boolean {
  return !!TERMINAL_STATUSES[b.booking_status]
}

function createdRecently(b: CustomerBookingDetails): boolean {
  const created = (b as any).created_at ? new Date((b as any).created_at).getTime() : 0
  return Date.now() - created <= TBD_GRACE_MS
}

/**
 * An old open visit that never happened: its date has passed (or it never got
 * a date and is over 2 weeks old). Display only — the database isn't changed.
 * Nobody was charged: the card is only charged after the customer approves.
 */
function isExpired(b: CustomerBookingDetails, today: string): boolean {
  if (!EXPIRABLE_STATUSES[b.booking_status]) return false
  return b.scheduled_date ? b.scheduled_date < today : !createdRecently(b)
}

function needsCustomer(b: CustomerBookingDetails, today: string): boolean {
  if (b.booking_status === 'pending_review' || b.booking_status === 'disputed') return true
  // The pro asked to move the day (migration 52), or says the yard is bigger.
  if ((b as any).move_request_status === 'pending' || (b as any).size_flag_status === 'pending') return true
  return b.payment_status === 'failed' && !isTerminal(b) && !isExpired(b, today)
}

function shortStreet(street: string | null | undefined): string | null {
  return street ? street.split(',')[0].trim() : null
}

function JobLink({ booking, expired = false, showCharge = false }: {
  booking: CustomerBookingDetails
  expired?: boolean
  showCharge?: boolean
}) {
  return (
    <Link to={`/job/${booking.id}`} className="block">
      <CustomerJobCard
        booking={booking}
        address={booking.address}
        expanded={false}
        onToggle={() => {}}
        asLink
        expired={expired}
        showCharge={showCharge}
      />
    </Link>
  )
}

function SectionTitle({ icon, title, count, countClass }: {
  icon: React.ReactNode
  title: string
  count?: number
  countClass?: string
}) {
  return (
    <div className="flex items-center gap-2">
      {icon}
      <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
      {count !== undefined && (
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${countClass || 'bg-slate-100 text-slate-600'}`}>
          {count}
        </span>
      )}
    </div>
  )
}

export default function MyServices() {
  const { user } = useAuth()
  const [bookings, setBookings] = useState<CustomerBookingDetails[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [historyAll, setHistoryAll] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [plans, setPlans] = useState<ServicePlan[]>([])

  useEffect(() => {
    if (!user) return
    let cancelled = false
    const fetch = async () => {
      // Spinner only on the first load; live refreshes update quietly.
      if (reloadKey === 0) setLoading(true)
      setError(null)
      try {
        const [bookingsRes, plansRes] = await Promise.all([
          getCustomerDashboardBookings(user.id),
          getMyPlans().catch(() => ({ data: [] as ServicePlan[], error: null })),
        ])
        if (cancelled) return
        // Plans table missing (migration 33 not run) just means no plan cards.
        setPlans(plansRes.error ? [] : plansRes.data)
        if (bookingsRes.error) setError(bookingsRes.error.message)
        else setBookings(bookingsRes.data || [])
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load services')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetch()
    return () => { cancelled = true }
  }, [user, reloadKey])

  // Live: re-load when any of this customer's bookings change.
  useLiveRefresh('bookings', user ? `customer_id=eq.${user.id}` : null, () => setReloadKey((k) => k + 1))

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="animate-spin text-[#2E7D46]" size={32} />
      </div>
    )
  }

  if (error) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-start gap-3">
        <AlertCircle className="text-red-500 flex-shrink-0 mt-0.5" size={20} />
        <p className="text-red-700 text-sm">{error}</p>
      </div>
    )
  }

  const today = todayInWilkesBarre()

  // ---- Sort every visit into exactly one section ----
  const needsYou: CustomerBookingDetails[] = []
  const comingUp: CustomerBookingDetails[] = []
  const history: CustomerBookingDetails[] = []
  const expiredIds = new Set<string>()
  for (const b of bookings) {
    if (needsCustomer(b, today)) needsYou.push(b)
    else if (isTerminal(b)) history.push(b)
    else if (isExpired(b, today)) { history.push(b); expiredIds.add(b.id) }
    else comingUp.push(b)
  }

  // Coming up: happening now first, then soonest date, then "date to be set".
  const rank = (b: CustomerBookingDetails) =>
    jobStage(b as any) === 'happening' ? 0 : b.scheduled_date ? 1 : 2
  comingUp.sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    if (a.scheduled_date && b.scheduled_date) return a.scheduled_date.localeCompare(b.scheduled_date)
    return String((b as any).created_at || '').localeCompare(String((a as any).created_at || ''))
  })
  const happeningNow = comingUp.filter((b) => rank(b) === 0)
  const laterOn = comingUp.filter((b) => rank(b) !== 0)

  // History: newest first.
  const historyKey = (b: CustomerBookingDetails) =>
    b.scheduled_date || String((b as any).created_at || '').slice(0, 10)
  history.sort((a, b) => historyKey(b).localeCompare(historyKey(a)))
  const historyShown = historyAll ? history : history.slice(0, HISTORY_PAGE)

  const activePlans = plans.filter((p) => p.status === 'active')
  const streetByAddressId = new Map<string, string | null>()
  for (const b of bookings) {
    if (b.address && !streetByAddressId.has((b as any).address_id)) {
      streetByAddressId.set((b as any).address_id, shortStreet(b.address.street_1))
    }
  }

  const isEmpty = bookings.length === 0 && activePlans.length === 0
  const hasReview = needsYou.some((b) => b.booking_status === 'pending_review')
  const hasCardIssue = needsYou.some((b) => b.payment_status === 'failed')

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <h1 className="text-2xl font-bold text-slate-900">My Mows</h1>
        <Link
          to="/book"
          className="inline-flex items-center gap-1.5 bg-[#2E7D46] hover:bg-[#1F5135] text-white px-4 min-h-[44px] rounded-lg text-sm font-semibold transition-colors flex-shrink-0"
        >
          <Plus size={16} />
          Book a mow
        </Link>
      </div>
      <p className="text-sm text-slate-500 mb-3">Tap any mow to see it live.</p>
      <StageLegend />
      <div className="mb-6" />

      {isEmpty ? (
        <div className="bg-white rounded-xl shadow-sm p-8 text-center">
          <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Scissors className="text-slate-400" size={32} />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mb-2">No mows yet</h2>
          <p className="text-slate-600 mb-6">Pick your yard size and a date. A local pro takes it from there.</p>
          <Link
            to="/book"
            className="inline-flex items-center gap-2 bg-[#2E7D46] text-white px-6 min-h-[44px] rounded-lg font-medium hover:bg-[#1F5135] transition-colors"
          >
            <Scissors size={18} />
            Book a mow
          </Link>
        </div>
      ) : (
        <>
          {/* ============ 1. NEEDS YOU (review, problem, card issue) ============ */}
          {needsYou.length > 0 && (
            <section className="mb-8 rounded-2xl border-2 border-orange-300 bg-orange-50 p-3">
              <SectionTitle
                icon={
                  <div className="w-7 h-7 bg-orange-500 rounded-full flex items-center justify-center">
                    <AlertCircle className="text-white" size={16} />
                  </div>
                }
                title="Needs you"
                count={needsYou.length}
                countClass="bg-orange-500 text-white"
              />
              <p className="text-sm text-orange-900 mt-1 mb-3">
                {hasReview && 'Check the photos, then approve to pay or report a problem. Payment releases automatically 24 hours after the pro marks a job done. '}
                {hasCardIssue && 'A card didn’t go through. Tap the visit to fix it.'}
                {!hasReview && !hasCardIssue && 'Tap a visit to see what’s happening.'}
              </p>
              <div className="space-y-3">
                {needsYou.map((b) => <JobLink key={b.id} booking={b} />)}
              </div>
            </section>
          )}

          {/* ============ 2. COMING UP (happening now first, then soonest) ============ */}
          <section className="mb-8">
            <div className="mb-3">
              <SectionTitle
                icon={<CalendarDays size={18} className="text-[#2E7D46]" />}
                title="Coming up"
                count={comingUp.length}
                countClass="bg-green-100 text-[#1F5135]"
              />
            </div>
            {comingUp.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 flex items-center justify-between gap-3">
                <p className="text-sm text-slate-600">Nothing coming up.</p>
                <Link to="/book" className="text-sm font-semibold text-[#1F5135] min-h-[44px] inline-flex items-center px-2">
                  Book a mow
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {happeningNow.length > 0 && (
                  <p className="flex items-center gap-2 text-xs font-semibold text-violet-800 uppercase tracking-wide">
                    <span className="relative flex w-2.5 h-2.5">
                      <span className="absolute inset-0 rounded-full bg-violet-500 animate-ping opacity-75" />
                      <span className="relative w-2.5 h-2.5 rounded-full bg-violet-600" />
                    </span>
                    Happening now
                  </p>
                )}
                {happeningNow.map((b) => <JobLink key={b.id} booking={b} />)}
                {happeningNow.length > 0 && laterOn.length > 0 && (
                  <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide pt-1">Next</p>
                )}
                {laterOn.map((b) => <JobLink key={b.id} booking={b} />)}
              </div>
            )}
          </section>

          {/* ============ 3. YOUR PLANS (one row each, tap to change) ============ */}
          {activePlans.length > 0 && (
            <section className="mb-8">
              <div className="mb-3">
                <SectionTitle
                  icon={<Repeat size={18} className="text-[#2E7D46]" />}
                  title={activePlans.length === 1 ? 'Your plan' : 'Your plans'}
                />
              </div>
              <div className="space-y-3">
                {activePlans.map((plan) => (
                  <PlanCard
                    key={plan.id}
                    plan={plan}
                    collapsible
                    addressLabel={streetByAddressId.get(plan.address_id) || null}
                    onChanged={() => setReloadKey((k) => k + 1)}
                  />
                ))}
              </div>
            </section>
          )}

          {/* ============ 4. HISTORY (done, cancelled, expired) ============ */}
          {history.length > 0 && (
            <section className="mb-8">
              <button
                onClick={() => setShowHistory((s) => !s)}
                aria-expanded={showHistory}
                className="w-full flex items-center justify-between gap-2 min-h-[44px] rounded-xl bg-white border border-slate-200 px-3 hover:border-slate-300 transition-colors"
              >
                <SectionTitle
                  icon={<History size={18} className="text-slate-500" />}
                  title="History"
                  count={history.length}
                />
                <span className="flex items-center gap-1 text-xs text-slate-500">
                  {showHistory ? 'Hide' : 'Show'}
                  <ChevronDown size={18} className={`text-slate-500 transition-transform ${showHistory ? 'rotate-180' : ''}`} />
                </span>
              </button>
              {showHistory && (
                <div className="space-y-3 mt-3">
                  {historyShown.map((b) => (
                    <JobLink key={b.id} booking={b} expired={expiredIds.has(b.id)} showCharge />
                  ))}
                  {history.length > HISTORY_PAGE && !historyAll && (
                    <button
                      onClick={() => setHistoryAll(true)}
                      className="w-full min-h-[44px] text-sm font-semibold text-slate-600 hover:text-slate-900"
                    >
                      Show all {history.length}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}
