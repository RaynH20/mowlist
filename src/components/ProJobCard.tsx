import { useState, useRef, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  MapPin, Clock, ChevronDown, ChevronUp, Phone, ExternalLink, AlertCircle,
  Loader2, CheckCircle, Camera, Shield, FileText, DollarSign, User
} from 'lucide-react'
import type { ProBookingWithDetails } from '../lib/proDashboard'
import { serviceTypeLabel, yardSizeLabel, serviceFrequencyLabel } from '../lib/labels'
import { hydrateAddons } from '../lib/addons'
import { stageStyle, shortStatusLabel } from '../lib/jobStages'
import PerServicePhotoUploader from './PerServicePhotoUploader'
import { areasSummary } from '../lib/yardAreas'
import YardSizeCheck from './pro/YardSizeCheck'
import JobReceipt from './pro/JobReceipt'
import OvergrownFlag from './OvergrownFlag'
import { supabase } from '../lib/supabase'
import { OVERGROWN_HEIGHT_INCHES } from '../lib/addons'
import { parseEntryDetails, accessRowsForPro, gateCodeHiddenNote, type GateCodeView } from '../lib/entryDetails'
import { releaseVisit } from '../lib/plans'
import AskToMove from './pro/AskToMove'
import { reportError } from '../lib/errorReporting'
import CustomerPhotoViewer from './CustomerPhotoViewer'
import AddonBadges from './AddonBadges'
import { getInstructionPhotoUrls } from '../lib/instructionPhotos'

export type ProJobCardSize = 'compact' | 'full'

interface ProJobCardProps {
  job: ProBookingWithDetails

  // Visual variant
  size?: ProJobCardSize

  // Collapsed/expanded state (controlled by parent)
  expanded: boolean
  onToggle: () => void

  // Action handlers (pro only)
  onUpdate?: (job: ProBookingWithDetails, status: 'on_the_way' | 'arrived' | 'in_progress' | 'completed') => void
  onMarkReadyForReview?: (job: ProBookingWithDetails) => void
  onAccept?: (job: ProBookingWithDetails) => void
  onDecline?: (job: ProBookingWithDetails) => void
  actionInProgress?: boolean
  // Called after the pro hands an upcoming job back ("Can't make this one").
  // Defaults to reloading the page.
  onReleased?: (job: ProBookingWithDetails) => void

  // Where to link for "Open full details" — defaults to /pro/available
  detailsLink?: string

  // If true, the action button row is hidden (used when this card is just a
  // status summary, not an actionable item)
  hideActions?: boolean

  // If true, photo uploader re-fetches the booking after a successful upload
  onPhotoUploaded?: () => void
}


// Statuses where the pro should accept (not yet claimed)
const CLAIMABLE_STATUSES = new Set(['requested', 'booked', 'searching_failed'])

/**
 * ProJobCard — the single source of truth for how a pro's job looks
 * anywhere in the app (Dashboard / Available Jobs / My Jobs). The same
 * card component is used everywhere so the same booking renders identically
 * regardless of which page it appears on.
 *
 * Two states:
 *   - Collapsed (header only): customer name, address, date+time, status
 *     badge, payout. Used in lists.
 *   - Expanded: full details + actions. Triggered by onToggle.
 */
