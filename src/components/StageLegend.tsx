import { STAGE_ORDER, STAGE_STYLES } from '../lib/jobStages'

/** The color key: what each job color means. Same on customer and pro screens. */
export default function StageLegend({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-wrap gap-x-3 gap-y-1.5 ${className}`} aria-label="Color key">
      {STAGE_ORDER.map((stage) => (
        <span key={stage} className="inline-flex items-center gap-1.5 text-xs text-slate-600">
          <span className={`w-2.5 h-2.5 rounded-full ${STAGE_STYLES[stage].dot}`} />
          {STAGE_STYLES[stage].label}
        </span>
      ))}
    </div>
  )
}
