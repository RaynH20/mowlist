import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft, Calendar, Clock, MapPin, Loader2, Check, XCircle, LifeBuoy, Shield, CreditCard, Repeat,
} from 'lucide-react'
import { useAuth } from '../lib/auth-context'
import { useLiveBooking } from '../lib/useLiveBooking'
import {
  jobStage, STAGE_STYLES, CUSTOMER_STEPS, customerStatusLine, type JobStage,
} from '../lib/jobStages'
import {
  pushBookingToRadar, expireStaleOffers, cancelMatching, isWaitingForPro, isMatching, isMissingFunctionError,
} from '../lib/matching'
import { cancelBooking, TRIP_FEE, CANCEL_WITH_FEE_STATUSES } from '../lib/stripeCustomer'
import ChangeDaySection from '../components/ChangeDaySection'
import AddToVisitSection from '../components/AddToVisitSection'
import { toast, Toaster } from 'sonner'
import { yardSizeLabel } from '../lib/labels'
import { parseLocalDate } from '../lib/dates'
import { reportError } from '../lib/errorReporting'
import ReviewAndApproveSection from '../components/ReviewAndApproveSection'
import DisputedWaitingSection from '../components/DisputedWaitingSection'
import RateYourProSection from '../components/RateYourProSection'
import ProChoiceSection from '../components/ProChoiceSection'
import TipYourProSection from '../components/TipYourProSection'
import YardSizeAnswer from '../components/YardSizeAnswer'
import GateCodeTip, { hadGateCode } from '../components/GateCodeTip'
import CustomerPhotoViewer from '../components/CustomerPhotoViewer'
import AddonBadges from '../components/AddonBadges'
import ErrorBoundary from '../components/ErrorBoundary'
import { customerTotal, withSalesTax } from '../lib/salesTax'

const STAGE_INDEX: Record<JobStage, number> = {
  finding: 0, scheduled: 1, happening: 2, review: 3, done: 4, problem: -1, cancelled: -1,
}

/**
 * The customer's one screen for a job, from "finding your pro" to "done".
 * Updates by itself (realtime + polling) — no refresh needed.
 */