export default function ProJobCard({
  job,
  size = 'full',
  expanded,
  onToggle,
  onUpdate,
  onMarkReadyForReview,
  onAccept,
  onDecline,
  actionInProgress = false,
  detailsLink = '/pro/available',
  hideActions = false,
  onPhotoUploaded,
  onReleased,
}: ProJobCardProps) {
  const [searchParams] = useSearchParams()
  const showingOnlyThisJob = searchParams.get('booking') === job.id

  // Overgrown question (asked right after the before photo). The answer is
  // kept per booking on this device; "yes" is also on the booking itself
  // (surcharge_amount > 0), which wins.
  const [overgrownAnswer, setOvergrownAnswerState] = useState<OvergrownAnswer>(() => readOvergrownAnswer(job.id))
  const setOvergrownAnswer = (a: OvergrownAnswer) => {
    setOvergrownAnswerState(a)
    writeOvergrownAnswer(job.id, a)
  }
  const surchargeMax = Number(job.overgrown_surcharge_max || 0)
  const surchargeApplied = Number(job.surcharge_amount || 0) > 0
  const effectiveOvergrown: OvergrownAnswer = surchargeApplied ? 'yes' : overgrownAnswer
  const entry = parseEntryDetails(job.entry_details)
  const customerSaysOvergrown = !!entry?.overgrown || !!job.customer_says_overgrown
  // Ask only while mowing hasn't finished, the fee is possible, and it's unanswered.
  const askOvergrown =
    ['in_progress', 'mowing'].includes(job.booking_status) &&
    !job.after_photo_url && surchargeMax > 0 && effectiveOvergrown === null
  const stage = stageStyle(job as any)
  const badgeLabel = shortStatusLabel(job as any, 'pro')
  const isClaimable = CLAIMABLE_STATUSES.has(job.booking_status)

  // Customer's optional booking photos (migration 39) — claimed jobs only,
  // fetched when the card is opened. Signed URLs, private bucket.
  const [instructionPhotos, setInstructionPhotos] = useState<string[]>([])
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null)
  useEffect(() => {
    if (!expanded || isClaimable) return
    let cancelled = false
    getInstructionPhotoUrls(job.id)
      .then((urls) => { if (!cancelled) setInstructionPhotos(urls) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [expanded, isClaimable, job.id])

  // Gate code (migration 42): the database only hands it over on the job's
  // day until the job is sent for review. Otherwise say why it's hidden.
  const needsGateCode = entry?.locked_gate?.access === 'code'
  const [gateCode, setGateCode] = useState<string | null>(null)
  useEffect(() => {
    if (!expanded || isClaimable || !needsGateCode) return
    let cancelled = false
    ;(supabase as any)
      .from('booking_gate_codes')
      .select('gate_code')
      .eq('booking_id', job.id)
      .maybeSingle()
      .then(({ data }: any) => { if (!cancelled) setGateCode(data?.gate_code ?? null) })
    return () => { cancelled = true }
  }, [expanded, isClaimable, needsGateCode, job.id, job.booking_status])
  const gateView: GateCodeView = gateCode
    ? { code: gateCode }
    : { note: gateCodeHiddenNote(job.booking_status, (job as any).scheduled_date) }
  const isDisputed = job.booking_status === 'disputed'
  const isPendingReview = job.booking_status === 'pending_review'
  const isCompleted = job.booking_status === 'completed'

  // Photo gate for the action buttons
  const requiresBeforePhoto = job.booking_status === 'arrived' && !job.before_photo_url
  const requiresAfterPhoto = job.booking_status === 'in_progress' && !job.after_photo_url

  // The action button — for active jobs, walks through the flow. For
  // disputed/in_progress, the "Mark Ready for Review" button is shown.
  const activeAction = getActiveAction(job.booking_status)
  const canPerformAction = !!activeAction && !requiresBeforePhoto && !requiresAfterPhoto

  // Status flow steps for the expanded view
  const flowSteps = [
    { key: 'on_the_way', label: 'On way' },
    { key: 'arrived', label: 'Arrived' },
    { key: 'in_progress', label: 'Working' },
    { key: 'pending_review', label: 'Review' },
    { key: 'completed', label: 'Done' },
  ]
  const currentStepIndex = flowSteps.findIndex((s) => s.key === job.booking_status)

  const customerInitials = (job.customer_name || 'C')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  const statusBorder = stage.bar

  return (
    <div
      className={`bg-white rounded-xl border border-slate-200 border-l-4 ${statusBorder} transition-all overflow-hidden ${
        expanded ? 'shadow-md' : 'hover:border-slate-300'
      }`}
    >
      {zoomPhoto && (
        <div className="fixed inset-0 z-[1300] bg-black/85 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Customer photo">
          <button type="button" onClick={() => setZoomPhoto(null)} className="absolute inset-0" aria-label="Close photo" />
          <img src={zoomPhoto} alt="Customer photo" className="relative max-w-full max-h-full rounded-lg pointer-events-none" />
          <button type="button" onClick={() => setZoomPhoto(null)} className="absolute top-3 right-3 w-11 h-11 rounded-full bg-white/90 text-slate-900 font-bold text-lg" aria-label="Close photo">✕</button>
        </div>
      )}
      {/* ============= COLLAPSED HEADER ============= */}
      <button
        onClick={onToggle}
        className="w-full text-left p-4 flex items-start gap-3"
        aria-expanded={expanded}
      >
        {/* Customer avatar — neutral background, not a status indicator */}
        <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 font-semibold text-sm flex-shrink-0">
          {job.customer_avatar_url ? (
            <img
              src={job.customer_avatar_url}
              alt={job.customer_name || 'Customer'}
              className="w-full h-full rounded-full object-cover"
            />
          ) : (
            customerInitials
          )}
        </div>

        {/* Center: customer name + meta */}
        <div className="flex-1 min-w-0 text-left">
          <p className="font-semibold text-slate-900 text-sm truncate">
            {job.customer_name || 'Customer'}
          </p>
          <p className="text-xs text-slate-600 truncate flex items-center gap-1 mt-0.5">
            <Clock size={11} className="flex-shrink-0" />
            <span>{formatProDate(job.scheduled_date)}</span>
            {job.scheduled_time_window && (
              <>
                <span className="text-slate-400">·</span>
                <span>{job.scheduled_time_window}</span>
              </>
            )}
          </p>
          {job.address_line && (
            <p className="text-xs text-slate-500 flex items-start gap-1 mt-0.5 break-words">
              <MapPin size={11} className="flex-shrink-0 mt-0.5" />
              <span>{truncateAddress(job.address_line)}, {job.address_city}</span>
            </p>
          )}
          {!isClaimable && nextStepHint(job.booking_status as string, !!job.after_photo_url, askOvergrown, job.scheduled_date as any) && (
            <p className={`text-xs font-semibold mt-1 ${stage.text}`}>
              {nextStepHint(job.booking_status as string, !!job.after_photo_url, askOvergrown, job.scheduled_date as any)}
            </p>
          )}
        </div>

        {/* Right: payout + status badge */}
        <div className="text-right flex-shrink-0">
          <p className="text-base font-bold text-[#2E7D46] tabular-nums">
            ${(job.provider_payout_amount ?? job.estimated_price ?? 0).toFixed(2)}
          </p>
          <span
            className={`inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-full mt-0.5 ${stage.pill}`}
          >
            {badgeLabel}
          </span>
          {size === 'full' && (
            <p className="text-[10px] text-slate-400 mt-0.5">
              {yardSizeLabel(job.yard_size_category)}{areasSummary((job as any).yard_areas) ? ` · ${areasSummary((job as any).yard_areas)}` : ''}
            </p>
          )}
        </div>

        {/* Chevron */}
        {size === 'full' && (
          <div className="flex-shrink-0 self-center">
            {expanded ? (
              <ChevronUp size={18} className="text-slate-400" />
            ) : (
              <ChevronDown size={18} className="text-slate-400" />
            )}
          </div>
        )}
      </button>

      {/* ============= EXPANDED BODY ============= */}
      {expanded && size === 'full' && (
        <div className="border-t border-slate-100 p-4 space-y-4">
          {/* Status flow (skip if claimable or completed) */}


          {/* Disputed banner */}
          {isDisputed && (
            <div className="bg-red-50 border-2 border-red-300 rounded-xl p-4">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-9 h-9 bg-red-500 rounded-full flex items-center justify-center flex-shrink-0">
                  <AlertCircle className="text-white" size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <h4 className="font-semibold text-red-900">Customer disputed this job</h4>
                  <p className="text-xs text-red-700 mt-0.5">
                    ${(job.provider_payout_amount || 0).toFixed(2)} is being held in escrow.
                    Upload a corrected After photo for the affected service, then send it back for review.
                  </p>
                </div>
              </div>
              {(job as any).dispute_reason && (
                <div className="bg-white border border-red-200 rounded-lg p-3">
                  <p className="text-xs font-semibold text-slate-700 mb-1">Their reason:</p>
                  <p className="text-sm text-slate-800 italic">"{(job as any).dispute_reason}"</p>
                </div>
              )}
            </div>
          )}

          {/* Service details grid */}
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div>
              <p className="text-xs text-slate-500">Service</p>
              <p className="font-medium text-slate-900">{serviceTypeLabel(job.service_type)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Frequency</p>
              <p className="font-medium text-slate-900 capitalize">
                {serviceFrequencyLabel(job.service_frequency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Yard</p>
              <p className="font-medium text-slate-900">{yardSizeLabel(job.yard_size_category)}</p>
              {areasSummary((job as any).yard_areas) && (
                <p className="text-xs text-slate-600 mt-0.5">Mow: {areasSummary((job as any).yard_areas)}</p>
              )}
            </div>
          </div>

          {/* Access & yard — only on jobs this pro has claimed (the Job Board
              and offers never get these details; see migration 38). */}
          {!isClaimable && ((entry && accessRowsForPro(entry, gateView).length > 0) || instructionPhotos.length > 0) && (
            <div className="rounded-xl border-2 border-slate-300 bg-slate-50 p-3">
              <p className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2">Access &amp; yard</p>
              <ul className="space-y-2">
                {(entry ? accessRowsForPro(entry, gateView) : []).map((r) => (
                  <li key={r.label} className="flex items-start gap-2 text-sm">
                    <span aria-hidden="true" className="w-5 text-center flex-shrink-0">{r.icon}</span>
                    <span className="min-w-0">
                      <span className="text-xs text-slate-500 block">{r.label}</span>
                      <span className={`break-words ${r.strong ? 'font-bold text-slate-900' : 'text-slate-800'}`}>{r.value}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {instructionPhotos.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs text-slate-500 mb-1">📷 Photos from the customer</p>
                  <div className="grid grid-cols-3 gap-2">
                    {instructionPhotos.map((url, i) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setZoomPhoto(url)}
                        className="aspect-square min-h-[44px] rounded-lg overflow-hidden border border-slate-200 bg-white"
                        aria-label={`Open customer photo ${i + 1}`}
                      >
                        <img src={url} alt={`Customer photo ${i + 1}`} className="w-full h-full object-cover" loading="lazy" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Customer notes */}
          {job.notes && (
            <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg">
              <FileText size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-xs text-slate-500">Customer notes</p>
                <p className="text-sm text-slate-800 whitespace-pre-line">{job.notes}</p>
              </div>
            </div>
          )}

          {/* Customer addons */}
          {Array.isArray((job as any).selected_addons) && (job as any).selected_addons.length > 0 && (
            <div>
              <p className="text-xs text-slate-500 mb-1">Customer add-ons</p>
              <AddonBadges selectedAddons={(job as any).selected_addons} variant="chips" />
            </div>
          )}

          {/* Contact row */}
          <div className="flex items-center gap-3 flex-wrap">
            {job.customer_phone && (
              <a
                href={`tel:${job.customer_phone}`}
                className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline min-h-[44px]"
              >
                <Phone size={14} />
                {job.customer_phone}
              </a>
            )}
            {job.address_latitude && job.address_longitude && (
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  `${job.address_line}, ${job.address_city}, ${job.address_state} ${job.address_zip}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline min-h-[44px]"
              >
                <ExternalLink size={14} />
                Open in Google Maps
              </a>
            )}
          </div>

          {/* Photo section — only shown once pro is actually on-site or further.
              Earlier states (booked / on_the_way) shouldn't see the uploader —
              no point taking photos before you've arrived. */}
          {!isCompleted && job.booking_status !== 'cancelled' &&
            ['arrived', 'in_progress', 'mowing', 'pending_review'].includes(job.booking_status) && (
            <div>
              <p className="text-xs text-slate-500 mb-2 font-semibold uppercase tracking-wider">
                Job photos
              </p>
              <PerServicePhotoUploader
                bookingId={job.id}
                selectedAddons={hydrateAddons((job as any).selected_addons)}
                bookingStatus={job.booking_status}
                waitingOnOvergrown={effectiveOvergrown === null}
                yardAreas={(job as any).yard_areas}
                onPhotoUploaded={(info) => {
                  // Before photo of the mow is in → start work automatically
                  // (one less button). Otherwise just refresh.
                  if (info?.service === 'base' && info.role === 'before' && job.booking_status === 'arrived' && onUpdate) {
                    onUpdate(job, 'in_progress')
                    setTimeout(() => onPhotoUploaded?.(), 1500)
                  } else {
                    onPhotoUploaded?.()
                  }
                }}
              />
              <div className="mt-3">
                <YardSizeCheck job={job} onChanged={onPhotoUploaded} />
              </div>
              {/* After the overgrown question is answered: change your mind
                  (add or remove the fee) during this visit. */}
              {job.booking_status === 'in_progress' && effectiveOvergrown !== null && (
                <div className="mt-3">
                  <OvergrownFlag
                    key={effectiveOvergrown}
                    bookingId={job.id}
                    surchargeMax={surchargeMax}
                    surchargeAmount={effectiveOvergrown === 'yes' ? surchargeMax : 0}
                    onChanged={onPhotoUploaded}
                    onFlagChange={(flag) => setOvergrownAnswer(flag ? 'yes' : 'no')}
                  />
                </div>
              )}
            </div>
          )}
          {isCompleted && <JobReceipt job={job} />}
          {isCompleted && (
            <div>
              <p className="text-xs text-slate-500 mb-2 font-semibold uppercase tracking-wider">
                Photos you uploaded
              </p>
              <CustomerPhotoViewer
                bookingId={job.id}
                selectedAddons={(job as any).selected_addons}
                yardAreas={(job as any).yard_areas}
                reviewStatus="approved"
              />
            </div>
          )}

          {/* Action buttons */}
          {!hideActions && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              {/* Claimable: Accept / Decline */}
              {isClaimable && onAccept && onDecline && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => onDecline(job)}
                    disabled={actionInProgress}
                    className="bg-slate-100 text-slate-700 py-3 rounded-xl font-semibold hover:bg-slate-200 transition-colors disabled:opacity-50"
                  >
                    Decline
                  </button>
                  <button
                    onClick={() => onAccept(job)}
                    disabled={actionInProgress}
                    className="bg-[#2E7D46] text-white py-3 rounded-xl font-semibold hover:bg-[#1F5135] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {actionInProgress ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      <CheckCircle size={16} />
                    )}
                    Accept job
                  </button>
                </div>
              )}

              {/* One clear next step, in the job's color */}
              {!isClaimable && (onUpdate || onMarkReadyForReview) && (
                <ProNextStep
                  job={job}
                  busy={actionInProgress}
                  onUpdate={onUpdate}
                  onMarkReadyForReview={onMarkReadyForReview}
                  askOvergrown={askOvergrown}
                  surchargeMax={surchargeMax}
                  customerSaysOvergrown={customerSaysOvergrown}
                  onOvergrownAnswered={(a) => {
                    setOvergrownAnswer(a)
                    if (a === 'yes') onPhotoUploaded?.()
                  }}
                />
              )}

              {/* Upcoming job the pro can't make: hand it back before heading out */}
              {/* Rain or a problem: ask the customer to move the day */}
              {!hideActions && !isClaimable && <AskToMove job={job} />}

              {job.booking_status === 'provider_assigned' && onUpdate && !hideActions && (
                <ReleaseJobButton job={job} onReleased={onReleased} />
              )}

              {/* Open full details link (hidden when this job is already the only one on screen) */}
              {!showingOnlyThisJob && (
                <Link
                  to={`${detailsLink}?booking=${job.id}`}
                  className="inline-flex items-center gap-1 text-sm text-[#1F5135] font-medium hover:underline py-2"
                >
                  Open full details →
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function getActiveAction(status: string): 'on_the_way' | 'arrived' | 'in_progress' | 'completed' | null {
  switch (status) {
    case 'provider_assigned': return 'on_the_way'
    case 'on_the_way': return 'arrived'
    case 'arrived': return 'in_progress'
    default: return null
  }
}

function getActionLabel(action: string): string {
  switch (action) {
    case 'on_the_way': return "I'm on the way"
    case 'arrived': return "I've arrived"
    case 'in_progress': return 'Start work'
    case 'completed': return 'Mark complete'
    default: return 'Continue'
  }
}

function formatProDate(d: string | null): string {
  if (!d) return 'TBD'
  try {
    return new Date(d + 'T00:00:00').toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric',
    })
  } catch {
    return d
  }
}

function truncateAddress(addr: string): string {
  return addr.split(',')[0].trim()
}


function ReleaseJobButton({
  job,
  onReleased,
}: {
  job: ProBookingWithDetails
  onReleased?: (job: ProBookingWithDetails) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const release = async () => {
    setBusy(true)
    setError(null)
    const { error } = await releaseVisit(job.id)
    setBusy(false)
    if (error) {
      setError(error.message || 'Could not release this job.')
      reportError(error, 'pro_release_visit', { booking_id: job.id })
      return
    }
    if (onReleased) onReleased(job)
    else window.location.reload()
  }

  if (!confirming) {
    return (
      <button
        onClick={() => setConfirming(true)}
        className="w-full text-sm text-slate-600 hover:text-slate-900 py-2 font-medium"
      >
        Can't make this one?
      </button>
    )
  }
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-sm font-semibold text-slate-900">Hand this job back?</p>
      <p className="text-xs text-slate-600 mt-1">
        It goes to another nearby pro. The customer isn't charged and you won't get a strike.
      </p>
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
      <div className="flex gap-2 mt-3">
        <button
          onClick={() => setConfirming(false)}
          disabled={busy}
          className="flex-1 bg-white border border-slate-200 text-slate-700 py-2 rounded-lg text-sm font-semibold"
        >
          Keep it
        </button>
        <button
          onClick={release}
          disabled={busy}
          className="flex-1 bg-slate-900 text-white py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          Hand it back
        </button>
      </div>
    </div>
  )
}


/**
 * The pro's single next step for a job, with a plain instruction above it.
 *   Scheduled  → "I'm on my way"
 *   On the way → "I'm here"
 *   Arrived    → take the before photo (work starts by itself)
 *   Mowing     → take the after photo → "Send to customer"
 */
function ProNextStep({
  job,
  busy,
  onUpdate,
  onMarkReadyForReview,
  askOvergrown = false,
  surchargeMax = 0,
  customerSaysOvergrown = false,
  onOvergrownAnswered,
}: {
  job: ProBookingWithDetails
  busy: boolean
  onUpdate?: (job: ProBookingWithDetails, status: 'on_the_way' | 'arrived' | 'in_progress' | 'completed') => void
  onMarkReadyForReview?: (job: ProBookingWithDetails) => void
  askOvergrown?: boolean
  surchargeMax?: number
  customerSaysOvergrown?: boolean
  onOvergrownAnswered?: (answer: 'yes' | 'no') => void
}) {
  // Hooks first (before any early return).
  const [ogBusy, setOgBusy] = useState(false)
  const [ogConfirm, setOgConfirm] = useState<'yes' | 'no' | null>(null)
  const [ogError, setOgError] = useState<string | null>(null)
  const st = stageStyle(job as any)
  const status = job.booking_status as string
  const payout = (job.provider_payout_amount ?? job.estimated_price ?? 0).toFixed(2)

  let step: { n?: number; title: string; detail: string; button?: string; action?: () => void; disabled?: boolean } | null = null
  if (status === 'provider_assigned' || status === 'booked') {
    // "On my way" only on the job's day (Wilkes-Barre time). Tapping it days
    // early would tell the customer a pro is coming and turn on the $15 fee.
    const todayNY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
    const sched = job.scheduled_date ? String(job.scheduled_date).slice(0, 10) : null
    const tooEarly = !!sched && sched > todayNY
    step = tooEarly
      ? { n: 1, title: 'Next: head over on the day', detail: `You can tap “I’m on my way” on ${formatProDate(job.scheduled_date)}. If they cancel after that, you get a $15 trip fee.`,
          button: "I'm on my way", action: () => onUpdate?.(job, 'on_the_way'), disabled: true }
      : { n: 1, title: 'Next: head over', detail: 'Tap when you leave. The customer sees it right away. If they cancel after this, you get a $15 trip fee.',
          button: "I'm on my way", action: () => onUpdate?.(job, 'on_the_way') }
  } else if (status === 'on_the_way') {
    step = { n: 2, title: 'Next: tell them you’re here', detail: 'Tap when you pull up.',
      button: "I'm here", action: () => onUpdate?.(job, 'arrived') }
  } else if (status === 'arrived') {
    step = { n: 3, title: 'Next: take the before photo', detail: `Use the Lawn Mowing “Before” box above. Work starts by itself once it’s in.${surchargeMax > 0 ? ` If the grass is over ${OVERGROWN_HEIGHT_INCHES}", get it in the photo (boot or mower beside it).` : ''}` }
  } else if (status === 'in_progress' || status === 'mowing') {
    const hasAfter = !!job.after_photo_url
    step = hasAfter
      ? { n: 4, title: 'Last step: send it to the customer', detail: `They have 24 hours to approve. You get $${payout}.`,
          button: 'Send to customer', action: () => onMarkReadyForReview?.(job) }
      : { n: 4, title: 'Next: take the after photo', detail: 'Use the Lawn Mowing “After” box above when you’re done mowing.' }
  } else if (status === 'pending_review') {
    step = { title: 'Waiting for the customer', detail: `Auto-approves after 24 hours. Then you're paid $${payout}, in your bank about 2 business days later.` }
  } else if (status === 'disputed') {
    step = { title: 'Fix needed', detail: 'Upload a new After photo for what they flagged, then send it back.',
      button: 'Send fixed version', action: () => onMarkReadyForReview?.(job) }
  } else if (status === 'completed') {
    step = { title: `Paid $${payout}`, detail: 'Nice work.' }
  }
  if (askOvergrown) {
    const fee = `+$${surchargeMax.toFixed(0)}`
    const answerYes = async () => {
      setOgBusy(true)
      setOgError(null)
      const { error: rpcErr } = await supabase.rpc('pro_flag_overgrown', { p_booking_id: job.id, p_flag: true })
      setOgBusy(false)
      if (rpcErr) {
        setOgError(rpcErr.message)
        reportError(rpcErr, 'overgrown_question_yes', { booking_id: job.id })
        return
      }
      onOvergrownAnswered?.('yes')
    }
    return (
      <div className={`rounded-xl border-2 ${st.border} ${st.soft} p-3`}>
        <div className="flex items-start gap-2">
          <span className={`w-6 h-6 rounded-full ${st.dot} text-white text-xs font-bold flex items-center justify-center flex-shrink-0`}>4</span>
          <div>
            <p className={`font-bold ${st.text}`}>Is the grass over {OVERGROWN_HEIGHT_INCHES} inches?</p>
            <p className={`text-xs mt-0.5 ${st.text} opacity-90`}>
              Look at your before photo. If yes, the customer pays {fee} more and sees that photo. They can dispute it.
            </p>
            {customerSaysOvergrown && (
              <p className="text-xs font-semibold text-amber-800 bg-amber-100 rounded-md px-2 py-1 mt-2 inline-block">
                🌱 Customer said the lawn is overgrown.
              </p>
            )}
          </div>
        </div>
        {ogConfirm === null ? (
          <div className="grid grid-cols-1 gap-2 mt-3">
            <button
              onClick={() => setOgConfirm('no')}
              disabled={ogBusy}
              className={`w-full min-h-[48px] rounded-xl font-bold text-base disabled:opacity-50 ${
                customerSaysOvergrown ? 'bg-white border border-slate-300 text-slate-700' : st.button
              }`}
            >
              No, start mowing
            </button>
            <button
              onClick={() => setOgConfirm('yes')}
              disabled={ogBusy}
              className={`w-full min-h-[48px] rounded-xl font-bold text-base flex items-center justify-center gap-2 disabled:opacity-50 ${
                customerSaysOvergrown
                  ? 'bg-amber-500 hover:bg-amber-600 text-white ring-4 ring-amber-200'
                  : 'bg-white border-2 border-amber-400 text-amber-900'
              }`}
            >
              Yes, add {fee}
            </button>
          </div>
        ) : (
          <div className="mt-3 rounded-xl bg-white border border-slate-200 p-3">
            <p className="font-semibold text-slate-900 text-sm">
              {ogConfirm === 'yes'
                ? `Add ${fee} for grass over ${OVERGROWN_HEIGHT_INCHES} inches?`
                : `Grass is under ${OVERGROWN_HEIGHT_INCHES} inches, no extra charge?`}
            </p>
            <p className="text-xs text-slate-600 mt-1">
              {ogConfirm === 'yes'
                ? 'The customer sees your Before photo and can dispute it.'
                : `You won't get the ${fee} for this mow.`}{' '}
              You can still change this until you send the job.
            </p>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <button
                onClick={() => setOgConfirm(null)}
                disabled={ogBusy}
                className="min-h-[48px] rounded-xl border border-slate-300 bg-white font-semibold text-slate-700 disabled:opacity-50"
              >
                Go back
              </button>
              <button
                onClick={async () => {
                  if (ogConfirm === 'yes') await answerYes()
                  else onOvergrownAnswered?.('no')
                  setOgConfirm(null)
                }}
                disabled={ogBusy}
                className={`min-h-[48px] rounded-xl font-bold text-white flex items-center justify-center gap-2 disabled:opacity-50 ${ogConfirm === 'yes' ? 'bg-amber-500 hover:bg-amber-600' : 'bg-[#2E7D46] hover:bg-[#1F5135]'}`}
              >
                {ogBusy && <Loader2 size={18} className="animate-spin" />}
                {ogConfirm === 'yes' ? `Yes, add ${fee}` : 'Yes, no fee'}
              </button>
            </div>
          </div>
        )}
        {ogError && <p className="text-xs text-red-600 mt-2">{ogError}</p>}
      </div>
    )
  }

  if (!step) return null

  return (
    <div className={`rounded-xl border-2 ${st.border} ${st.soft} p-3`}>
      <div className="flex items-start gap-2">
        {step.n && (
          <span className={`w-6 h-6 rounded-full ${st.dot} text-white text-xs font-bold flex items-center justify-center flex-shrink-0`}>
            {step.n}
          </span>
        )}
        <div>
          <p className={`font-bold ${st.text}`}>{step.title}</p>
          <p className={`text-xs mt-0.5 ${st.text} opacity-90`}>{step.detail}</p>
        </div>
      </div>
      {step.button && step.action && (
        <button
          onClick={step.action}
          disabled={busy || step.disabled}
          className={`mt-3 w-full py-3.5 rounded-xl font-bold text-base flex items-center justify-center gap-2 disabled:opacity-50 ${st.button}`}
        >
          {busy ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle size={18} />}
          {step.button}
        </button>
      )}
    </div>
  )
}

function nextStepHint(status: string, hasAfter: boolean, askOvergrown = false, scheduledDate?: string | null): string | null {
  if (askOvergrown) return `Next: is the grass over ${OVERGROWN_HEIGHT_INCHES}"?`
  switch (status) {
    case 'provider_assigned':
    case 'booked': {
      const todayNY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
      const sched = scheduledDate ? String(scheduledDate).slice(0, 10) : null
      return sched && sched > todayNY ? `Next: head over on ${formatProDate(scheduledDate)}` : 'Next: tap “I’m on my way”'
    }
    case 'on_the_way': return 'Next: tap “I’m here”'
    case 'arrived': return 'Next: take the before photo'
    case 'in_progress':
    case 'mowing': return hasAfter ? 'Next: send to customer' : 'Next: take the after photo'
    case 'pending_review': return 'Waiting for customer OK'
    case 'disputed': return 'Fix needed: see details'
    default: return null
  }
}

type OvergrownAnswer = 'yes' | 'no' | null
const OVERGROWN_KEY = (id: string) => `mowlist.overgrownAnswer.${id}`

function readOvergrownAnswer(bookingId: string): OvergrownAnswer {
  try {
    const v = window.localStorage.getItem(OVERGROWN_KEY(bookingId))
    return v === 'yes' || v === 'no' ? v : null
  } catch {
    return null
  }
}

function writeOvergrownAnswer(bookingId: string, a: OvergrownAnswer) {
  try {
    if (a) window.localStorage.setItem(OVERGROWN_KEY(bookingId), a)
    else window.localStorage.removeItem(OVERGROWN_KEY(bookingId))
  } catch {
    // storage off — the question just shows again on reload
  }
}
