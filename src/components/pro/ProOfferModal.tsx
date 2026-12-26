import EntryFlagChips from './EntryFlagChips'
import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../lib/auth-context'
import { Check, X, Clock, MapPin, DollarSign, Loader2, Calendar, Navigation, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import {
  getMyActiveOffer,
  respondToOffer,
  expireStaleOffers,
  formatDistance,
  PRO_JOBS_CHANGED_EVENT,
  type ActiveOffer,
} from '../../lib/matching'
import { yardSizeLabel, serviceTypeLabel } from '../../lib/labels'
import { formatGateSlope } from '../../lib/equipment'
import AddonBadges from '../AddonBadges'

const OFFER_WINDOW_SECONDS = 60
const POLL_MS = 8000

function formatOfferDate(iso: string | null): string {
  if (!iso) return 'Date TBD'
  try {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  } catch {
    return iso
  }
}

/**
 * ProOfferModal — the 60-second "Uber-style" job offer pop-up for pros on
 * standby. Mounted once in ProLayout so it appears on every pro page.
 *
 * All decisions happen in the database (migration 31):
 *   - respond_to_offer(accept)  → assigns the job atomically
 *   - respond_to_offer(decline) → next-closest standby pro gets it
 *   - expire_stale_offers       → same as decline when the timer runs out
 */
export function ProOfferModal() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [offer, setOffer] = useState<ActiveOffer | null>(null)
  const [timeLeft, setTimeLeft] = useState<number>(OFFER_WINDOW_SECONDS)
  const [processing, setProcessing] = useState<boolean>(false)
  const [providerProfileId, setProviderProfileId] = useState<string | null>(null)
  const expiredHandledRef = useRef<string | null>(null)
  // Ref (not state) so the poller doesn't re-subscribe every time we click.
  const processingRef = useRef(false)

  const loadOffer = useCallback(async () => {
    const { offer: next, error } = await getMyActiveOffer()
    if (error) return // migration 31 not applied yet, or transient — stay quiet
    setOffer((prev) => {
      if (!next) return prev && processingRef.current ? prev : null
      if (!prev || prev.offer_id !== next.offer_id) {
        expiredHandledRef.current = null
      }
      return next
    })
    if (next) {
      setTimeLeft(Math.max(0, Math.round((new Date(next.expires_at).getTime() - Date.now()) / 1000)))
    }
  }, [])

  // Look up this pro's provider_profiles.id (offers are keyed by it, not the auth id).
  useEffect(() => {
    if (!user) return
    let cancelled = false
    supabase
      .from('provider_profiles')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setProviderProfileId((data as any)?.id ?? null)
      })
    return () => { cancelled = true }
  }, [user])

  // Live updates + a slow poll as a safety net (realtime can drop on mobile).
  useEffect(() => {
    if (!user) return
    loadOffer()
    const interval = setInterval(loadOffer, POLL_MS)

    let channel: ReturnType<typeof supabase.channel> | null = null
    if (providerProfileId) {
      channel = supabase
        .channel(`pro-pending-offers-${providerProfileId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'pending_offers',
            filter: `provider_id=eq.${providerProfileId}`,
          },
          () => { loadOffer() }
        )
        .subscribe()
    }

    return () => {
      clearInterval(interval)
      if (channel) supabase.removeChannel(channel)
    }
  }, [user, providerProfileId, loadOffer])

  // Countdown tick
  useEffect(() => {
    if (!offer) return
    const timer = setInterval(() => {
      setTimeLeft(Math.max(0, Math.round((new Date(offer.expires_at).getTime() - Date.now()) / 1000)))
    }, 1000)
    return () => clearInterval(timer)
  }, [offer])

  // Timer hit zero → tell the server so the next pro gets it right away.
  useEffect(() => {
    if (!offer || timeLeft > 0 || processing) return
    if (expiredHandledRef.current === offer.offer_id) return
    expiredHandledRef.current = offer.offer_id
    const bookingId = offer.booking_id
    setOffer(null)
    toast.info('Offer expired — we passed it to the next pro.')
    expireStaleOffers(bookingId)
  }, [offer, timeLeft, processing])

  const handleResponse = async (accept: boolean) => {
    if (!offer || processing) return
    setProcessing(true)
    processingRef.current = true
    const current = offer
    try {
      const { result, error } = await respondToOffer(current.offer_id, accept)
      if (error) throw error

      if (result === 'accepted') {
        toast.success('Job accepted! It has been added to your jobs.', {
          icon: <Check className="h-5 w-5 text-emerald-500" />,
        })
        window.dispatchEvent(new Event(PRO_JOBS_CHANGED_EVENT))
        navigate(`/pro/available?booking=${current.booking_id}`)
      } else if (result === 'declined') {
        toast.info('Offer declined. We’ll send you the next one.')
      } else if (result === 'expired') {
        toast.error('Sorry — that offer had already expired.')
      } else {
        toast.error('Sorry — that job is no longer available.')
      }
    } catch (err: any) {
      console.error('Error responding to offer:', err)
      toast.error(err?.message || 'Something went wrong. Try again.')
    } finally {
      expiredHandledRef.current = current.offer_id
      setOffer(null)
      processingRef.current = false
      setProcessing(false)
    }
  }

  if (!offer) return null

  const distance = formatDistance(offer.distance_miles)
  const area = [offer.city, [offer.state, offer.zip_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const access = formatGateSlope(offer.gate_access, offer.steep_slope)

  return (
    <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-[9999] animate-fade-in">
      <div className="bg-white rounded-2xl w-full max-w-md max-h-full overflow-y-auto shadow-2xl border border-slate-100 animate-scale-up">
        {/* Animated Timer Progress Bar */}
        <div className="h-1.5 w-full bg-slate-100 relative">
          <div
            className="h-full bg-amber-500 transition-all duration-1000 ease-linear"
            style={{ width: `${Math.min(100, (timeLeft / OFFER_WINDOW_SECONDS) * 100)}%` }}
          />
        </div>

        <div className="p-5 sm:p-6">
          {/* Header */}
          <div className="flex items-center justify-between mb-4 sm:mb-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 animate-pulse">
              <Clock className="w-3.5 h-3.5" /> New Job Offer
            </span>
            <span className="text-xl font-bold text-slate-800">
              {timeLeft}s left
            </span>
          </div>

          {/* Financial Callout — the pro's payout, not the customer price */}
          <div className="bg-emerald-50 rounded-2xl p-4 sm:p-6 text-center mb-4 sm:mb-6 border border-emerald-100">
            <p className="text-emerald-700 text-sm font-medium uppercase tracking-wider">Your Payout</p>
            <div className="flex items-center justify-center gap-1 mt-1 text-emerald-950">
              <DollarSign className="w-8 h-8 stroke-[3]" />
              <span className="text-4xl font-extrabold tracking-tight">{offer.payout.toFixed(2)}</span>
            </div>
            <p className="text-emerald-600 text-xs mt-1.5">What you take home after MowList’s fee</p>
          </div>

          {/* Job Specifics */}
          <div className="space-y-3 sm:space-y-4 mb-5 sm:mb-6">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-slate-50 rounded-lg text-slate-600 mt-0.5">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">General Area</h4>
                <p className="text-sm font-medium text-slate-800 mt-0.5">
                  {area || 'Nearby'}
                </p>
                {distance && (
                  <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                    <Navigation className="w-3 h-3" /> {distance}
                  </p>
                )}
                <p className="text-[11px] text-slate-400 mt-0.5">Full address shown after you accept.</p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="p-2 bg-slate-50 rounded-lg text-slate-600 mt-0.5">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">When</h4>
                <p className="text-sm font-medium text-slate-800 mt-0.5">
                  {formatOfferDate(offer.scheduled_date)}
                  {offer.scheduled_time_window ? ` · ${offer.scheduled_time_window}` : ''}
                </p>
              </div>
            </div>

            {access && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span className="text-sm font-semibold">{access}</span>
              </div>
            )}

            <EntryFlagChips
              petsInYard={offer.has_pets_in_yard}
              lockedGate={offer.has_locked_gate}
              overgrown={offer.customer_says_overgrown}
            />

            <div className="grid grid-cols-2 gap-4">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                <span className="text-xs font-semibold text-slate-400 block">YARD SIZE</span>
                <span className="text-sm font-bold text-slate-700 mt-0.5">
                  {yardSizeLabel(offer.yard_size_category || 'standard')}
                </span>
              </div>
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
                <span className="text-xs font-semibold text-slate-400 block">SERVICE</span>
                <span className="text-sm font-bold text-slate-700 mt-0.5">
                  {serviceTypeLabel(offer.service_type || 'lawn_mowing')}
                </span>
                {offer.service_frequency && offer.service_frequency !== 'one_time' && offer.service_frequency !== 'one-time' && (
                  <span className="block text-xs text-slate-500 mt-0.5">
                    {offer.service_frequency === 'weekly' ? 'Weekly plan' : 'Every-2-weeks plan'}
                  </span>
                )}
              </div>
            </div>

            {/* Extras the customer added: the pro should know before accepting */}
            {Array.isArray(offer.selected_addons) && offer.selected_addons.length > 0 && (
              <div>
                <span className="text-xs font-semibold text-slate-400 block mb-1">ALSO INCLUDES</span>
                <AddonBadges selectedAddons={offer.selected_addons} variant="chips" showPrices={false} />
              </div>
            )}
          </div>

          {/* Interactive Actions */}
          <div className="flex gap-3">
            <button
              onClick={() => handleResponse(false)}
              disabled={processing}
              className="flex-1 inline-flex justify-center items-center gap-2 py-3.5 px-4 rounded-xl text-sm font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors duration-150 disabled:opacity-50"
            >
              <X className="w-4 h-4" /> Decline
            </button>
            <button
              onClick={() => handleResponse(true)}
              disabled={processing}
              className="flex-1 inline-flex justify-center items-center gap-2 py-3.5 px-4 rounded-xl text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 shadow-md shadow-emerald-600/20 transition-colors duration-150 disabled:opacity-50"
            >
              {processing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <Check className="w-4 h-4" /> Accept Job
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