export default function LiveJobPage() {
  const { bookingId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { booking, loading, error, reload } = useLiveBooking(bookingId)
  const pushTried = useRef(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  // A paid booking that's never been offered to pros yet: start matching.
  useEffect(() => {
    if (!booking || pushTried.current) return
    if (booking.booking_status !== 'requested' || booking.provider_id) return
    const ready = ['authorized', 'captured'].includes(booking.payment_status) || booking.hold_scheduled
    if (!ready) return
    pushTried.current = true
    pushBookingToRadar(booking.id).then(({ error }) => {
      if (error && !isMissingFunctionError(error)) console.warn('Could not start matching:', error.message)
      reload()
    })
  }, [booking, reload])

  // While a live 60-second offer is out, nudge the server to move on to the
  // next pro when one times out.
  useEffect(() => {
    if (!booking || !isMatching(booking.booking_status)) return
    const id = setInterval(() => { expireStaleOffers(booking.id).then(reload) }, 4000)
    return () => clearInterval(id)
  }, [booking?.booking_status, booking?.id, reload])

  if (loading) {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen flex items-center justify-center">
        <Loader2 className="animate-spin text-[#2E7D46]" size={32} />
      </div>
    )
  }
  if (error || !booking || (user && booking.customer_id !== user.id)) {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen px-4">
        <div className="max-w-md mx-auto bg-white rounded-xl border border-slate-200 p-6 text-center">
          <p className="font-semibold text-slate-900">{error || 'We couldn’t find this booking.'}</p>
          <Link to="/dashboard/services" className="inline-block mt-4 text-sm font-semibold text-[#1F5135]">
            Go to My Mows
          </Link>
        </div>
      </div>
    )
  }

  const stage = jobStage(booking)
  const style = STAGE_STYLES[stage]
  const line = customerStatusLine(booking)
  const currentIdx = STAGE_INDEX[stage]
  const proName = booking.provider_name || 'your pro'
  const firstName = booking.provider_name || 'Your pro'
  const status = booking.booking_status
  const canCancelFree = isWaitingForPro(status) || ['booked', 'provider_assigned'].includes(status)
  const cancelHasFee = CANCEL_WITH_FEE_STATUSES.includes(status) && !!booking.provider_id
  const canCancel = canCancelFree || cancelHasFee
  const date = parseLocalDate(booking.scheduled_date)
  const dateLabel = date
    ? date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    : 'Earliest available'
  const price = Number(booking.final_price ?? customerTotal(Number(booking.estimated_price), Number(booking.surcharge_amount || 0), Number((booking as any).discount_amount || 0), booking.sales_tax_rate).total)
  const held = booking.payment_status === 'authorized'

  const handleCancel = async () => {
    setCancelling(true)
    setCancelError(null)
    try {
      let done = false
      if (isWaitingForPro(status) && !booking.payment_intent_id) {
        const { status: s, error } = await cancelMatching(booking.id)
        if (!error && s === 'cancelled') done = true
        else if (error && !isMissingFunctionError(error)) throw error
      }
      let fee = 0
      if (!done) {
        const res = await cancelBooking(booking.id, undefined, { acceptFee: cancelHasFee })
        fee = res.trip_fee || 0
      }
      setConfirmCancel(false)
      toast.success(fee > 0 ? `Cancelled. $${fee} trip fee charged to your card.` : 'Cancelled. You weren’t charged.', {
        description: booking.provider_id ? 'Your pro has been told.' : undefined,
      })
      reload()
    } catch (err: any) {
      setCancelError(err.message || 'Could not cancel. Please try again.')
      reportError(err, 'cancel_booking', { booking_id: booking.id })
    } finally {
      setCancelling(false)
    }
  }

  const helpHref = `mailto:contact@mowlist.com?subject=${encodeURIComponent(
    `Help with booking #${booking.id.slice(0, 8)}`
  )}&body=${encodeURIComponent('Tell us what happened:\n\n')}`

  return (
    <div className="pt-20 pb-16 bg-slate-50 min-h-screen">
      <Toaster position="top-center" richColors />
      <div className="max-w-md mx-auto px-4 space-y-4">
        <button
          onClick={() => navigate('/dashboard/services')}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 py-2 -my-2 hover:text-slate-900"
        >
          <ArrowLeft size={16} /> My Mows
        </button>

        {/* ===== Status banner: color says where the job is ===== */}
        <div className={`rounded-2xl border-2 ${style.border} ${style.soft} p-5`}>
          <div className="flex items-center gap-2">
            <span className={`relative flex h-3 w-3`}>
              {(stage === 'finding' || stage === 'happening' || stage === 'review') && (
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${style.dot} opacity-60`} />
              )}
              <span className={`relative inline-flex rounded-full h-3 w-3 ${style.dot}`} />
            </span>
            <span className={`text-xs font-bold uppercase tracking-wide ${style.text}`}>{style.label}</span>
          </div>
          <h1 className={`text-2xl font-bold mt-2 ${style.text}`}>{line.title}</h1>
          {line.detail && <p className={`text-sm mt-1 ${style.text} opacity-90`}>{line.detail}</p>}

          {/* Timeline */}
          {currentIdx >= 0 && (
            <div className="mt-5">
              <div className="flex items-center">
                {CUSTOMER_STEPS.map((step, i) => {
                  const s = STAGE_STYLES[step.stage]
                  // The last step ("Done") gets a check too once the job is finished.
                  const finished = currentIdx === CUSTOMER_STEPS.length - 1
                  const doneStep = i < currentIdx || (finished && i === currentIdx)
                  const current = i === currentIdx
                  return (
                    <div key={step.stage} className="flex items-center flex-1 last:flex-none">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-white text-xs font-bold ${
                          doneStep || current ? s.dot : 'bg-slate-200'
                        } ${current ? 'ring-4 ring-white' : ''}`}
                      >
                        {doneStep ? <Check size={14} /> : i + 1}
                      </div>
                      {i < CUSTOMER_STEPS.length - 1 && (
                        <div className={`h-1 flex-1 mx-1 rounded ${i < currentIdx ? STAGE_STYLES[CUSTOMER_STEPS[i + 1].stage].dot : 'bg-slate-200'}`} />
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="flex justify-between mt-1.5">
                {CUSTOMER_STEPS.map((step, i) => (
                  <span
                    key={step.stage}
                    className={`text-[11px] w-12 text-center first:text-left last:text-right ${
                      i === currentIdx ? `font-bold ${style.text}` : 'text-slate-500'
                    }`}
                  >
                    {step.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ===== Your pro ===== */}
        {booking.provider_id && stage !== 'cancelled' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center gap-3">
            <div className="w-14 h-14 rounded-full bg-slate-200 overflow-hidden flex items-center justify-center text-lg font-bold text-slate-600 flex-shrink-0">
              {booking.provider?.profile_image_url
                ? <img src={booking.provider.profile_image_url} alt={proName} className="w-full h-full object-cover" />
                : (firstName[0] || '?')}
            </div>
            <div className="min-w-0">
              <p className="text-xs text-slate-500">Your pro</p>
              <p className="font-bold text-slate-900 text-lg leading-snug break-words">{booking.provider_name || 'Your pro'}</p>
              <p className="text-xs text-slate-500">Independent local pro · Done Right Policy</p>
            </div>
          </div>
        )}

        {/* ===== Finding a pro ===== */}
        {stage === 'finding' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 text-sm text-slate-600">
            <div className="flex items-center gap-2">
              <Loader2 size={16} className="animate-spin text-amber-500 flex-shrink-0" />
              {isMatching(status)
                ? 'Each nearby pro gets 60 seconds to accept. You can leave this page; it keeps going.'
                : 'You can leave this page. We’ll email you when a pro claims it.'}
            </div>
            <Link
              to="/dashboard"
              className="mt-3 flex items-center justify-center w-full min-h-[44px] rounded-xl border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Back to my dashboard
            </Link>
          </div>
        )}

        {/* ===== No pro found (migration 57) ===== */}
        {stage === 'cancelled' && (booking as any).no_pro_found_at && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 text-sm text-slate-600">
            <p>Sorry about that. {booking.plan_id ? 'Your plan continues, and your next visit is still on.' : 'Pick another day and we’ll send it out to pros again.'}</p>
            <Link
              to={booking.plan_id ? '/dashboard/services' : '/book'}
              className="mt-3 flex items-center justify-center w-full min-h-[44px] rounded-xl bg-[#2E7D46] hover:bg-[#1F5135] text-white font-semibold"
            >
              {booking.plan_id ? 'See your plan' : 'Pick a new day'}
            </Link>
          </div>
        )}

        <ErrorBoundary name="change-day"><ChangeDaySection booking={booking} proName={proName} onDone={reload} /></ErrorBoundary>
        <ErrorBoundary name="add-to-visit"><AddToVisitSection booking={booking} onDone={reload} /></ErrorBoundary>

        {(booking as any).size_flag_status === 'pending' && (
          <ErrorBoundary name="yard-size"><YardSizeAnswer booking={booking} proName={proName} onDone={reload} /></ErrorBoundary>
        )}

        {/* ===== Review: photos + approve ===== */}
        {status === 'pending_review' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <p className="text-sm font-semibold text-slate-900 mb-2">Before and after: check these first</p>
            <CustomerPhotoViewer bookingId={booking.id} selectedAddons={booking.selected_addons} yardAreas={(booking as any).yard_areas} reviewStatus="pending" />
          </div>
        )}
        {status === 'pending_review' && booking.provider_id && (
          <ErrorBoundary name="review">
            <ReviewAndApproveSection booking={booking} proName={proName} onAction={reload} onApproved={reload} onDisputed={reload} />
          </ErrorBoundary>
        )}

        {status === 'disputed' && (
          <DisputedWaitingSection booking={booking} proName={proName} />
        )}

        {/* ===== Done: photos, rating, next time ===== */}
        {status === 'completed' && (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-sm font-semibold text-slate-900 mb-2">Before and after</p>
              <CustomerPhotoViewer bookingId={booking.id} selectedAddons={booking.selected_addons} yardAreas={(booking as any).yard_areas} reviewStatus="approved" />
            </div>
            {!booking.plan_id && hadGateCode(booking) && (
              <div className="bg-white rounded-2xl border border-slate-200 px-4 pb-3 pt-1"><GateCodeTip /></div>
            )}
            {booking.provider_id && <RateYourProSection booking={booking} proName={proName} />}
            {booking.provider_id && booking.payment_intent_id && (
              <ErrorBoundary name="tip"><TipYourProSection booking={booking} proName={proName} /></ErrorBoundary>
            )}
            {booking.provider_id && <ProChoiceSection providerId={booking.provider_id} proName={proName} hadGateCode={hadGateCode(booking)} />}
          </>
        )}

        {/* ===== Job details ===== */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <Calendar size={18} className="text-slate-400 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900">{dateLabel}</p>
              {booking.scheduled_time_window && (
                <p className="text-slate-500 flex items-center gap-1"><Clock size={12} /> {booking.scheduled_time_window}</p>
              )}
            </div>
          </div>
          {booking.address && (
            <div className="flex items-start gap-3">
              <MapPin size={18} className="text-slate-400 mt-0.5" />
              <p className="text-slate-700">{booking.address.street_1}, {booking.address.city}, {booking.address.state}</p>
            </div>
          )}
          <div className="flex items-start gap-3">
            <CreditCard size={18} className="text-slate-400 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900">
                {stage === 'cancelled' ? <s className="text-slate-400">${Number(booking.estimated_price).toFixed(2)}</s> : `$${price.toFixed(2)}`} · {yardSizeLabel(booking.yard_size_category)}
              </p>
              <p className="text-slate-500 text-xs">
                {stage === 'cancelled'
                  ? Number(booking.cancellation_fee || 0) > 0
                    ? `$${Number(booking.cancellation_fee).toFixed(2)} trip fee charged. The rest was released.`
                    : 'Not charged.'
                  : booking.payment_status === 'captured'
                  ? 'Paid'
                  : held
                    ? 'Held on your card. Charged only after you approve the work.'
                    : booking.hold_scheduled || booking.plan_id
                      ? 'Card saved. We hold it 2 days before your visit and charge only after you approve.'
                      : ['canceled', 'refunded'].includes(booking.payment_status) ? 'Released. You weren’t charged.' : 'Not charged'}
              </p>
            </div>
          </div>
          {booking.plan_id && (
            <div className="flex items-start gap-3">
              <Repeat size={18} className="text-slate-400 mt-0.5" />
              <p className="text-slate-700">
                Part of your {booking.service_frequency === 'weekly' ? 'weekly' : 'every-2-weeks'} plan.{' '}
                <Link to="/dashboard/services" className="font-semibold text-[#1F5135]">Manage plan</Link>
              </p>
            </div>
          )}
          {Array.isArray(booking.selected_addons) && booking.selected_addons.length > 0 && (
            <AddonBadges selectedAddons={booking.selected_addons} variant="chips" />
          )}
        </div>

        {/* ===== Help + cancel ===== */}
        {stage !== 'cancelled' && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            {confirmCancel ? (
              <div>
                <p className="text-sm font-semibold text-slate-900">Cancel this mow?</p>
                {cancelHasFee ? (
                  <p className="text-xs text-slate-700 mt-1 rounded-lg bg-amber-50 border border-amber-200 p-2">
                    {firstName} is already on the way, so cancelling now costs a <span className="font-bold">${TRIP_FEE} trip fee</span>.
                    It goes to {firstName} for their time and gas. The rest of the hold is released.
                  </p>
                ) : (
                  <p className="text-xs text-slate-600 mt-1">It’s free. Any hold on your card is released right away.</p>
                )}
                {cancelError && <p className="text-xs text-red-600 mt-2">{cancelError}</p>}
                <div className="flex gap-2 mt-3">
                  <button onClick={() => setConfirmCancel(false)} disabled={cancelling}
                    className="flex-1 bg-white border border-slate-200 text-slate-700 py-3 rounded-lg text-sm font-semibold">
                    Keep it
                  </button>
                  <button onClick={handleCancel} disabled={cancelling}
                    className="flex-1 bg-red-600 hover:bg-red-700 text-white py-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50">
                    {cancelling ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                    {cancelHasFee ? `Cancel · $${TRIP_FEE} fee` : 'Yes, cancel'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                <a href={helpHref} className="inline-flex items-center gap-1.5 text-slate-600 font-medium min-h-[44px]"><LifeBuoy size={14} /> Get help</a>
                <Link to="/guarantee" className="inline-flex items-center gap-1.5 text-slate-600 font-medium min-h-[44px]"><Shield size={14} /> Done Right Policy</Link>
                {canCancel && (
                  <button onClick={() => setConfirmCancel(true)} className="inline-flex items-center gap-1.5 text-red-600 font-medium ml-auto min-h-[44px]">
                    <XCircle size={14} /> {cancelHasFee ? `Cancel ($${TRIP_FEE} fee)` : 'Cancel free'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
