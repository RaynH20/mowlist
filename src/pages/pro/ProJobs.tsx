import { Avatar } from '../../lib/avatars'
import EntryFlagChips from '../../components/pro/EntryFlagChips'
import { StandbyToggle } from "../../components/pro/StandbyToggle";
import { useState, useEffect, useRef } from 'react'
import { useLiveRefresh } from '../../lib/useLiveBooking'
import StageLegend from '../../components/StageLegend'
import { getRecentCancellations, cancellationHeadline, type ProCancellation } from '../../components/pro/ProCancellationAlerts'
import { Link, useSearchParams } from 'react-router-dom'
import {
  MapPin, Clock, DollarSign, Check, X, Briefcase, Calendar,
  CheckCircle, ChevronDown, ChevronUp, RefreshCw, Phone, AlertCircle,
  User, Mail, Loader2, ExternalLink, CreditCard, Camera, Image as ImageIcon, FileText,
  Shield, Upload, List as ListIcon, Map as MapIcon, Navigation
} from 'lucide-react'
import { useAuth } from '../../lib/auth-context'
import { acceptJob, declineJob, updateProviderProfile, getProviderProfile } from '../../lib/api'
import {
  getAvailableJobsWithDetails,
  getProAssignedJobsWithDetails,
  getTripFeesForProfile,
  updateBookingProgress,
  markReadyForReview,
  type ProBookingWithDetails
} from '../../lib/proDashboard'
import { serviceTypeLabel, yardSizeLabel } from '../../lib/labels'
import JobPhotoGallery from '../../components/JobPhotoGallery'
import PerServicePhotoUploader from '../../components/PerServicePhotoUploader'
import ProJobCard from '../../components/ProJobCard'
import ProStatusStepper from '../../components/ProStatusStepper'
import AddonBadges from '../../components/AddonBadges'
import { hydrateAddons, calculateProPayout } from '../../lib/addons'
import { claimBooking, formatDistance, isMissingFunctionError, PRO_JOBS_CHANGED_EVENT } from '../../lib/matching'
import { useProLocation } from '../../hooks/useProLocation'
import { parseLocalDate } from '../../lib/dates'
import { formatGateSlope } from '../../lib/equipment'
import { checkGeofence } from '../../lib/geo'
import LazyJobsMap, { MapSheet, type MapPin as JobMapPin } from '../../components/pro/LazyJobsMap'
import { orderStops, buildGoogleRouteUrl, stopAddressText, hasCoords, ROUTE_MAX_STOPS } from '../../lib/proMap'

const FIND_VIEW_KEY = 'mowlist:pro-find-view'
const TODAY_MAP_KEY = 'mowlist:pro-today-map'
function readPref(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function writePref(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode */ }
}

export type ProJobsView = 'today' | 'find' | 'mine'

/**
 * The pro's three job screens share this page:
 *   today – what to do today (next step on each job), standby, stats
 *   find  – the Job Board: open jobs to claim
 *   mine  – every job they've taken, plus recent cancellations
 */
