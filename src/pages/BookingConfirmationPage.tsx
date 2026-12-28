import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Check, Calendar, MapPin, CreditCard, Download, Clock, Home, ArrowRight, Shield, Lock } from 'lucide-react'
import { supabase } from '../lib/supabase'
import AddonBadges from '../components/AddonBadges'
import { parseLocalDate } from '../lib/dates'
import { salesTaxOf, withSalesTax, taxPercentLabel } from '../lib/salesTax'

interface BookingConfirmationState {
  bookingId: string
  service: string
  lawnSize: string
  price: number
  date: string
  paymentIntentId?: string
  selectedAddons?: any[] | null
}

export default function BookingConfirmationPage() {
  const location = useLocation()
  const state = location.state as BookingConfirmationState | null

  const fullBookingId = state?.bookingId || ''
  const bookingId = fullBookingId ? `#${fullBookingId.slice(-8).toUpperCase()}` : ''

  // Load the real booking. This page used to show placeholders ("Service
  // Address", today's date, a default $45) instead of the actual job.
  const [booking, setBooking] = useState<any>(null)
  useEffect(() => {
    if (!fullBookingId) return
    supabase
      .from('bookings')
      .select('*, addresses(street_1, city, state, zip_code)')
      .eq('id', fullBookingId)
      .maybeSingle()
      .then(({ data }) => { if (data) setBooking(data) })
  }, [fullBookingId])

  const YARD_LABELS: Record<string, string> = { small: 'Small Yard', medium: 'Medium Yard', large: 'Large Yard' }
  const service = 'Lawn Mowing'
  const lawnSize = YARD_LABELS[booking?.yard_size_category] || state?.lawnSize || ''
  const price = Number(booking?.estimated_price ?? state?.price ?? 0)
  const surchargeCap = Number(booking?.overgrown_surcharge_max ?? 0)
  const taxRate = Number(booking?.sales_tax_rate ?? 0)
  // Friend's code / MowBucks come off before tax (migration 55).
  const discount = Math.min(Math.max(0, Number(booking?.discount_amount ?? 0)), Math.max(0, price - 1))
  const salesTax = salesTaxOf(price - discount, taxRate)
  const priceWithTax = withSalesTax(price - discount, taxRate)
  const holdTotal = withSalesTax(price - discount + surchargeCap, taxRate)
  const date = booking?.scheduled_date
    ? parseLocalDate(booking.scheduled_date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) +
      (booking.scheduled_time_window ? ` · ${booking.scheduled_time_window}` : '')
    : '—'
  const addr = booking?.addresses
  const addressLine = addr ? `${addr.street_1}, ${addr.city}, ${addr.state} ${addr.zip_code || ''}`.trim() : '—'
  const selectedAddons = booking?.selected_addons || state?.selectedAddons || null

  const [stripeReceiptUrl, setStripeReceiptUrl] = useState<string | null>(null)

  // Try to grab the Stripe-hosted receipt URL (only if a real bookingId was passed in)
  useEffect(() => {
    const realBookingId = state?.bookingId
    if (!realBookingId || realBookingId.startsWith('ML-')) return
    
    supabase
      .from('payments')
      .select('receipt_url')
      .eq('booking_id', realBookingId)
      // Payments are 'authorized' until the job is approved and captured.
      .in('status', ['authorized', 'captured'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.receipt_url) setStripeReceiptUrl(data.receipt_url)
      })
      .catch(() => {
        // Ignore - we'll fall back to the generated receipt
      })
  }, [state?.bookingId])

  // Generate a printable HTML receipt (used as fallback when Stripe receipt isn't available)
  const handleDownloadReceipt = () => {
    if (stripeReceiptUrl) {
      // Open the official Stripe-hosted receipt — looks like a real receipt and supports save-as-PDF
      window.open(stripeReceiptUrl, '_blank', 'noopener,noreferrer')
      return
    }

    // Fallback: Generate structured print receipt
    const printWindow = window.open('', '_blank')
    if (!printWindow) return

    printWindow.document.write(`
      <html>
        <head>
          <title>MowList Receipt - Booking ${bookingId}</title>
          <style>
            body { font-family: system-ui, sans-serif; padding: 40px; color: #1e293b; line-height: 1.5; }
            .header { border-b: 2px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 20px; }
            .logo { font-size: 24px; font-weight: bold; color: #2E7D46; }
            .title { font-size: 20px; font-weight: bold; margin-top: 10px; }
            .details { display: grid; grid-template-cols: 1fr 1fr; gap: 20px; margin-bottom: 30px; }
            .item { padding: 12px 0; border-bottom: 1px solid #f1f5f9; display: flex; justify-content: space-between; }
            .total { font-size: 18px; font-weight: bold; color: #2E7D46; padding-top: 15px; border-top: 2px solid #e2e8f0; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo">MowList</div>
            <div class="title">Service Pre-Authorization Receipt</div>
            <div>Booking ID: ${fullBookingId}</div>
          </div>
          <div class="details">
            <div>
              <strong>Authorized For:</strong><br/>
              ${addressLine}
            </div>
            <div>
              <strong>Scheduled:</strong><br/>
              ${date}
            </div>
          </div>
          <h3>Service Details</h3>
          <div class="item">
            <span>${service} (${lawnSize})</span>
            <span>$${price.toFixed(2)}</span>
          </div>
          <div class="item">
            <span>Overgrown-lawn fee (only if it applies)</span>
            <span>up to $${surchargeCap.toFixed(2)}</span>
          </div>
          ${salesTax > 0 ? `<div class="item"><span>PA sales tax (${taxPercentLabel(taxRate)})</span><span>$${salesTax.toFixed(2)}</span></div>` : ''}
          <div class="item total">
            <span>Held on card (not charged)</span>
            <span>$${holdTotal.toFixed(2)}</span>
          </div>
          <p style="color: #64748b; font-size: 12px; margin-top: 40px; text-align: center;">
            This is a pre-authorization receipt. Funds are held securely by Stripe and will only be captured when the job is fully completed by your assigned lawn care pro.
          </p>
          <script>window.print();</script>
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  return (
    <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Success Header */}
        <div className="text-center mb-8">
          <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6 shadow-lg shadow-green-200">
            <Check size={48} className="text-[#2E7D46]" />
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">Booking Confirmed!</h1>
          <p className="text-lg text-slate-600">Your lawn service has been scheduled</p>
        </div>

        {/* Receipt / Details Card */}
        <div className="bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden mb-6">
          <div className="p-6 sm:p-8 border-b border-slate-100 bg-slate-50/50 flex justify-between items-center flex-wrap gap-4">
            <div>
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Booking Code</div>
              <div className="text-xl font-bold text-slate-800">{bookingId}</div>
            </div>
            <button
              onClick={handleDownloadReceipt}
              className="inline-flex items-center gap-2 px-4 py-2 border border-slate-200 hover:border-slate-300 rounded-xl bg-white text-xs font-semibold text-slate-600 transition-all shadow-sm"
            >
              <Download size={14} />
              {stripeReceiptUrl ? 'View Stripe Receipt' : 'Download Receipt'}
            </button>
          </div>

          <div className="p-6 sm:p-8 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm">
              <div className="flex gap-3">
                <div className="w-10 h-10 rounded-xl bg-green-50 flex items-center justify-center text-[#2E7D46] shrink-0">
                  <Calendar size={18} />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-400">Scheduled Date</div>
                  <div className="font-bold text-slate-800 mt-0.5">{date}</div>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="w-10 h-10 rounded-xl bg-green-50 flex items-center justify-center text-[#2E7D46] shrink-0">
                  <MapPin size={18} />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-400">Service Location</div>
                  <div className="font-bold text-slate-800 mt-0.5">{addressLine}</div>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="w-10 h-10 rounded-xl bg-green-50 flex items-center justify-center text-[#2E7D46] shrink-0">
                  <CreditCard size={18} />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-400">Payment Status</div>
                  <div className="font-bold text-slate-800 mt-0.5">Card held, not charged</div>
                </div>
              </div>

              <div className="flex gap-3">
                <div className="w-10 h-10 rounded-xl bg-green-50 flex items-center justify-center text-[#2E7D46] shrink-0">
                  <Clock size={18} />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-400">When you're charged</div>
                  <div className="font-bold text-slate-800 mt-0.5">After you approve the work</div>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-6 space-y-4">
              <h3 className="font-bold text-slate-900 text-sm">Service Summary</h3>
              <div className="flex justify-between items-center text-xs text-slate-600">
                <span>{service} ({lawnSize})</span>
                <span className="font-bold text-slate-800">${price.toFixed(2)}</span>
              </div>
              {surchargeCap > 0 && (
                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>Overgrown-lawn fee (only if grass is over 9")</span>
                  <span className="font-bold text-slate-800">up to ${surchargeCap.toFixed(2)}</span>
                </div>
              )}
              {discount > 0 && (
                <div className="flex justify-between items-center text-xs text-[#2E7D46]">
                  <span>{booking?.discount_source === 'mowbucks' ? 'MowBucks' : "Friend's code"}</span>
                  <span className="font-bold">−${discount.toFixed(2)}</span>
                </div>
              )}
              {salesTax > 0 && (
                <div className="flex justify-between items-center text-xs text-slate-600">
                  <span>PA sales tax ({taxPercentLabel(taxRate)})</span>
                  <span className="font-bold text-slate-800">${salesTax.toFixed(2)}</span>
                </div>
              )}
              {selectedAddons && (
                <div className="pt-2">
                  <AddonBadges selectedAddons={selectedAddons} />
                </div>
              )}
              <div className="flex justify-between items-center text-sm pt-4 border-t border-slate-100 font-bold">
                <span className="text-slate-900">Held on your card</span>
                <span className="text-[#2E7D46] text-base">${holdTotal.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Security / Info Block */}
        <div className="p-4 bg-green-50/50 border border-green-100 rounded-2xl flex items-start gap-3 mb-8">
          <Shield className="text-[#2E7D46] shrink-0 mt-0.5" size={16} />
          <div>
            <div className="text-xs font-bold text-green-800">Funds Held Securely</div>
            <div className="text-[11px] text-green-700/80 mt-0.5">
              Nothing is charged yet. After the mow you'll see before and after photos. You're charged ${priceWithTax.toFixed(2)}{salesTax > 0 && ' (tax included)'} when you approve (or 24 hours later if you don't report a problem), and the rest of the hold is released.
            </div>
          </div>
        </div>

        {/* Navigation Buttons */}
        <div className="flex flex-col sm:flex-row gap-3">
          <Link
            to="/dashboard"
            className="flex-1 bg-[#2E7D46] hover:bg-green-600 text-white font-semibold py-3 px-6 rounded-xl transition-all text-center text-xs flex items-center justify-center gap-2"
          >
            Go to Customer Dashboard <ArrowRight size={14} />
          </Link>
          <button type="button"
            onClick={() => window.print()}
            className="flex-1 border border-slate-200 hover:border-slate-300 bg-white text-slate-600 font-semibold py-3 px-6 rounded-xl transition-all text-center text-xs"
          >
            Print Receipt
          </button>
        </div>
      </div>
    </div>
  )
}
