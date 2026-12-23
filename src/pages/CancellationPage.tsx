import { Calendar, Clock, AlertCircle, RefreshCw, DollarSign, CheckCircle } from 'lucide-react'

export default function CancellationPage() {
  return (
    <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Calendar className="text-[#22C55E]" size={32} />
          </div>
          <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-3">Cancellation Policy</h1>
          <p className="text-lg text-slate-600">Last updated: March 2026</p>
        </div>

        {/* Content */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6 md:p-8 space-y-8">
          {/* Overview */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">Understanding Our Cancellation Policy</h2>
            <p className="text-slate-600 leading-relaxed">
              We understand plans change. Our cancellation policy is designed to be fair to both customers and service providers while ensuring reliable service for everyone.
            </p>
          </section>

          {/* Cancellation Windows — must match cancel-booking edge function */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">When You Can Cancel</h2>
            <div className="space-y-4">
              <div className="flex items-start gap-4 p-4 bg-green-50 rounded-xl border border-green-100">
                <CheckCircle className="text-green-600 mt-1 flex-shrink-0" size={24} />
                <div>
                  <h3 className="font-semibold text-green-900">Before your pro is on the way</h3>
                  <p className="text-green-700 mt-1">Free, one tap</p>
                  <p className="text-sm text-green-600 mt-2">Cancel from the mow's page in My Mows. Your card is only held, never charged, so the hold is released right away.</p>
                </div>
              </div>
              <div className="flex items-start gap-4 p-4 bg-amber-50 rounded-xl border border-amber-100">
                <AlertCircle className="text-amber-600 mt-1 flex-shrink-0" size={24} />
                <div>
                  <h3 className="font-semibold text-amber-900">After your pro is on the way</h3>
                  <p className="text-amber-700 mt-1">$15 trip fee</p>
                  <p className="text-sm text-amber-600 mt-2">Your pro has already started driving to you. You can still cancel in the app, but a $15 trip fee is charged and goes to your pro for their time and gas. The rest of the hold is released. Once mowing has started, tap "Get help" instead.</p>
                </div>
              </div>
            </div>
          </section>

          {/* Provider No-Show — must match recover_no_show_bookings() */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">If Your Pro Doesn't Show Up</h2>
            <div className="flex items-start gap-4 p-4 bg-blue-50 rounded-xl border border-blue-100">
              <Clock className="text-blue-600 mt-1 flex-shrink-0" size={24} />
              <div>
                <h3 className="font-semibold text-blue-900">We find you another pro</h3>
                <p className="text-sm text-blue-600 mt-2">If your pro misses the scheduled date, we automatically send your job to other local pros for the earliest opening. You're never charged for a visit that didn't happen, and you can still cancel free.</p>
              </div>
            </div>
          </section>

          {/* How to Cancel */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">How to Cancel</h2>
            <div className="space-y-3">
              <div className="flex items-center gap-3 text-slate-600">
                <RefreshCw className="text-[#22C55E]" size={20} />
                <span>Log into your account and navigate to "My Services"</span>
              </div>
              <div className="flex items-center gap-3 text-slate-600">
                <Calendar className="text-[#22C55E]" size={20} />
                <span>Find the scheduled booking and click "Cancel"</span>
              </div>
              <div className="flex items-center gap-3 text-slate-600">
                <CheckCircle className="text-[#22C55E]" size={20} />
                <span>You'll receive a confirmation email with refund details</span>
              </div>
            </div>
          </section>

          {/* Refund Processing */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">Refund Processing</h2>
            <div className="flex items-start gap-3">
              <DollarSign className="text-[#22C55E] mt-1 flex-shrink-0" size={20} />
              <div>
                <p className="text-slate-600">Refunds are processed within 5-10 business days and returned to your original payment method. You'll receive an email confirmation once the refund is processed.</p>
              </div>
            </div>
          </section>

          {/* Contact */}
          <section>
            <h2 className="text-xl font-bold text-slate-900 mb-4">Questions?</h2>
            <p className="text-slate-600 leading-relaxed">
              If you have questions about our Cancellation Policy, please contact us at support@mowlist.com or visit our Contact page.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