export default function ProJobs({ view = 'today' }: { view?: ProJobsView }) {
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const bookingIdFromUrl = searchParams.get('booking')
  // Auto-expand the booking passed in URL (e.g. from "Manage photos" link)
  const [expandedJob, setExpandedJob] = useState<string | null>(bookingIdFromUrl)
  const [loading, setLoading] = useState(true)
  const [availableJobs, setAvailableJobs] = useState<ProBookingWithDetails[]>([])
  const [assignedJobs, setAssignedJobs] = useState<ProBookingWithDetails[]>([])
  const [isAvailable, setIsAvailable] = useState(true)
  const [actionInProgress, setActionInProgress] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  // Stripe Connect onboarding state — shows a banner if not fully set up
  const [stripeReady, setStripeReady] = useState<boolean | null>(null)
  // Paused after 3 missed jobs, or on probation (migration 57).
  const [accountHold, setAccountHold] = useState<{ paused: boolean; closed: boolean; probationUntil: string | null }>({ paused: false, closed: false, probationUntil: null })
  const [stripeConnectAccountId, setStripeConnectAccountId] = useState<string | null>(null)

  useEffect(() => {
    if (user) fetchJobs()
  }, [user])

  // Refresh when a standby offer is accepted from the pop-up (ProOfferModal).
  useEffect(() => {
    const onChanged = () => { if (user) fetchJobs() }
    window.addEventListener(PRO_JOBS_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(PRO_JOBS_CHANGED_EVENT, onChanged)
  }, [user])

  const [providerProfileId, setProviderProfileId] = useState<string | null>(null)
  const [recentCancels, setRecentCancels] = useState<ProCancellation[]>([])
  const [tripFeeTotal, setTripFeeTotal] = useState(0)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  // Maps: Find Jobs List|Map (remembered), Today map open/closed (remembered)
  const [findMode, setFindModeState] = useState<'list' | 'map'>(() => (readPref(FIND_VIEW_KEY) === 'map' ? 'map' : 'list'))
  const setFindMode = (m: 'list' | 'map') => { setFindModeState(m); writePref(FIND_VIEW_KEY, m) }
  const [todayMapOpen, setTodayMapOpenState] = useState<boolean>(() => readPref(TODAY_MAP_KEY) === '1')
  const setTodayMapOpen = (o: boolean) => { setTodayMapOpenState(o); writePref(TODAY_MAP_KEY, o ? '1' : '0') }
  const [mapSelected, setMapSelected] = useState<string | null>(null)
  const [proGeo, setProGeo] = useState<{ lat: number; lng: number; radiusMiles: number } | null>(null)
  const loadedOnce = useRef(false)
  // Live: when a customer cancels, approves, or reports a problem, this page
  // updates by itself.
  useLiveRefresh('bookings', providerProfileId ? `provider_id=eq.${providerProfileId}` : null, () => { if (user) fetchJobs() })

  const fetchJobs = async () => {
    if (!user) return
    if (!loadedOnce.current) setLoading(true)
    loadedOnce.current = true
    try {
      const [availRes, assignedRes, profileRes] = await Promise.all([
        getAvailableJobsWithDetails(),
        getProAssignedJobsWithDetails(user.id),
        getProviderProfile(user.id),
      ])
      if (availRes.error) console.error('Error loading available jobs:', availRes.error)
      if (assignedRes.error) console.error('Error loading assigned jobs:', assignedRes.error)
      setAvailableJobs(availRes.data || [])
      setAssignedJobs(assignedRes.data || [])
      // Compute Stripe Connect readiness for the banner
      const pd: any = profileRes.data
      if (pd?.id) {
        setProviderProfileId(pd.id)
        const lat = Number(pd.last_lat), lng = Number(pd.last_lng)
        setProGeo(pd.last_lat != null && pd.last_lng != null && isFinite(lat) && isFinite(lng)
          ? { lat, lng, radiusMiles: Number(pd.service_radius_miles) || 15 }
          : null)
        getRecentCancellations(pd.id).then(setRecentCancels).catch(() => {})
        getTripFeesForProfile(pd.id).then((fees) => setTripFeeTotal(fees.reduce((t, f) => t + f.amount, 0))).catch(() => {})
      }
      setAccountHold({
        paused: !!pd?.paused_at,
        closed: !!pd?.paused_at && ['removed', 'probation_no_show'].includes(pd?.pause_reason),
        probationUntil: !pd?.paused_at && pd?.probation_until && new Date(pd.probation_until) > new Date() ? pd.probation_until : null,
      })
      setStripeConnectAccountId(pd?.stripe_connect_account_id || null)
      setStripeReady(
        !!(pd?.stripe_connect_charges_enabled && pd?.stripe_connect_payouts_enabled)
      )
    } catch (error) {
      console.error('Error fetching jobs:', error)
    } finally {
      setLoading(false)
    }
  }

  const showToast = (type: 'success' | 'error', message: string, durationMs: number = 4000) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), durationMs)
  }

  const handleAccept = async (job: ProBookingWithDetails) => {
    if (!user) return
    setActionInProgress(job.id)
    // One-tap claim: atomic on the server, so two pros can't both get it.
    const claim = await claimBooking(job.id)
    if (claim.error && isMissingFunctionError(claim.error)) {
      // Migration 31 not applied yet — use the old accept path.
      const { error } = await acceptJob(user.id, job.id)
      setActionInProgress(null)
      if (error) {
        showToast('error', `Couldn't accept job: ${error.message}`)
        return
      }
      showToast('success', `Accepted ${job.customer_name || 'job'}!`)
      setAvailableJobs(availableJobs.filter(j => j.id !== job.id))
      setAssignedJobs([...assignedJobs, { ...job, booking_status: 'provider_assigned' }])
      return
    }
    if (claim.error) {
      setActionInProgress(null)
      showToast('error', `Couldn't claim job: ${claim.error.message}`)
      return
    }
    if (claim.result === 'not_a_fit') {
      setActionInProgress(null)
      showToast('error', "This job needs equipment that isn't on your profile (e.g. a smaller mower for a narrow gate). Update your equipment in My Profile if that's wrong.", 7000)
      setAvailableJobs(availableJobs.filter(j => j.id !== job.id))
      return
    }
    if (claim.result !== 'claimed') {
      setActionInProgress(null)
      showToast('error', 'Another pro just claimed this job.')
      setAvailableJobs(availableJobs.filter(j => j.id !== job.id))
      return
    }
    showToast('success', 'Job claimed! It\'s in My Jobs.')
    // Re-fetch so the claimed job shows the full address + customer details.
    await fetchJobs()
    setActionInProgress(null)
  }

  const handleDecline = async (job: ProBookingWithDetails) => {
    if (!user) return
    setActionInProgress(job.id)
    const { error } = await declineJob(user.id, job.id)
    setActionInProgress(null)
    if (error) {
      showToast('error', `Couldn't decline: ${error.message}`)
      return
    }
    showToast('success', 'Job declined.')
    setAvailableJobs(availableJobs.filter(j => j.id !== job.id))
  }

  const handleProgressUpdate = async (job: ProBookingWithDetails, newStatus: 'on_the_way' | 'arrived' | 'in_progress' | 'completed') => {
    setActionInProgress(job.id)
    // Geofence check: only when marking complete
    if (newStatus === 'completed') {
      // Pull the customer's address coordinates (might be on job.address_* or via the booking's address_id)
      const customerLat = (job as any).address_latitude
      const customerLng = (job as any).address_longitude
      const proLat = (job as any).pro_lat
      const proLng = (job as any).pro_lng
      const proPingedAt = (job as any).pro_pinged_at || (lastPingAt ? new Date(lastPingAt).toISOString() : null)

      if (customerLat == null || customerLng == null) {
        // Address wasn't geocoded (legacy booking). Allow but warn.
        console.warn('Customer address not geocoded — skipping geofence check for booking', job.id)
      } else {
        const geofence = checkGeofence({
          customerLat,
          customerLng,
          proLat,
          proLng,
          proPingedAt,
        })
        if (!geofence.ok) {
          setActionInProgress(null)
          showToast('error', geofence.message, 8000)
          return
        }
        // Optional: log the distance for analytics
        console.log(`Geofence OK: ${geofence.distanceMeters?.toFixed(0)}m from job site`)
      }
    }
    const { error } = await updateBookingProgress(job.id, newStatus)
    setActionInProgress(null)
    if (error) {
      showToast('error', `Couldn't update: ${error.message}`)
      return
    }
    const label = {
      on_the_way: "You're on the way!",
      arrived: 'Marked as arrived.',
      in_progress: 'Job in progress.',
      completed: 'Marked complete! Great work.',
    }[newStatus]
    showToast('success', label)
    setAssignedJobs(
      assignedJobs.map(j => (j.id === job.id ? { ...j, booking_status: newStatus, completed_at: newStatus === 'completed' ? new Date().toISOString() : j.completed_at } : j))
    )
  }

  // Pro marks the job as done — validates all required photos are uploaded
  // and transitions to 'pending_review' (24h customer escrow window).
  const handleMarkReadyForReview = async (job: ProBookingWithDetails) => {
    setActionInProgress(job.id)
    const { error, missing } = await markReadyForReview(job.id)
    setActionInProgress(null)
    if (error) {
      if (missing && missing.length > 0) {
        showToast('error', `Missing photos: ${missing.join(', ')}`, 10000)
      } else {
        showToast('error', error.message, 8000)
      }
      return
    }
    showToast('success', 'Marked ready for review! Customer has 24h to approve.', 6000)
    setAssignedJobs(
      assignedJobs.map(j => (j.id === job.id ? { ...j, booking_status: 'pending_review' as const } : j))
    )
  }

  const toggleAvailability = async () => {
    const next = !isAvailable
    setIsAvailable(next)
    if (user) {
      await updateProviderProfile(user.id, { is_available: next } as any)
      showToast('success', next ? 'You are now accepting jobs' : 'You are paused — no new jobs will be assigned')
    }
  }

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return 'TBD'
    try {
      const d = parseLocalDate(dateStr)
      return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    } catch {
      return dateStr
    }
  }

  const formatAddress = (job: ProBookingWithDetails) => {
    const parts = [job.address_line, job.address_city, job.address_state].filter(Boolean)
    return parts.join(', ') || 'Address unavailable'
  }

  // Filter assigned jobs into active vs done
  const activeAssigned = assignedJobs.filter(j => j.booking_status !== 'completed')
  const completedAssigned = assignedJobs.filter(j => j.booking_status === 'completed')

  // The "active" booking (in service right now) is the one whose status is
  // on_the_way, arrived, or in_progress. We use this to drive live tracking
  // and the geofence check.
  const ACTIVE_STATUSES = ['on_the_way', 'arrived', 'in_progress']
  const activeBooking = assignedJobs.find(j => ACTIVE_STATUSES.includes(j.booking_status as string))
  const activeBookingId = activeBooking?.id || null

  // Start live location tracking while there's an active booking
  const {
    isTracking: isLocationTracking,
    permissionGranted: locationPermission,
    error: locationError,
    lastPingAt: lastPingAt,
  } = useProLocation({ bookingId: activeBookingId, intervalMs: 30_000 })

  // Stats
