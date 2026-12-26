import { lazy, Suspense, type ReactNode } from 'react'
import { Loader2, X } from 'lucide-react'
import ErrorBoundary from '../ErrorBoundary'
import type { JobsMapProps } from './JobsMap'

export type { MapPin, MapPinKind } from './JobsMap'

// Leaflet (~150 KB) is only downloaded when a map is opened.
const JobsMap = lazy(() => import('./JobsMap'))

export default function LazyJobsMap(props: JobsMapProps) {
  const h = props.heightClass || 'h-[60vh]'
  const fallback = (
    <div className={`w-full ${h} rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-sm text-slate-500`}>
      <Loader2 size={20} className="animate-spin text-[#22C55E] mr-2" /> Loading map…
    </div>
  )
  return (
    <ErrorBoundary
      name="JobsMap"
      fallback={
        <div className={`w-full ${h} rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-sm text-slate-500 p-4 text-center`}>
          The map couldn't load. Your jobs are still in the list.
        </div>
      }
    >
      <Suspense fallback={fallback}>
        <JobsMap {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}

/** Bottom sheet used when a pin is tapped. Sits above the phone tab bar. */
export function MapSheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[1100] flex items-end md:items-center md:justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/30" />
      <div className="relative w-full md:max-w-lg max-h-[85vh] overflow-y-auto bg-slate-50 rounded-t-2xl md:rounded-2xl shadow-2xl pb-[env(safe-area-inset-bottom)]">
        <div className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur flex items-center justify-between px-4 pt-2 pb-1">
          <div className="absolute left-1/2 -translate-x-1/2 top-1.5 w-10 h-1.5 rounded-full bg-slate-300 md:hidden" aria-hidden="true" />
          <p className="text-sm font-bold text-slate-900 pt-2">{title}</p>
          <button type="button" onClick={onClose} className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-500 -mr-2" aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="px-3 pb-4">{children}</div>
      </div>
    </div>
  )
}
