import { Info } from 'lucide-react'

// Shown where people book and where pros sign up, in plain view (not just the
// Terms). Keep the wording in step with the Terms of Service.
export default function PlatformDisclaimer({ audience = 'customer', className = '' }: { audience?: 'customer' | 'pro'; className?: string }) {
  return (
    <p className={`flex items-start gap-2 rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 leading-relaxed ${className}`}>
      <Info size={14} className="mt-0.5 flex-shrink-0 text-slate-500" />
      <span>
        {audience === 'pro'
          ? "MowList is a booking platform. You work as an independent contractor: MowList doesn't employ, supervise or insure you, and doesn't verify insurance or licensing. You're responsible for your own taxes, insurance and licenses."
          : "MowList is a booking platform. Pros are independent contractors: we don't employ, supervise or insure them, and we don't verify their insurance or licensing."}
      </span>
    </p>
  )
}