const openJobs = availableJobs;
  const todayStr = new Date().toLocaleDateString('en-CA')
  // Today: anything happening now or waiting on the pro, plus jobs dated today (or overdue).
  const todayJobs = activeAssigned.filter((j) =>
    ['on_the_way', 'arrived', 'in_progress', 'disputed'].includes(j.booking_status as string) ||
    (!!j.scheduled_date && j.scheduled_date <= todayStr && j.booking_status !== 'pending_review')
  )
  // Plain time groups so a pro never has to work out what's past, now or next.
  const isNow = (j: ProBookingWithDetails) => ['on_the_way', 'arrived', 'in_progress', 'mowing'].includes(j.booking_status as string)
  const isBooked = (j: ProBookingWithDetails) => ['provider_assigned', 'booked'].includes(j.booking_status as string)
  const groups = {
    now: activeAssigned.filter(isNow),
    fix: activeAssigned.filter((j) => j.booking_status === 'disputed'),
    overdue: activeAssigned.filter((j) => isBooked(j) && !!j.scheduled_date && j.scheduled_date < todayStr),
    today: activeAssigned.filter((j) => isBooked(j) && j.scheduled_date === todayStr),
    coming: activeAssigned
      .filter((j) => isBooked(j) && (!j.scheduled_date || j.scheduled_date > todayStr))
      .sort((a, b) => String(a.scheduled_date || '9999').localeCompare(String(b.scheduled_date || '9999'))),
    waiting: activeAssigned.filter((j) => j.booking_status === 'pending_review'),
    done: [...completedAssigned].sort((a, b) =>
      String(b.completed_at || b.scheduled_date || '').localeCompare(String(a.completed_at || a.scheduled_date || ''))),
  }
  const nextJob = activeAssigned
    .filter((j) => j.booking_status === 'provider_assigned' && j.scheduled_date && j.scheduled_date > todayStr)
    .sort((a, b) => String(a.scheduled_date).localeCompare(String(b.scheduled_date)))[0]

  // ---- Find Jobs map: APPROXIMATE pins only (migration 39). Never the house.
  const findPins: JobMapPin[] = openJobs
    .filter((j) => j.approx_lat != null && j.approx_lng != null && isFinite(Number(j.approx_lat)) && isFinite(Number(j.approx_lng)))
    .map((j) => {
      const pay = j.provider_payout_amount ?? calculateProPayout(j.estimated_price)
      return {
        id: j.id,
        lat: Number(j.approx_lat),
        lng: Number(j.approx_lng),
        kind: 'payout' as const,
        label: `$${Math.round(pay)}`,
        title: `$${Math.round(pay)} job${j.address_city ? ` near ${j.address_city}` : ''}, ${formatDate(j.scheduled_date)}`,
        approximate: true,
      }
    })
  const findNoPin = openJobs.length - findPins.length
  const selectedFindJob = view === 'find' && findMode === 'map' ? openJobs.find((j) => j.id === mapSelected) : undefined

  // ---- Today map: the pro's own jobs, EXACT pins (they're assigned).
  const todayStops = orderStops([...groups.now, ...groups.fix, ...groups.overdue, ...groups.today], todayStr)
  const weekEnd = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return d.toLocaleDateString('en-CA') })()
  const weekStops = orderStops(groups.coming.filter((j) => !!j.scheduled_date && j.scheduled_date > todayStr && j.scheduled_date <= weekEnd), todayStr)
  const todayPins: JobMapPin[] = [
    ...weekStops.filter(hasCoords).map((j) => ({
      id: j.id,
      lat: Number(j.address_latitude),
      lng: Number(j.address_longitude),
      kind: 'later' as const,
      label: shortWeekday(j.scheduled_date),
      title: `${formatDate(j.scheduled_date)}: ${stopAddressText(j)}`,
    })),
    ...todayStops.map((j, i) => ({ j, n: i + 1 })).filter(({ j }) => hasCoords(j)).map(({ j, n }) => ({
      id: j.id,
      lat: Number(j.address_latitude),
      lng: Number(j.address_longitude),
      kind: (isNow(j) ? 'now' : j.booking_status === 'disputed' || (!!j.scheduled_date && j.scheduled_date < todayStr) ? 'problem' : 'stop') as JobMapPin['kind'],
      label: String(n),
      title: `Stop ${n}: ${stopAddressText(j)}`,
    })),
  ]
  const todayNoPin = todayStops.length + weekStops.length - todayPins.length
  const routeUrl = buildGoogleRouteUrl(todayStops)
  const selectedTodayJob = view === 'today' && todayMapOpen ? [...todayStops, ...weekStops].find((j) => j.id === mapSelected) : undefined

  if (loading) {
    return (
      <div className="p-4 md:p-6 flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <Loader2 size={32} className="animate-spin text-[#2E7D46] mx-auto mb-3" />
          <p className="text-slate-500">Loading jobs…</p>
        </div>
      </div>
    )
  }

  // ?booking=<id> → show just that one job, so a pro (or a support link)
  // can go straight to it instead of hunting through the whole list.
  const focusedJob = bookingIdFromUrl ? assignedJobs.find((j) => j.id === bookingIdFromUrl) : undefined
  if (bookingIdFromUrl && focusedJob) {
    return (
      <div className="p-4 md:p-6 max-w-3xl">
        {toast && (
          <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg text-white font-medium ${toast.type === 'success' ? 'bg-[#2E7D46]' : 'bg-red-500'}`}>
            {toast.message}
          </div>
        )}
        <Link to="/pro/jobs" className="inline-block text-sm text-slate-500 hover:text-[#1F5135] mb-4">← My Jobs</Link>
        <ProJobCard
          job={focusedJob}
          expanded
          onToggle={() => {}}
          onUpdate={handleProgressUpdate}
          onMarkReadyForReview={handleMarkReadyForReview}
          actionInProgress={actionInProgress === focusedJob.id}
          onPhotoUploaded={() => fetchJobs()}
        />
      </div>
    )
  }

  const renderGroup = (
    key: string,
    title: string,
    hint: string,
    jobs: ProBookingWithDetails[],
    dot: string,
    opts: { collapsedByDefault?: boolean } = {}
  ) => {
    if (jobs.length === 0) return null
    const open = !opts.collapsedByDefault || openGroups[key]
    return (
      <section key={key} className="mb-6">
        <button
          onClick={() => opts.collapsedByDefault && setOpenGroups((g) => ({ ...g, [key]: !g[key] }))}
          className="w-full flex items-center gap-2 mb-2 text-left"
        >
          <span className={`w-2.5 h-2.5 rounded-full ${dot}`} />
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
          <span className="text-xs font-semibold text-slate-500 bg-slate-100 rounded-full px-2 py-0.5">{jobs.length}</span>
          {opts.collapsedByDefault && (
            <span className="ml-auto text-xs font-semibold text-[#1F5135]">{open ? 'Hide' : 'Show'}</span>
          )}
        </button>
        <p className="text-xs text-slate-500 mb-3">{hint}</p>
        {open && (
          <div className="space-y-3">
            {jobs.map((job) => (
              <ProJobCard
                key={job.id}
                job={job}
                expanded={expandedJob === job.id}
                onToggle={() => setExpandedJob(expandedJob === job.id ? null : job.id)}
                onUpdate={handleProgressUpdate}
                onMarkReadyForReview={handleMarkReadyForReview}
                actionInProgress={actionInProgress === job.id}
                onPhotoUploaded={() => fetchJobs()}
              />
            ))}
          </div>
        )}
      </section>
    )
  }

  const cancelledList = recentCancels.length > 0 && (
    <section className="mb-6">
      <div className="flex items-center gap-2 mb-2">
        <span className="w-2.5 h-2.5 rounded-full bg-slate-400" />
        <h2 className="text-base font-bold text-slate-900">Cancelled</h2>
        <span className="text-xs font-semibold text-slate-500 bg-slate-100 rounded-full px-2 py-0.5">{recentCancels.length}</span>
      </div>
      <p className="text-xs text-slate-500 mb-3">Off your schedule. Shown for 24 hours.</p>
      <div className="space-y-2">
        {recentCancels.map((c) => (
          <div key={c.id} className="bg-slate-50 border border-slate-200 border-l-4 border-l-slate-400 rounded-lg p-3 flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-700">{cancellationHeadline(c)}</p>
              {c.where && <p className="text-xs text-slate-500">{c.where}</p>}
            </div>
            {(c.cancellation_fee || 0) > 0 && (
              <p className="text-xs font-bold text-green-700 flex-shrink-0">+${(c.cancellation_fee || 0).toFixed(2)} trip fee</p>
            )}
          </div>
        ))}
      </div>
    </section>
  )

  return (
    <div className="p-4 md:p-6">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-[1200] px-4 py-3 rounded-lg shadow-lg text-white font-medium animate-pulse ${
            toast.type === 'success' ? 'bg-[#2E7D46]' : 'bg-red-500'
          }`}
        >
          {toast.message}
        </div>
      )}

      {accountHold.paused && (
        <div className="bg-red-50 border-2 border-red-200 rounded-xl p-4 mb-6">
          <p className="font-bold text-red-900">{accountHold.closed ? 'Your pro account is closed' : 'Your pro account is paused'}</p>
          <p className="text-sm text-red-800 mt-1">
            {accountHold.closed
              ? 'You can’t take new jobs. Money you’ve already earned is still paid out. Questions? Write contact@mowlist.com.'
              : 'You missed 3 jobs in 90 days, so you can’t take new jobs while we review your account. Money you’ve already earned is still paid out. We’ll email you soon.'}
          </p>
        </div>
      )}
      {accountHold.probationUntil && (
        <div className="bg-amber-50 border-2 border-amber-200 rounded-xl p-4 mb-6">
          <p className="font-bold text-amber-900">You’re on probation</p>
          <p className="text-sm text-amber-800 mt-1">
            Until {new Date(accountHold.probationUntil).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. One more missed job and your account is closed. Can’t make a job? Hand it back before the day. That never counts against you.
          </p>
        </div>
      )}

      {/* Stripe Connect onboarding banner — shown when pro isn't fully set up */}
      {stripeReady === false && (
        <Link
          to="/pro/profile"
          className="block bg-gradient-to-r from-amber-50 to-yellow-50 border-2 border-amber-200 rounded-xl p-4 mb-6 hover:border-amber-300 transition-colors"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-amber-500 rounded-full flex items-center justify-center flex-shrink-0">
              <CreditCard className="text-white" size={20} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-amber-900 text-sm">
                {stripeConnectAccountId
                  ? 'Finish your Stripe setup to start earning'
                  : 'Set up payouts to start accepting jobs'}
              </p>
              <p className="text-xs text-amber-800 mt-1">
                {stripeConnectAccountId
                  ? "You've started Stripe onboarding but haven't finished yet. Complete it to receive payments."
                  : "MowList uses Stripe to pay you directly. It takes about 3 minutes — you'll need your bank account and ID."}
              </p>
            </div>
            <ExternalLink className="text-amber-600 flex-shrink-0" size={18} />
          </div>
        </Link>
      )}

      <h1 className="text-2xl font-bold text-slate-900 mb-4">
        {view === 'today' ? 'Today' : view === 'find' ? 'Find Jobs' : 'My Jobs'}
      </h1>

      {/* Standby: get live 60-second job offers nearby */}
      {view !== 'mine' && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-4 mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-slate-900">Standby</h2>
            <p className="text-xs text-slate-500 mt-1">Turn on to get live job offers near you. You have 60 seconds to accept each one.</p>
          </div>
          <StandbyToggle />
        </div>
      )}
      {activeBookingId && (
        <div className={`rounded-xl border p-3 mb-6 flex items-start gap-3 ${
          locationPermission === false
            ? 'bg-red-50 border-red-200'
            : isLocationTracking
            ? 'bg-green-50 border-green-200'
            : 'bg-amber-50 border-amber-200'
        }`}>
          <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
            locationPermission === false
              ? 'bg-red-500'
              : isLocationTracking
              ? 'bg-[#2E7D46]'
              : 'bg-amber-500'
          }`}>
            <MapPin className="text-white" size={16} />
          </div>
          <div className="flex-1 min-w-0">
            <p className={`text-sm font-semibold ${
              locationPermission === false
                ? 'text-red-900'
                : isLocationTracking
                ? 'text-green-900'
                : 'text-amber-900'
            }`}>
              {locationPermission === false
                ? 'Location required to mark jobs complete'
                : isLocationTracking
                ? 'Live location sharing is on'
                : 'Waiting for location…'}
            </p>
            <p className={`text-xs mt-0.5 ${
              locationPermission === false
                ? 'text-red-700'
                : isLocationTracking
                ? 'text-green-700'
                : 'text-amber-700'
            }`}>
              {locationPermission === false
                ? 'Turn on location in your browser to continue. We use it to verify you\'re at the job site.'
                : isLocationTracking
                ? 'Your customer can see where you are. We\'ll verify you\'re at the address when you mark complete.'
                : locationError || 'Please allow location access when prompted.'}
            </p>
          </div>
          {isLocationTracking && (
            <span className="text-xs text-green-700 font-medium flex-shrink-0 flex items-center gap-1">
              <span className="w-2 h-2 bg-[#2E7D46] rounded-full animate-pulse" />
              Live
            </span>
          )}
        </div>
      )}

      {/* (Counts and money live on the Earnings tab, to keep Today focused.) */}

      {/* Today: only what needs doing now or today */}
      {view === 'today' && (
        <div className="mb-8">
          {renderGroup('now', 'Happening now', 'Finish these first. Follow the numbered step on the job.', groups.now, 'bg-violet-600')}
          {renderGroup('fix', 'Fix needed', 'The customer reported a problem. Open the job to see what.', groups.fix, 'bg-red-600')}
          {renderGroup('overdue', 'Overdue', 'The date has passed. Go today, or tap “Can’t make this one?” to hand it back.', groups.overdue, 'bg-red-600')}
          {renderGroup('today', 'Today', 'Tap “I’m on my way” when you leave.', groups.today, 'bg-blue-600')}
          {groups.now.length + groups.fix.length + groups.overdue.length + groups.today.length === 0 && (
            <div className="text-center py-10 bg-white rounded-xl border border-slate-100">
              <p className="font-semibold text-slate-900">Nothing to do today</p>
              {nextJob ? (
                <p className="text-sm text-slate-500 mt-1">
                  Next up: {formatDate(nextJob.scheduled_date)}{nextJob.address_city ? ` in ${nextJob.address_city}` : ''}.{' '}
                  <Link to="/pro/jobs" className="font-semibold text-[#1F5135]">See My Jobs</Link>
                </p>
              ) : groups.coming.length > 0 ? (
                <p className="text-sm text-slate-500 mt-1">
                  You have {groups.coming.length} upcoming job{groups.coming.length === 1 ? '' : 's'}.{' '}
                  <Link to="/pro/jobs" className="font-semibold text-[#1F5135]">See My Jobs</Link>
                </p>
              ) : (
                <p className="text-sm text-slate-500 mt-1">
                  <Link to="/pro/available" className="font-semibold text-[#1F5135]">Find jobs near you</Link>
                </p>
              )}
            </div>
          )}
          {todayStops.length + weekStops.length > 0 && (
            <section className="mt-2 mb-4 bg-white rounded-xl border border-slate-100 shadow-sm p-3">
              <div className="flex items-center gap-2">
                <MapIcon size={18} className="text-[#1F5135]" />
                <h2 className="text-base font-bold text-slate-900">Map</h2>
                <span className="text-xs text-slate-500">
                  {todayStops.length} today{weekStops.length > 0 ? ` · ${weekStops.length} this week` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setTodayMapOpen(!todayMapOpen)}
                  aria-expanded={todayMapOpen}
                  className="ml-auto min-h-[44px] px-3 text-sm font-semibold text-[#1F5135]"
                >
                  {todayMapOpen ? 'Hide map' : 'Show map'}
                </button>
              </div>
              {routeUrl && (
                <a
                  href={routeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm flex items-center justify-center gap-2"
                >
                  <Navigation size={16} /> Open route in Google Maps
                  {todayStops.length > ROUTE_MAX_STOPS && <span className="font-normal">(next {ROUTE_MAX_STOPS} stops)</span>}
                </a>
              )}
              {todayMapOpen && (
                <div className="mt-3">
                  <LazyJobsMap
                    pins={todayPins}
                    selectedId={mapSelected}
                    onSelect={(id) => { setMapSelected(id); setExpandedJob(id) }}
                    heightClass="h-[50vh]"
                    ariaLabel="Map of your jobs"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                    <span className="flex items-center gap-1.5"><span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center">1</span> Today, in order</span>
                    {weekStops.length > 0 && (
                      <span className="flex items-center gap-1.5"><span className="w-4 h-4 rounded-full bg-blue-100 border border-blue-300" /> Next 7 days</span>
                    )}
                    <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-blue-600 ring-2 ring-white shadow" /> You</span>
                  </div>
                  {todayNoPin > 0 && (
                    <p className="mt-1 text-xs text-slate-500">
                      {todayNoPin} job{todayNoPin === 1 ? '' : 's'} without a map location {todayNoPin === 1 ? 'is' : 'are'} in the list.
                    </p>
                  )}
                </div>
              )}
            </section>
          )}
          {openJobs.length > 0 && (
            <Link to="/pro/available" className="mt-4 block rounded-xl border-2 border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              {openJobs.length} open job{openJobs.length === 1 ? '' : 's'} near you. Find Jobs →
            </Link>
          )}
        </div>
      )}

      {/* Job Board — open jobs to claim */}
      {view === 'find' && (
      <div className="mb-8">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-lg font-semibold text-slate-900">
            Job Board {!isAvailable && <span className="text-sm font-normal text-slate-500">(paused)</span>}
          </h2>
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1" role="group" aria-label="Show jobs as">
            {([
              { id: 'list', label: 'List', Icon: ListIcon },
              { id: 'map', label: 'Map', Icon: MapIcon },
            ] as const).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => { setFindMode(id); setMapSelected(null) }}
                aria-pressed={findMode === id}
                className={`min-h-[44px] min-w-[64px] px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  findMode === id ? 'bg-[#2E7D46] text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon size={16} /> {label}
              </button>
            ))}
          </div>
        </div>
        {openJobs.length === 0 ? (
          <div className="text-center py-12 bg-white rounded-xl border border-slate-100">
            <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Briefcase size={32} className="text-slate-400" />
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mb-2">
              {isAvailable ? 'No jobs available right now' : 'You are paused'}
            </h3>
            <p className="text-slate-500 max-w-sm mx-auto">
              {isAvailable
                ? "We'll show new jobs here as they come in. Check back soon!"
                : 'Toggle "Go online" above to start seeing and accepting jobs again.'}
            </p>
          </div>
        ) : findMode === 'map' ? (
          <div>
            <LazyJobsMap
              pins={findPins}
              selectedId={mapSelected}
              onSelect={setMapSelected}
              serviceArea={proGeo}
              ariaLabel="Map of open jobs"
            />
            <p className="mt-2 text-xs text-slate-500">
              Pins show the general area (within about ¼ mile). You get the exact address after you claim.
              {proGeo && ' The dashed circle is how far you travel.'}
            </p>
            {findNoPin > 0 && (
              <button
                type="button"
                onClick={() => setFindMode('list')}
                className="mt-2 w-full min-h-[44px] rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-700 px-3"
              >
                {findNoPin} job{findNoPin === 1 ? '' : 's'} without a map location {findNoPin === 1 ? 'is' : 'are'} in the list →
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {openJobs.map((job) => (
              <AvailableJobCard
                key={job.id}
                job={job}
                expanded={expandedJob === job.id}
                onToggle={() => setExpandedJob(expandedJob === job.id ? null : job.id)}
                onAccept={() => handleAccept(job)}
                onDecline={() => handleDecline(job)}
                actionInProgress={actionInProgress === job.id}
                formatDate={formatDate}
                formatAddress={formatAddress}
              />
            ))}
          </div>
        )}
      </div>

      )}

      {/* My Jobs — every job, in plain time groups */}
      {view === 'mine' && (
        <div className="mb-8">
          {renderGroup('now', 'Happening now', 'Finish these first.', groups.now, 'bg-violet-600')}
          {renderGroup('fix', 'Fix needed', 'The customer reported a problem.', groups.fix, 'bg-red-600')}
          {renderGroup('overdue', 'Overdue', 'The date has passed. Go today, or hand it back.', groups.overdue, 'bg-red-600')}
          {renderGroup('today', 'Today', 'Scheduled for today.', groups.today, 'bg-blue-600')}
          {renderGroup('coming', 'Coming up', 'Booked and waiting for their day.', groups.coming, 'bg-blue-600')}
          {renderGroup('waiting', 'Waiting for customer OK', 'Done and sent. Approves by itself after 24 hours, then you’re paid.', groups.waiting, 'bg-orange-500')}
          {cancelledList}
          {renderGroup('done', 'Done and paid', 'Finished jobs. Full history is in Earnings.', groups.done, 'bg-green-600', { collapsedByDefault: true })}
          {activeAssigned.length === 0 && completedAssigned.length === 0 && recentCancels.length === 0 && (
            <div className="text-center py-10 bg-white rounded-xl border border-slate-100">
              <p className="font-semibold text-slate-900">No jobs yet</p>
              <p className="text-sm text-slate-500 mt-1"><Link to="/pro/available" className="font-semibold text-[#1F5135]">Find jobs near you</Link></p>
            </div>
          )}
        </div>
      )}

      {/* Tapped a pin → the same job card, in a bottom sheet */}
      <MapSheet open={!!selectedFindJob} onClose={() => setMapSelected(null)} title="Open job">
        {selectedFindJob && (
          <AvailableJobCard
            job={selectedFindJob}
            expanded={expandedJob === selectedFindJob.id}
            onToggle={() => setExpandedJob(expandedJob === selectedFindJob.id ? null : selectedFindJob.id)}
            onAccept={() => handleAccept(selectedFindJob)}
            onDecline={() => handleDecline(selectedFindJob)}
            actionInProgress={actionInProgress === selectedFindJob.id}
            formatDate={formatDate}
            formatAddress={formatAddress}
          />
        )}
      </MapSheet>
      <MapSheet open={!!selectedTodayJob} onClose={() => setMapSelected(null)} title={selectedTodayJob && todayStops.includes(selectedTodayJob) ? `Stop ${todayStops.indexOf(selectedTodayJob) + 1} of ${todayStops.length}` : 'Coming up'}>
        {selectedTodayJob && (
          <ProJobCard
            job={selectedTodayJob}
            expanded={expandedJob === selectedTodayJob.id}
            onToggle={() => setExpandedJob(expandedJob === selectedTodayJob.id ? null : selectedTodayJob.id)}
            onUpdate={handleProgressUpdate}
            onMarkReadyForReview={handleMarkReadyForReview}
            actionInProgress={actionInProgress === selectedTodayJob.id}
            onPhotoUploaded={() => fetchJobs()}
          />
        )}
      </MapSheet>
    </div>
  )
}

