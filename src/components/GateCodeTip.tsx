import { KeyRound } from 'lucide-react'

/**
 * A gentle, optional suggestion to change a gate code once a pro no longer
 * needs it. Shown after a one-time mow, when the customer switches away from
 * a pro, and when a plan is stopped. Never on every recurring visit.
 */
export default function GateCodeTip({ text }: { text?: string }) {
  return (
    <p className="mt-2 text-xs text-slate-600 flex items-start gap-1.5">
      <KeyRound size={13} className="mt-0.5 flex-shrink-0 text-slate-500" aria-hidden="true" />
      <span>{text || 'Your pro had your gate code for this visit. If you’d like, you can change it now.'}</span>
    </p>
  )
}

/** True when the customer gave a gate code for this booking. */
export function hadGateCode(booking: unknown): boolean {
  const d = (booking as any)?.entry_details
  return !!d && typeof d === 'object' && (d as any).locked_gate?.access === 'code'
}
