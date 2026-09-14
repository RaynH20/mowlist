import React, { useState, useEffect } from 'react'
import { Loader2, ShieldCheck, MapPin, X, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabase' // Adjust path if your client is in a different directory

interface RadarMatchingProps {
  bookingId: string
  customerLat: number
  customerLng: number
  onMatchSuccess: (providerId: string) => void
  onMatchFailed: () => void
  onCancel: () => void
}

export function RadarMatching({
  bookingId,
  customerLat,
  customerLng,
  onMatchSuccess,
  onMatchFailed,
  onCancel,
}: RadarMatchingProps) {
  const [countdown, setCountdown] = useState(60)
  const [statusMessage, setStatusMessage] = useState('Initializing search...')
  const [isCancelling, setIsCancelling] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [dots, setDots] = useState<{ id: number; top: string; left: string; delay: string }[]>([])

  // Generate simulated local "pro" dots on the radar scanner
  useEffect(() => {
    const simulatedDots = Array.from({ length: 4 }).map((_, i) => ({
      id: i,
      top: `${Math.floor(Math.random() * 60) + 20}%`,
      left: `${Math.floor(Math.random() * 60) + 20}%`,
      delay: `${i * 1.5}s`
    }))
    setDots(simulatedDots)
  }, [])

  // Manage status messages during search
  useEffect(() => {
    if (countdown > 45) {
      setStatusMessage('Finding the closest standby provider...')
    } else if (countdown > 30) {
      setStatusMessage('Contacting provider & awaiting confirmation...')
    } else if (countdown > 15) {
      setStatusMessage('Checking nearby backup pros...')
    } else if (countdown > 0) {
      setStatusMessage('Expanding search radius slightly...')
    } else {
      setStatusMessage('No standby pros accepted in time.')
      setSearchFailed(true)
    }
  }, [countdown])

  // Real-time Supabase Subscription & Countdown
  useEffect(() => {
    if (searchFailed) return

    // 1. Set up the countdown interval
    const timer = setInterval(() => {
      setCountdown((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)

    // 2. Subscribe to real-time changes on pending_offers for this booking
    const channel = supabase
      .channel(`pending-offers-booking-${bookingId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'pending_offers',
          filter: `booking_id=eq.${bookingId}`,
        },
        (payload: any) => {
          const updatedOffer = payload.new
          
          if (updatedOffer.response === 'accepted') {
            clearInterval(timer)
            onMatchSuccess(updatedOffer.provider_id)
          } else if (updatedOffer.response === 'declined' || updatedOffer.response === 'expired') {
            // Trigger a re-evaluation or let the background pg_cron trigger the next match
            setStatusMessage('Searching for next available pro...')
          }
        }
      )
      .subscribe()

    return () => {
      clearInterval(timer)
      supabase.removeChannel(channel)
    }
  }, [bookingId, searchFailed, onMatchSuccess])

  // Cancel search handler
  const handleCancelSearch = async () => {
    setIsCancelling(true)
    try {
      // Update the booking status to cancelled
      await supabase
        .from('bookings')
        .update({ booking_status: 'cancelled' })
        .eq('id', bookingId)

      // Mark any active offers as expired/cancelled
      await supabase
        .from('pending_offers')
        .update({ response: 'expired', responded_at: new Date().toISOString() })
        .eq('booking_id', bookingId)
        .is('response', null)

      onCancel()
    } catch (err) {
      console.error('Error cancelling search:', err)
    } finally {
      setIsCancelling(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-slate-900/95 backdrop-blur-md z-50 flex flex-col items-center justify-center p-4 text-white">
      <div className="max-w-md w-full text-center flex flex-col items-center">
        
        {/* Radar Scanner Visual */}
        {!searchFailed && (
          <div className="relative w-64 h-64 mb-8 flex items-center justify-center">
            {/* Center Homeowner Lawn Dot */}
            <div className="absolute w-4 h-4 bg-emerald-500 rounded-full z-20 shadow-[0_0_15px_#10b981] animate-pulse">
              <MapPin className="w-4 h-4 text-white absolute -top-1 -left-1 scale-75" />
            </div>

            {/* Ripple Circles */}
            <div className="absolute inset-0 border border-emerald-500/10 rounded-full" />
            <div className="absolute w-[80%] h-[80%] border border-emerald-500/20 rounded-full" />
            <div className="absolute w-[60%] h-[60%] border border-emerald-500/30 rounded-full" />
            <div className="absolute w-[40%] h-[40%] border border-emerald-500/40 rounded-full" />

            {/* Scanning Radar Arm */}
            <div className="absolute inset-0 rounded-full border border-emerald-500/30 overflow-hidden">
              <div className="absolute w-1/2 h-1/2 bg-gradient-to-tr from-emerald-500/0 to-emerald-400/20 origin-bottom-right bottom-1/2 right-1/2 animate-[spin_4s_linear_infinite]" />
            </div>

            {/* Pinging / Expanding Rings */}
            <div className="absolute w-20 h-20 border-2 border-emerald-500 rounded-full animate-[ping_2s_cubic-bezier(0,0,0.2,1)_infinite]" />
            <div className="absolute w-40 h-40 border-2 border-emerald-500/60 rounded-full animate-[ping_2.5s_cubic-bezier(0,0,0.2,1)_infinite]" />

            {/* Simulated Standby Pros popping up in scanner */}
            {dots.map((dot) => (
              <div
                key={dot.id}
                style={{ top: dot.top, left: dot.left, animationDelay: dot.delay }}
                className="absolute w-3 h-3 bg-emerald-400 rounded-full opacity-0 shadow-[0_0_10px_#34d399] animate-[pulse_3s_ease-in-out_infinite]"
              />
            ))}
          </div>
        )}

        {/* Failed Match Screen */}
        {searchFailed && (
          <div className="bg-slate-800/80 p-6 rounded-2xl border border-slate-700/50 max-w-sm mb-8 text-center flex flex-col items-center">
            <AlertTriangle className="w-16 h-16 text-amber-500 mb-4 animate-bounce" />
            <h2 className="text-xl font-bold text-white mb-2">Busy Season Rush!</h2>
            <p className="text-slate-300 text-sm leading-relaxed mb-6">
              All of our instant on-demand lawn pros are currently active on other jobs. 
              We've pushed your request to our **backup scheduling dispatch** to match you with a pro manually within the next 2 hours.
            </p>
            <button
              onClick={onMatchFailed}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl transition duration-200"
            >
              Continue to Dashboard
            </button>
          </div>
        )}

        {/* Dynamic Status / Progress Info */}
        {!searchFailed && (
          <div className="space-y-4 mb-8">
            <div className="flex items-center justify-center gap-2">
              <Loader2 className="w-5 h-5 text-emerald-400 animate-spin" />
              <span className="text-emerald-400 text-lg font-semibold tracking-wider uppercase">
                MOW RADAR ACTIVE
              </span>
            </div>
            
            <h3 className="text-xl font-bold tracking-tight max-w-xs mx-auto">
              {statusMessage}
            </h3>

            {/* Countdown visual */}
            <div className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-slate-800 border border-slate-700 rounded-full text-slate-300 text-sm font-semibold shadow-inner">
              <span>Matching Window:</span>
              <span className="text-white font-mono">{countdown}s</span>
            </div>
          </div>
        )}

        {/* High-Trust Guarantees Footer */}
        {!searchFailed && (
          <div className="flex items-center gap-2 mb-8 text-xs text-slate-400 border border-slate-800 bg-slate-950/40 px-4 py-2.5 rounded-xl max-w-sm shadow-sm">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Card pre-authorized but never charged until mow is complete & approved.</span>
          </div>
        )}

        {/* Cancel Button */}
        {!searchFailed && (
          <button
            onClick={handleCancelSearch}
            disabled={isCancelling}
            className="flex items-center gap-2 px-6 py-2.5 bg-slate-800 hover:bg-rose-950/40 hover:border-rose-900/50 border border-slate-700 text-slate-300 hover:text-rose-400 rounded-xl transition duration-200 disabled:opacity-50 text-sm font-semibold"
          >
            {isCancelling ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <X className="w-4 h-4" />
            )}
            Cancel Search
          </button>
        )}
      </div>
    </div>
  )
}