/** "Tue" for a YYYY-MM-DD date. */
function shortWeekday(dateStr: string | null): string {
  if (!dateStr) return '•'
  try {
    return parseLocalDate(dateStr).toLocaleDateString('en-US', { weekday: 'short' })
  } catch {
    return '•'
  }
}

function AvailableJobCard({
  job, expanded, onToggle, onAccept, onDecline, actionInProgress, formatDate, formatAddress,
}: {
  job: ProBookingWithDetails
  expanded: boolean
  onToggle: () => void
  onAccept: () => void
  onDecline: () => void
  actionInProgress: boolean
  formatDate: (d: string | null) => string
  formatAddress: (j: ProBookingWithDetails) => string
}) {
  const payout = job.provider_payout_amount ?? calculateProPayout(job.estimated_price)
  const isRecurring = job.service_frequency && job.service_frequency !== 'one_time'
  const distanceLabel = formatDistance(job.distance_miles)
  const accessLabel = formatGateSlope(job.gate_access, job.steep_slope)
  // Same left-border status colors as ProJobCard / CustomerJobCard.
  const statusBorder = job.booking_status === 'searching_failed' ? 'border-l-orange-400' : 'border-l-orange-500'

  return (
    <div className={`bg-white rounded-2xl shadow-sm border border-slate-100 border-l-4 ${statusBorder} overflow-hidden`}>
      {/* Card Header - Payout Emphasized */}
      <div className="bg-gradient-to-r from-green-500 to-emerald-600 p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-green-100 text-xs font-medium">Your Payout</p>
            <p className="text-white text-3xl font-bold">${payout.toFixed(2)}</p>
          </div>
          <div className="text-right">
            {isRecurring && (
              <div className="flex items-center gap-1 text-green-100 text-xs mb-1 justify-end">
                <RefreshCw size={12} /> Recurring ({job.service_frequency})
              </div>
            )}
            <p className="text-white/80 text-sm">Customer pays ${job.estimated_price.toFixed(2)}</p>
          </div>
        </div>
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3">
            <Avatar url={job.customer_avatar_url} name={job.customer_name || 'Customer'} tone="light" className="w-10 h-10" textClass="text-sm" emojiClass="text-xl" />
            <div>
              <h3 className="text-lg font-semibold text-slate-900">{job.customer_name || 'New lawn job'}</h3>
              <div className="flex items-center gap-1 text-slate-500 text-sm mt-1">
                <MapPin size={14} />
                {formatAddress(job)}
              </div>
            </div>
          </div>
          <button
            onClick={onToggle}
            className="text-[#2E7D46] text-sm font-medium flex items-center gap-1 min-h-[44px] -my-2 flex-shrink-0"
          >
            {expanded ? 'Hide details' : 'View details'}
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <span className="bg-slate-100 text-slate-700 px-3 py-1 rounded-full text-xs font-medium">
            {serviceTypeLabel(job.service_type)}
          </span>
          <span className="bg-blue-50 text-blue-700 px-3 py-1 rounded-full text-xs font-medium">
            {yardSizeLabel(job.yard_size_category)}
          </span>
          <span className="bg-green-50 text-green-700 px-3 py-1 rounded-full text-xs font-medium">
            {formatDate(job.scheduled_date)} · {job.scheduled_time_window || 'Time TBD'}
          </span>
          {distanceLabel && (
            <span className="bg-amber-50 text-amber-700 px-3 py-1 rounded-full text-xs font-medium flex items-center gap-1">
              <MapPin size={12} /> {distanceLabel}
            </span>
          )}
          {accessLabel && (
            <span className="bg-amber-50 text-amber-800 border border-amber-200 px-3 py-1 rounded-full text-xs font-semibold">
              {accessLabel}
            </span>
          )}
          <EntryFlagChips
            className="contents"
            petsInYard={job.has_pets_in_yard}
            lockedGate={job.has_locked_gate}
            overgrown={job.customer_says_overgrown}
          />
        </div>

        {/* Add-ons the customer selected (lawn mowing only) */}
        {Array.isArray((job as any).selected_addons) && (job as any).selected_addons.length > 0 && (
          <div className="mb-4">
            <p className="text-xs text-slate-500 mb-1.5">Customer add-ons</p>
            <AddonBadges selectedAddons={(job as any).selected_addons} variant="chips" />
          </div>
        )}

        {expanded && (
          <div className="mt-4 pt-4 border-t border-slate-100 space-y-3">
            {job.notes && (
              <div className="flex items-start gap-2">
                <AlertCircle size={16} className="text-amber-500 mt-0.5 flex-shrink-0" />
                <div>
                  <p className="text-xs text-slate-500">Special Instructions</p>
                  <p className="text-sm text-slate-700 whitespace-pre-line">{job.notes}</p>
                </div>
              </div>
            )}
            {job.customer_phone && (
              <div className="flex items-center gap-2">
                <Phone size={16} className="text-slate-400" />
                <a href={`tel:${job.customer_phone}`} className="text-sm text-blue-600 hover:underline">
                  {job.customer_phone}
                </a>
              </div>
            )}
            {job.customer_email && (
              <div className="flex items-center gap-2">
                <Mail size={16} className="text-slate-400" />
                <a href={`mailto:${job.customer_email}`} className="text-sm text-blue-600 hover:underline">
                  {job.customer_email}
                </a>
              </div>
            )}
            <div className="flex items-start gap-2 pt-2">
              <ExternalLink size={14} className="text-slate-400 mt-0.5" />
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(formatAddress(job))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-blue-600 hover:underline"
              >
                Open in Google Maps
              </a>
            </div>
          </div>
        )}

        <div className="flex gap-3 mt-4">
          <button
            onClick={onAccept}
            disabled={actionInProgress}
            className="flex-1 bg-[#2E7D46] text-white py-3 rounded-xl font-semibold hover:bg-[#1F5135] transition-colors flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
          >
            {actionInProgress ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
            Claim
          </button>
          <button
            onClick={onDecline}
            disabled={actionInProgress}
            className="flex-1 border border-slate-300 text-slate-600 py-3 rounded-xl font-medium hover:bg-slate-50 transition-colors flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50"
          >
            <X size={18} /> Decline
          </button>
        </div>
      </div>
    </div>
  )
}

// NOTE: the old in-file `AssignedJobCard` was removed on 2026-08-18. It had been
// dead since assigned jobs moved to the shared <ProJobCard> component, and it
// still referenced a `fetchJobs` that does not exist in its scope — so anyone
// re-enabling it would have hit a ReferenceError on photo upload.


function getStatusInfo(status: string): { label: string; bgClass: string; badgeClass: string } {
  switch (status) {
    case 'provider_assigned':
      return {
        label: 'Confirmed',
        bgClass: 'bg-gradient-to-r from-green-50 to-emerald-50 border-b border-green-100',
        badgeClass: 'bg-green-100 text-green-700',
      }
    case 'on_the_way':
      return {
        label: 'On the way',
        bgClass: 'bg-gradient-to-r from-blue-50 to-sky-50 border-b border-blue-100',
        badgeClass: 'bg-blue-100 text-blue-700',
      }
    case 'arrived':
      return {
        label: 'Arrived',
        bgClass: 'bg-gradient-to-r from-amber-50 to-yellow-50 border-b border-amber-100',
        badgeClass: 'bg-amber-100 text-amber-700',
      }
    case 'in_progress':
      return {
        label: 'In progress',
        bgClass: 'bg-gradient-to-r from-green-50 to-emerald-50 border-b border-green-100',
        badgeClass: 'bg-green-100 text-green-700',
      }
    case 'completed':
      return {
        label: 'Completed',
        bgClass: 'bg-gradient-to-r from-slate-50 to-gray-50 border-b border-slate-100',
        badgeClass: 'bg-slate-200 text-slate-700',
      }
    default:
      return {
        label: status,
        bgClass: 'bg-slate-50',
        badgeClass: 'bg-slate-100 text-slate-600',
      }
  }
}

function getNextStep(currentStatus: string): { action: 'on_the_way' | 'arrived' | 'in_progress' | 'completed'; label: string } | null {
  switch (currentStatus) {
    case 'provider_assigned':
      return { action: 'on_the_way', label: "I'm on the way" }
    case 'on_the_way':
      return { action: 'arrived', label: "I've arrived" }
    case 'arrived':
      return { action: 'in_progress', label: 'Start work' }
    case 'in_progress':
      return { action: 'completed', label: 'Mark complete' }
    default:
      return null
  }
}
