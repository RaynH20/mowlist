// Pro job map (Find Jobs + Today). Loaded lazily — Leaflet is only
// downloaded when a pro actually opens a map. Use <LazyJobsMap> from
// ./LazyJobsMap rather than importing this file directly.
//
// Tiles: OpenStreetMap standard tiles. Their usage policy requires the
// "© OpenStreetMap contributors" credit (kept on the map) and forbids heavy
// use; if MowList grows past light use, switch the URL to a paid tile host.
import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, Marker, Circle, CircleMarker, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { LocateFixed, Loader2 } from 'lucide-react'

export type MapPinKind = 'payout' | 'stop' | 'now' | 'problem' | 'later'

export interface MapPin {
  id: string
  lat: number
  lng: number
  kind: MapPinKind
  /** Text in the pin: "$38", "1", "Tue" */
  label: string
  /** Screen-reader / hover text */
  title: string
  /** Approximate pin (Job Board): draws a light "somewhere around here" circle when selected */
  approximate?: boolean
}

export interface JobsMapProps {
  pins: MapPin[]
  selectedId?: string | null
  onSelect?: (id: string) => void
  /** Light circle for the pro's service radius */
  serviceArea?: { lat: number; lng: number; radiusMiles: number } | null
  /** Tailwind height class for the map box */
  heightClass?: string
  ariaLabel: string
}

const WILKES_BARRE: [number, number] = [41.2459, -75.8813]
const MILE_M = 1609.34

// Full literal class strings so Tailwind keeps them.
const PIN_CLASSES: Record<MapPinKind, string> = {
  payout: 'bg-[#22C55E] text-white border-white',
  stop: 'bg-blue-600 text-white border-white',
  now: 'bg-violet-600 text-white border-white',
  problem: 'bg-red-600 text-white border-white',
  later: 'bg-blue-100 text-blue-800 border-blue-300',
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
}

function pinIcon(pin: MapPin, selected: boolean) {
  const round = pin.kind !== 'payout'
  const size = round ? 'min-w-[32px] h-[32px] px-1.5 rounded-full text-sm' : 'h-[32px] px-2.5 rounded-full text-sm'
  const ring = selected ? ' ring-4 ring-amber-300 scale-110' : ''
  const html =
    `<div class="ml-pin relative -translate-x-1/2 -translate-y-full flex flex-col items-center">` +
    `<div class="${size} ${PIN_CLASSES[pin.kind]}${ring} border-2 shadow-md font-bold flex items-center justify-center whitespace-nowrap leading-none">${escapeHtml(pin.label)}</div>` +
    `<div class="w-0 h-0 -mt-[1px] border-l-[6px] border-r-[6px] border-t-[8px] border-l-transparent border-r-transparent ${pin.kind === 'later' ? 'border-t-blue-300' : 'border-t-white'}"></div>` +
    `</div>`
  // iconSize 0 + our own translate: the bottom tip of the bubble sits on the spot.
  // The 44px tap area comes from the .ml-pin-hit class (see <style> below).
  return L.divIcon({ html, className: 'ml-pin-hit', iconSize: [0, 0], iconAnchor: [0, 0] })
}

/** Fit the map to the pins when the set of pins changes (not on every render). */
function FitToPins({ pins, fallback }: { pins: MapPin[]; fallback: [number, number] }) {
  const map = useMap()
  const key = pins.map((p) => `${p.id}:${p.lat},${p.lng}`).join('|')
  useEffect(() => {
    if (pins.length === 0) {
      map.setView(fallback, 12)
      return
    }
    if (pins.length === 1) {
      map.setView([pins[0].lat, pins[0].lng], 14)
      return
    }
    map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), { padding: [48, 48], maxZoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, map])
  return null
}

/** Keep Leaflet's size right when the map sits in a box that changes size. */
function InvalidateOnResize() {
  const map = useMap()
  useEffect(() => {
    const el = map.getContainer()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(el)
    return () => ro.disconnect()
  }, [map])
  return null
}

