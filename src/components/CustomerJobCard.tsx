import { useState, useEffect } from 'react'
import {
  MapPin, Clock, ChevronDown, ChevronUp, Phone, ExternalLink, AlertCircle,
  Loader2, Camera, Shield, Scissors, AlertTriangle, CheckCircle2, LifeBuoy, XCircle, ChevronRight
} from 'lucide-react'
import type { Booking, Address } from '../lib/database.types'
import { yardSizeLabel } from '../lib/labels'
import { hydrateAddons } from '../lib/addons'
import { stageStyle, shortStatusLabel, jobStage, STAGE_STYLES } from '../lib/jobStages'
import CustomerPhotoViewer from './CustomerPhotoViewer'
import AddonBadges from './AddonBadges'
import BookingStatusTracker from './BookingStatusTracker'
import ReviewAndApproveSection from './ReviewAndApproveSection'
import DisputedWaitingSection from './DisputedWaitingSection'
import RateYourProSection from './RateYourProSection'
import ProChoiceSection from './ProChoiceSection'
import { hadGateCode } from './GateCodeTip'
import ErrorBoundary from './ErrorBoundary'
import { markBookingAsReviewed } from '../lib/api'
import { cancelBooking } from '../lib/stripeCustomer'
import { cancelMatching, isWaitingForPro, isMissingFunctionError } from '../lib/matching'
import { reportError } from '../lib/errorReporting'
import { Link } from 'react-router-dom'
import { customerTotal, withSalesTax } from '../lib/salesTax'

interface CustomerJobCardProps {
  booking: Booking
  address?: Address | null
  expanded: boolean
  onToggle: () => void
  onAction?: () => void  // generic re-fetch callback after mutations
  onApproved?: () => void  // flip this booking to completed in parent state
  onDisputed?: () => void  // flip this booking to disputed in parent state
  /** The whole card is wrapped in a link (My Mows list): show a "go" arrow, no expand button. */
  asLink?: boolean
  /** Old open visit whose date passed without a pro: gray "Expired" chip (display only). */
  expired?: boolean
  /** Show what the customer actually paid under the price (Paid / Not charged / trip fee). */
  showCharge?: boolean
}


/**
 * CustomerJobCard — the single source of truth for how a customer's
 * booking looks in the Track Service list and any other customer-facing
 * surface that needs to show jobs.
 *
 * Two states:
 *   - Collapsed: pro name (or "Finding a pro"), date+time, short address,
 *     price, status badge, color-coded icon.
 *   - Expanded: full status tracker, photos (read-only), addons, action
 *     buttons (Approve/Dispute for pending_review).
 */
