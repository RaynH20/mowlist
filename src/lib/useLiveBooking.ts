// Keep one booking fresh on screen without the user refreshing.
//
// Supabase Realtime pushes changes the moment they happen (needs the bookings
// table in the supabase_realtime publication — migration 34). A slow poll and
// a re-check when the tab comes back to the front cover the cases realtime
// misses (phone asleep, flaky connection, publication not set up yet).
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

export interface LiveBooking {
  [key: string]: any
  id: string
  booking_status: string
  payment_status: string
  provider_id: string | null
  address?: { street_1: string; city: string; state: string; zip_code: string; latitude?: number; longitude?: number } | null
  provider?: { id: string; display_name: string | null; profile_image_url: string | null } | null
  provider_name?: string | null
}

export function useLiveBooking(bookingId: string | undefined, opts: { pollMs?: number } = {}) {
  const pollMs = opts.pollMs ?? 10_000
  const [booking, setBooking] = useState<LiveBooking | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)

  const load = useCallback(async () => {
    if (!bookingId) return
    const { data, error } = await supabase
      .from('bookings')
      .select('*, address:addresses(street_1, city, state, zip_code, latitude, longitude)')
      .eq('id', bookingId)
      .maybeSingle()
    if (!alive.current) return
    if (error) { setError(error.message); setLoading(false); return }
    if (!data) { setError('We couldn’t find this booking.'); setLoading(false); return }

    let provider = null
    if ((data as any).provider_id) {
      const { data: p } = await supabase
        .from('provider_profiles')
        .select('id, display_name, profile_image_url')
        .eq('id', (data as any).provider_id)
        .maybeSingle()
      provider = p
    }
    if (!alive.current) return
    setBooking({ ...(data as any), provider, provider_name: (provider as any)?.display_name ?? null })
    setError(null)
    setLoading(false)
  }, [bookingId])

  useEffect(() => {
    alive.current = true
    load()
    if (!bookingId) return

    const channel = supabase
      .channel(`booking-${bookingId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'bookings', filter: `id=eq.${bookingId}` },
        () => { load() }
      )
      .subscribe()

    const interval = setInterval(load, pollMs)
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      alive.current = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
      supabase.removeChannel(channel)
    }
  }, [bookingId, load, pollMs])

  return { booking, loading, error, reload: load, setBooking }
}

/** Same idea for a list: re-run `reload` when any of these bookings change. */
export function useLiveRefresh(table: 'bookings', filter: string | null, reload: () => void, pollMs = 15_000) {
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  useEffect(() => {
    if (!filter) return
    const channel = supabase
      .channel(`live-${table}-${filter}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table, filter }, () => reloadRef.current())
      .subscribe()
    const interval = setInterval(() => reloadRef.current(), pollMs)
    const onVisible = () => { if (document.visibilityState === 'visible') reloadRef.current() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
      supabase.removeChannel(channel)
    }
  }, [table, filter, pollMs])
}