export default function JobsMap({ pins, selectedId, onSelect, serviceArea, heightClass = 'h-[60vh]', ariaLabel }: JobsMapProps) {
  const [me, setMe] = useState<{ lat: number; lng: number; acc: number } | null>(null)
  const [locating, setLocating] = useState(false)
  const [locError, setLocError] = useState<string | null>(null)
  const mapRef = useRef<L.Map | null>(null)

  const locate = (fly: boolean) => {
    if (!('geolocation' in navigator)) {
      setLocError('Location is not available on this device.')
      return
    }
    setLocating(true)
    setLocError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false)
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy }
        setMe(next)
        if (fly && mapRef.current) mapRef.current.setView([next.lat, next.lng], Math.max(mapRef.current.getZoom(), 13))
      },
      () => {
        setLocating(false)
        setLocError('Location is off. Turn it on in your browser to see yourself on the map.')
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
    )
  }

  // If the pro already allowed location, show them right away (no prompt).
  useEffect(() => {
    const perms = (navigator as any).permissions
    if (!perms?.query) return
    let cancelled = false
    perms.query({ name: 'geolocation' }).then((s: any) => {
      if (!cancelled && s?.state === 'granted') locate(false)
    }).catch(() => {})
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fallback: [number, number] = serviceArea ? [serviceArea.lat, serviceArea.lng] : WILKES_BARRE
  const selected = pins.find((p) => p.id === selectedId) || null
  // Draw the selected pin last so it sits on top.
  const ordered = useMemo(
    () => [...pins].sort((a, b) => (a.id === selectedId ? 1 : 0) - (b.id === selectedId ? 1 : 0)),
    [pins, selectedId]
  )

  return (
    <div className={`ml-jobs-map relative isolate z-0 w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 bg-slate-100`} role="region" aria-label={ariaLabel}>
      <style>{`.ml-pin-hit{background:none;border:none}.ml-pin-hit .ml-pin::before{content:'';position:absolute;left:50%;top:50%;width:44px;height:44px;transform:translate(-50%,-50%)}.ml-jobs-map .leaflet-bar a{width:44px;height:44px;line-height:44px;font-size:20px}`}</style>
      <MapContainer
        center={fallback}
        zoom={12}
        scrollWheelZoom={false}
        className="w-full h-full"
        ref={(m) => { mapRef.current = m }}
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          maxZoom={19}
        />
        <FitToPins pins={pins} fallback={fallback} />
        <InvalidateOnResize />
        {serviceArea && (
          <Circle
            center={[serviceArea.lat, serviceArea.lng]}
            radius={serviceArea.radiusMiles * MILE_M}
            pathOptions={{ color: '#22C55E', weight: 1, opacity: 0.5, fillOpacity: 0.04, dashArray: '4 6' }}
            interactive={false}
          />
        )}
        {selected?.approximate && (
          <Circle
            center={[selected.lat, selected.lng]}
            radius={0.3 * MILE_M}
            pathOptions={{ color: '#16A34A', weight: 1, fillOpacity: 0.12 }}
            interactive={false}
          />
        )}
        {me && (
          <>
            {me.acc > 30 && me.acc < 3000 && (
              <Circle center={[me.lat, me.lng]} radius={me.acc} pathOptions={{ color: '#2563EB', weight: 0, fillOpacity: 0.1 }} interactive={false} />
            )}
            <CircleMarker center={[me.lat, me.lng]} radius={8} pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#2563EB', fillOpacity: 1 }} interactive={false} />
          </>
        )}
        {ordered.map((p) => (
          <Marker
            key={p.id}
            position={[p.lat, p.lng]}
            icon={pinIcon(p, p.id === selectedId)}
            title={p.title}
            alt={p.title}
            keyboard
            zIndexOffset={p.id === selectedId ? 1000 : p.kind === 'later' ? -100 : 0}
            eventHandlers={{ click: () => onSelect?.(p.id) }}
          />
        ))}
      </MapContainer>

      {/* My location */}
      <button
        type="button"
        onClick={() => locate(true)}
        className="absolute top-3 right-3 z-[500] min-w-[44px] min-h-[44px] px-3 rounded-xl bg-white border border-slate-200 shadow flex items-center gap-1.5 text-sm font-semibold text-slate-700"
        aria-label="Show my location"
      >
        {locating ? <Loader2 size={18} className="animate-spin" /> : <LocateFixed size={18} className={me ? 'text-blue-600' : ''} />}
        <span className="hidden sm:inline">Me</span>
      </button>
      {locError && (
        <div className="absolute top-16 right-3 left-3 sm:left-auto sm:max-w-xs z-[500] rounded-lg bg-white/95 border border-slate-200 shadow px-3 py-2 text-xs text-slate-700">
          {locError}
        </div>
      )}
    </div>
  )
}