export default function CustomerJobCard({
  booking,
  address,
  expanded,
  onToggle,
  onAction,
  onApproved,
  onDisputed,
  asLink = false,
  expired = false,
  showCharge = false,
}: CustomerJobCardProps) {
  const stageKey = expired ? 'cancelled' : jobStage(booking as any)
  const stage = STAGE_STYLES[stageKey]
  const badgeLabel = expired ? 'Expired' : shortStatusLabel(booking as any, 'customer')
  const proName = (booking as any).provider_name || null
  const proImage = (booking as any).provider_image_url || null
  const proEquipment: string = (booking as any).provider_equipment_line || ''
  const isPendingReview = booking.booking_status === 'pending_review'
  const isDisputed = booking.booking_status === 'disputed'
  const isCompleted = booking.booking_status === 'completed'
  const isCancelled = booking.booking_status === 'cancelled'
  const canCancel = isWaitingForPro(booking.booking_status) || ['booked', 'provider_assigned'].includes(booking.booking_status)
  const wasMissed = !!(booking as any).missed_at && booking.booking_status === 'requested'
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  const handleCancel = async () => {
    setCancelling(true)
    setCancelError(null)
    try {
      // Still looking for a pro: no card hold exists yet, and the matching
      // function also withdraws any open offers. Once a pro has accepted,
      // the edge function cancels and releases the card hold.
      let done = false
      // Plan visits already have a card hold while matching, so they go
      // through the edge function, which releases it.
      if (isWaitingForPro(booking.booking_status) && !(booking as any).payment_intent_id) {
        const { status, error } = await cancelMatching(booking.id)
        if (!error && status === 'cancelled') done = true
        else if (error && !isMissingFunctionError(error)) throw error
      }
      if (!done) await cancelBooking(booking.id)
      setConfirmCancel(false)
      onAction?.()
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
  const proInitials = (proName || '?')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const shortAddress = address
    ? `${address.street_1.split(',')[0].split(' ').slice(0, 4).join(' ')}${address.city ? `, ${address.city}` : ''}`
    : null

  // Stamp `reviewed_at` the first time the customer actually opens a job that's
  // awaiting their review. (Analytics only — it doesn't change the status.)
  useEffect(() => {
    if (expanded && isPendingReview && !(booking as any).reviewed_at) {
      markBookingAsReviewed(booking.id).catch(() => {})
    }
  }, [expanded, isPendingReview, booking])

  const statusBorder = stage.bar

  // What the customer was actually charged — same rules as the live job page.
  const price = Number((booking as any).final_price ?? customerTotal(Number(booking.estimated_price || 0), Number((booking as any).surcharge_amount || 0), Number((booking as any).discount_amount || 0), (booking as any).sales_tax_rate).total)
  const tripFee = Number((booking as any).cancellation_fee || 0)
  const isCancelledStage = stageKey === 'cancelled'
  const chargeLine: string | null = !showCharge
    ? null
    : isCancelledStage
      ? booking.booking_status === 'refunded'
        ? 'Refunded'
        : tripFee > 0 ? `$${tripFee.toFixed(0)} trip fee` : 'Not charged'
      : isCompleted
        ? `Paid $${price.toFixed(0)}`
        : null
  const finding = stageKey === 'finding' && !expired
  const isPlanSetUp = badgeLabel === 'Set up'
  const title = proName || (isPlanSetUp ? 'Plan visit' : finding ? 'Finding a pro' : `${yardSizeLabel(booking.yard_size_category)} mow`)

  const headerInner = (
    <>
        {/* Pro avatar — neutral background, not a status indicator */}
        <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 font-semibold text-sm flex-shrink-0">
          {proImage ? (
            <img
              src={proImage}
              alt={proName || 'Pro'}
              className="w-full h-full rounded-lg object-cover"
            />
          ) : (
            <span className="text-white font-semibold text-sm">
              {proName ? proInitials : <Scissors size={16} />}
            </span>
          )}
        </div>

        {/* Center: pro name + meta */}
        <div className="flex-1 min-w-0 text-left">
          <p className="font-medium text-slate-900 text-sm truncate">{title}</p>
          {proName && proEquipment && !asLink && (
            <p className="text-[11px] text-slate-400 truncate">{proEquipment}</p>
          )}
          <p className="text-xs text-slate-600 truncate flex items-center gap-1 mt-0.5">
            <Clock size={11} className="flex-shrink-0" />
            <span>{formatDate(booking.scheduled_date)}</span>
            {booking.scheduled_date && booking.scheduled_time_window && (
              <>
                <span className="text-slate-400">·</span>
                <span className="capitalize">{booking.scheduled_time_window}</span>
              </>
            )}
            {shortAddress && !asLink && (
              <>
                <span className="text-slate-400">·</span>
                <span className="truncate">{shortAddress}</span>
              </>
            )}
          </p>
          {address?.street_1 && asLink && (
            <p className="text-xs text-slate-500 truncate flex items-center gap-1 mt-0.5">
              <MapPin size={11} className="flex-shrink-0" />
              <span className="truncate">{address.street_1.split(',')[0]}</span>
            </p>
          )}
        </div>

        {/* Right: price + status badge */}
        <div className="text-right flex-shrink-0">
          <div className="text-sm font-semibold text-slate-900 tabular-nums">
            {showCharge && isCancelledStage
              ? <s className="text-slate-400 font-medium">${price.toFixed(0)}</s>
              : `$${price.toFixed(0)}`}
          </div>
          <span
            className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-full mt-0.5 whitespace-nowrap ${stage.pill}`}
          >
            {badgeLabel}
          </span>
          {chargeLine && (
            <div className={`text-[11px] mt-0.5 whitespace-nowrap ${tripFee > 0 && isCancelledStage ? 'text-slate-700 font-medium' : 'text-slate-500'}`}>
              {chargeLine}
            </div>
          )}
        </div>
    </>
  )

  if (asLink) {
    return (
      <div className={`rounded-xl border border-slate-200 border-l-4 ${statusBorder} bg-white hover:border-slate-300 transition-all overflow-hidden`}>
        <div className="w-full p-3 min-h-[64px] flex items-center gap-3 text-left">
          {headerInner}
          <ChevronRight size={18} className="text-slate-400 flex-shrink-0 self-center" />
        </div>
      </div>
    )
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 border-l-4 ${statusBorder} transition-all overflow-hidden bg-white ${
        expanded ? 'shadow-md' : 'hover:border-slate-300'
      }`}
    >
      {/* ============= COLLAPSED HEADER ============= */}
      <button
        onClick={onToggle}
        className="w-full p-3 flex items-center gap-3 text-left"
        aria-expanded={expanded}
      >
        {headerInner}

        {expanded ? (
          <ChevronUp size={18} className="text-slate-400 flex-shrink-0 self-center" />
        ) : (
          <ChevronDown size={18} className="text-slate-400 flex-shrink-0 self-center" />
        )}
      </button>

      {/* ============= EXPANDED BODY ============= */}
      {expanded && (
        <div className="px-4 pb-4 border-t border-slate-100 space-y-3 pt-3">
          {/* Plan visit whose saved card didn't go through */}
          {(booking as any).plan_id && booking.payment_status === 'failed' && !isCancelled && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
              <p className="font-semibold">Your saved card didn't go through for this visit.</p>
              <p className="text-xs mt-1">
                Add a working card under <Link to="/dashboard/payment" className="underline font-semibold">Payment</Link>.
                We'll try again tomorrow. If it still doesn't work the day before, this visit is cancelled (your plan continues).
              </p>
            </div>
          )}
                    {/* No-show recovery: the original pro missed the date */}
          {wasMissed && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
              <p className="font-semibold">Your pro missed the scheduled date. Sorry about that.</p>
              <p className="text-xs mt-1">
                We've sent your job to other local pros for the earliest opening. You haven't been charged,
                and you can cancel free anytime.
              </p>
            </div>
          )}
          {/* Status tracker + photos + approve/dispute UI.
              The tracker handles its own context (disputed vs pending_review vs
              completed) so we just pass the booking through. */}
          <ErrorBoundary name={`Tracker-${booking.id}`}>
            <BookingStatusTracker
              status={booking.booking_status as any}
              bookingId={booking.id}
              address={address ?? null}
              selectedAddons={(booking as any).selected_addons}
              yardAreas={(booking as any).yard_areas}
              scheduledDate={booking.scheduled_date}
              scheduledTimeWindow={booking.scheduled_time_window}
              beforePhotoUrl={booking.before_photo_url}
              afterPhotoUrl={booking.after_photo_url}
              proLat={(booking as any).pro_lat}
              proLng={(booking as any).pro_lng}
              hasActiveTracking={['on_the_way', 'arrived', 'in_progress'].includes(
                booking.booking_status
              )}
            />
          </ErrorBoundary>

          {/* Addons */}
          {Array.isArray((booking as any).selected_addons) && (booking as any).selected_addons.length > 0 && (
            <div>
              <p className="text-xs text-slate-500 mb-1">Add-ons for this job</p>
              <AddonBadges selectedAddons={(booking as any).selected_addons} variant="chips" />
            </div>
          )}

          {/* 24h escrow review window — pro marked the job done, customer's turn.
              Shown directly inside the card so the review/approve controls are
              one tap away from the photos above. */}
          {isPendingReview && (booking as any).provider_id && (onApproved || onAction) && (
            <ReviewAndApproveSection
              booking={booking}
              proName={(booking as any).provider_name || 'your pro'}
              onAction={onAction}
              onApproved={onApproved}
              onDisputed={onDisputed}
            />
          )}

          {/* Disputed — customer is waiting for the pro to re-do the work. */}
          {isDisputed && (
            <DisputedWaitingSection
              booking={booking}
              proName={(booking as any).provider_name || 'your pro'}
            />
          )}

          {/* Completed — ask for a rating. */}
          {isCompleted && (booking as any).provider_id && (
            <RateYourProSection
              booking={booking}
              proName={(booking as any).provider_name || 'your pro'}
            />
          )}

          {/* Completed — keep this pro, try someone new, or never again. */}
          {isCompleted && (booking as any).provider_id && (
            <ProChoiceSection
              providerId={(booking as any).provider_id}
              proName={(booking as any).provider_name || 'your pro'}
              hadGateCode={hadGateCode(booking)}
            />
          )}

          {/* Help + cancel — always reachable from the job */}
          {!isCancelled && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              {confirmCancel ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-sm font-semibold text-slate-900">Cancel this booking?</p>
                  <p className="text-xs text-slate-600 mt-1">
                    It's free. Any hold on your card is released right away.
                  </p>
                  {cancelError && <p className="text-xs text-red-600 mt-2">{cancelError}</p>}
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => setConfirmCancel(false)}
                      disabled={cancelling}
                      className="flex-1 bg-white border border-slate-200 text-slate-700 py-2 rounded-lg text-sm font-semibold"
                    >
                      Keep it
                    </button>
                    <button
                      onClick={handleCancel}
                      disabled={cancelling}
                      className="flex-1 bg-red-600 hover:bg-red-700 text-white py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      {cancelling ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                      Yes, cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <a href={helpHref} className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#1F5135] font-medium">
                    <LifeBuoy size={14} /> Get help
                  </a>
                  <Link to="/guarantee" className="inline-flex items-center gap-1.5 text-slate-600 hover:text-[#1F5135] font-medium">
                    <Shield size={14} /> Done Right Policy
                  </Link>
                  {canCancel && (
                    <button
                      onClick={() => setConfirmCancel(true)}
                      className="inline-flex items-center gap-1.5 text-red-600 hover:text-red-700 font-medium ml-auto"
                    >
                      <XCircle size={14} /> Cancel free
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function formatDate(iso: string | null): string {
  if (!iso) return 'Date to be set'
  try {
    const d = new Date(iso + 'T00:00:00')
    // Year only when it's far off (an old visit), not for next week's mow in January.
    const sameYear = Math.abs(d.getTime() - Date.now()) < 300 * 24 * 60 * 60 * 1000
    return d.toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
    })
  } catch {
    return iso
  }
}
