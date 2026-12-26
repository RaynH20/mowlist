// Helpers for the pro's job maps (Today route + Find Jobs).
import type { ProBookingWithDetails } from './proDashboard'

const NOW_STATUSES = ['on_the_way', 'arrived', 'in_progress', 'mowing']

/** Minutes after midnight for "8:00 AM" / "1:30 PM" / "Morning"… (unknown = end of day). */
export function timeWindowMinutes(w: string | null | undefined): number {
  if (!w) return 24 * 60
  const m = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m/i.exec(w)
  if (m) {
    let h = Number(m[1]) % 12
    if (m[3].toLowerCase() === 'p') h += 12
    return h * 60 + Number(m[2] || 0)
  }
  const s = w.toLowerCase()
  if (s.includes('morning')) return 8 * 60
  if (s.includes('afternoon')) return 13 * 60
  if (s.includes('evening')) return 17 * 60
  return 24 * 60
}

/** Time order: happening now first, then by date, then by time window. */
export function orderStops(jobs: ProBookingWithDetails[], _todayStr: string): ProBookingWithDetails[] {
  const seen = new Set<string>()
  const unique = jobs.filter((j) => (seen.has(j.id) ? false : (seen.add(j.id), true)))
  return unique.sort((a, b) => {
    const an = NOW_STATUSES.includes(a.booking_status) ? 0 : 1
    const bn = NOW_STATUSES.includes(b.booking_status) ? 0 : 1
    if (an !== bn) return an - bn
    const ad = a.scheduled_date || '9999-12-31'
    const bd = b.scheduled_date || '9999-12-31'
    if (ad !== bd) return ad < bd ? -1 : 1
    return timeWindowMinutes(a.scheduled_time_window) - timeWindowMinutes(b.scheduled_time_window)
  })
}

export function hasCoords(j: ProBookingWithDetails): boolean {
  const lat = Number(j.address_latitude)
  const lng = Number(j.address_longitude)
  return j.address_latitude != null && j.address_longitude != null && isFinite(lat) && isFinite(lng) && !(lat === 0 && lng === 0)
}

/** "12 Main St, Wilkes-Barre, PA 18702" */
export function stopAddressText(j: ProBookingWithDetails): string {
  const cityState = [j.address_city, [j.address_state, j.address_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [j.address_line, cityState].filter(Boolean).join(', ')
}

/** Text Google Maps can route to: the street address, or the pin if there's no street. */
function routeTarget(j: ProBookingWithDetails): string | null {
  if (j.address_line) return stopAddressText(j)
  if (hasCoords(j)) return `${Number(j.address_latitude)},${Number(j.address_longitude)}`
  return null
}

// Google Maps URLs allow only 3 in-between stops on phone browsers (9 on a
// computer), so a route covers the next 4 stops. Finished jobs drop off the
// Today list, so tapping again later gives the next 4.
export const ROUTE_MAX_STOPS = 4

/**
 * https://www.google.com/maps/dir/?api=1&destination=…&waypoints=a|b|c
 * No origin = Google starts from the phone's current location.
 * Returns null when there's nowhere to go.
 */
export function buildGoogleRouteUrl(stops: ProBookingWithDetails[]): string | null {
  const targets = stops.map(routeTarget).filter((t): t is string => !!t).slice(0, ROUTE_MAX_STOPS)
  if (targets.length === 0) return null
  const destination = targets[targets.length - 1]
  const waypoints = targets.slice(0, -1)
  let url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=driving`
  if (waypoints.length > 0) url += `&waypoints=${waypoints.map(encodeURIComponent).join('%7C')}`
  return url
}
