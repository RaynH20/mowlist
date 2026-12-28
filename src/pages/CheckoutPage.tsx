import { useState, useEffect } from 'react'
import { SHOW_TEST_CARD_HINT } from '../lib/testCardHint'
import { Link, Navigate, useSearchParams, useNavigate, useLocation } from 'react-router-dom'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, CardElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { ChevronLeft, CreditCard, Lock, Shield, AlertCircle, Loader2, Trash2, Check, Clock } from 'lucide-react'
import { useAuth } from '../lib/auth-context'
import { supabase } from '../lib/supabase'
import { calculateAddonTotal, hydrateAddons } from '../lib/addons'
import { salesTaxOf, withSalesTax, taxPercentLabel } from '../lib/salesTax'
import PlatformDisclaimer from '../components/PlatformDisclaimer'
import { reportError } from '../lib/errorReporting'
import { applyMyMowBucks, applyReferralCode, forgetReferralCode, storedReferralCode } from '../lib/referrals'
import {
  createPaymentIntent,
  createSetupIntent,
  listPaymentMethods,
  type SavedPaymentMethod,
  getCardBrandLabel,
} from '../lib/stripeCustomer'

const stripePromise = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY)
  : null

function CheckoutForm() {
  const stripe = useStripe()
  const elements = useElements()
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const [searchParams] = useSearchParams()
  const [isProcessing, setIsProcessing] = useState(false)
  const [paymentError, setPaymentError] = useState('')
  const [cardComplete, setCardComplete] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState(user?.email || '')

  // Saved cards state
  const [savedCards, setSavedCards] = useState<SavedPaymentMethod[]>([])
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null) // null = new card
  const [saveCard, setSaveCard] = useState(true)
  const [loadingCards, setLoadingCards] = useState(true)

  // Prefill name from customer_profiles (if available)
  useEffect(() => {
    if (!user) return
    supabase
      .from('customer_profiles')
      .select('first_name, last_name')
      .eq('user_id', user.id)
      .single()
      .then(({ data }) => {
        if (data) {
          const fullName = [data.first_name, data.last_name].filter(Boolean).join(' ')
          if (fullName && !name) setName(fullName)
        }
      })
      .catch(() => {
        // Ignore - name will just be empty
      })
  }, [user])

  // Get form data from BookPage (preferred) or URL params (legacy).
  // If ?booking_id=X is in the URL, the customer is paying for an existing
  // booking that already has a pro assigned — we fetch the booking instead
  // of relying on formData.
  const passedFormData = (location.state as any)?.formData
  const existingBookingId = searchParams.get('booking_id')
  const isPayingExisting = !!existingBookingId
  const initialZip = passedFormData?.zipCode || searchParams.get('zip') || ''
  const serviceType = passedFormData?.serviceType || searchParams.get('service') || 'mowing'
  const lawnSize = passedFormData?.lawnSize || searchParams.get('size') || 'medium'

  // Pricing
  const servicePrices: Record<string, number> = {
    small: 35,
    medium: 45,
    large: 65,
    custom: 0,
  }
  const serviceLabels: Record<string, string> = {
    small: 'Small Yard',
    medium: 'Medium Yard',
    large: 'Large Yard',
    custom: 'Custom Quote',
  }
  const basePrice = servicePrices[lawnSize] || 45
  const serviceFee = 2.99

  // Generate booking ID. If we're paying for an existing booking (the
  // customer is coming back after a pro accepted), use that booking's id
  // instead of creating a new one.
  const [generatedBookingId] = useState(() => `bk_${crypto.randomUUID()}`)
  const bookingId = existingBookingId || generatedBookingId

  // Fetch the existing booking details so we can show them in the summary
  const [existingBooking, setExistingBooking] = useState<any | null>(null)
  const [bookingLookupDone, setBookingLookupDone] = useState(false)
  useEffect(() => {
    if (!existingBookingId || !user) return
    let cancelled = false
    supabase
      .from('bookings')
      .select(`
        *,
        address:addresses(street_1, city, state, zip_code),
        pro:provider_profiles(display_name)
      `)
      .eq('id', existingBookingId)
      .eq('customer_id', user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return
        setBookingLookupDone(true)
        if (error) {
          console.error('Failed to load existing booking:', error)
          return
        }
        setExistingBooking(data)
      })
    return () => { cancelled = true }
  }, [existingBookingId, user])

  // If paying for an existing booking, use the booking's stored price (the
  // customer already saw this number when they submitted the request).
  // Otherwise calculate from the form.
  const total = isPayingExisting && existingBooking
    ? Number(existingBooking.estimated_price)
    : basePrice + serviceFee
  const surchargeCap = isPayingExisting && existingBooking
    ? Number(existingBooking.overgrown_surcharge_max || 0)
    : 0
  // PA sales tax, stamped on the booking by the database.
  const taxRate = isPayingExisting && existingBooking ? Number((existingBooking as any).sales_tax_rate || 0) : 0
  // Friend's code or MowBucks (migration 55): comes off before tax. MowList
  // pays it; the pro's pay doesn't change.
  const discount = isPayingExisting && existingBooking
    ? Math.min(Math.max(0, Number(existingBooking.discount_amount || 0)), Math.max(0, total - 1)) : 0
  const salesTax = salesTaxOf(total - discount, taxRate)
  const totalWithTax = withSalesTax(total - discount, taxRate)
  const holdAmount = withSalesTax(total - discount + surchargeCap, taxRate)
  const surchargeWithTax = withSalesTax(surchargeCap, taxRate)

  // Add-ons the customer picked at booking time. BookPage already rolled their
  // price into estimated_price, so the charge has always been correct — but
  // nothing on this page ever displayed them, which is why add-ons seemed to
  // vanish between booking and checkout. Derive the base by subtracting the
  // add-on total back out so the summary adds up to what we're charging.
  const bookingAddons = isPayingExisting
    ? ((existingBooking?.selected_addons as any[] | null) ?? null)
    : null
  const addonList = hydrateAddons(bookingAddons)
  const addonTotal = calculateAddonTotal(bookingAddons)
  const displayBase = isPayingExisting && existingBooking
    ? Math.max(0, Number(existingBooking.estimated_price) - addonTotal)
    : basePrice

  // Card holds expire after about 7 days. For a visit more than 5 days out we
  // save the card now and hold it automatically 2 days before the visit
  // (hold-plan-visits). Sooner visits are held right away.
  const daysUntilVisit = existingBooking?.scheduled_date
    ? Math.round(
        (new Date(existingBooking.scheduled_date + 'T00:00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 86400000
      )
    : 0
  const holdLater = !!existingBooking && daysUntilVisit > 5
  const alreadyHandled = !!existingBooking && (
    ['authorized', 'captured'].includes(existingBooking.payment_status) || existingBooking.hold_scheduled
  )

  // Discounts: a friend's code saved from a /r/CODE link is tried first;
  // otherwise any MowBucks are used automatically.
  const [codeInput, setCodeInput] = useState('')
  const [codeError, setCodeError] = useState('')
  const [applyingCode, setApplyingCode] = useState(false)
  const [autoDiscountTried, setAutoDiscountTried] = useState(false)
  const canDiscount = !!existingBooking && !alreadyHandled && !existingBooking.payment_intent_id
  const setBookingDiscount = (amount: number, source: string) => {
    if (amount > 0) setExistingBooking((b: any) => (b ? { ...b, discount_amount: amount, discount_source: source } : b))
  }
  useEffect(() => {
    if (!existingBooking || autoDiscountTried || !canDiscount) return
    setAutoDiscountTried(true)
    if (Number(existingBooking.discount_amount || 0) > 0) return
    const saved = storedReferralCode()
    ;(async () => {
      if (saved) {
        try {
          const d = await applyReferralCode(existingBooking.id, saved)
          setBookingDiscount(d, 'referral')
          forgetReferralCode()
          return
        } catch (e) {
          setCodeInput(saved)
          setCodeError((e as Error).message)
        }
      }
      try {
        const used = await applyMyMowBucks(existingBooking.id)
        setBookingDiscount(used, 'mowbucks')
      } catch { /* no MowBucks */ }
    })()
  }, [existingBooking, autoDiscountTried, canDiscount])

  const handleApplyCode = async () => {
    if (!existingBooking || !codeInput.trim()) return
    setApplyingCode(true)
    setCodeError('')
    try {
      const d = await applyReferralCode(existingBooking.id, codeInput)
      setBookingDiscount(d, 'referral')
      forgetReferralCode()
    } catch (e) {
      setCodeError((e as Error).message)
    } finally {
      setApplyingCode(false)
    }
  }

  // Load saved payment methods
  useEffect(() => {
    if (!user) {
      setLoadingCards(false)
      return
    }
    listPaymentMethods(user.id)
      .then((res) => {
        setSavedCards(res.paymentMethods || [])
        // Default to using the first saved card if any
        if (res.paymentMethods && res.paymentMethods.length > 0) {
          const defaultCard = res.paymentMethods.find((c) => c.isDefault) || res.paymentMethods[0]
          setSelectedCardId(defaultCard.id)
        }
      })
      .catch((err) => {
        console.error('Failed to load saved cards:', err)
      })
      .finally(() => setLoadingCards(false))
  }, [user])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setPaymentError('')

    if (!stripe || !elements || !user) {
      setPaymentError('Payment system is still loading. Please try again.')
      return
    }

    // If using a saved card, we don't need the card element
    if (!selectedCardId) {
      const cardElement = elements.getElement(CardElement)
      if (!cardElement) {
        setPaymentError('Card element not found.')
        return
      }
    }

    setIsProcessing(true)

    if (holdLater) {
      try {
        // Save a new card (or use the saved one), then tell MowList to hold it
        // 2 days before the visit.
        if (!selectedCardId) {
          const cardElement = elements.getElement(CardElement)!
          const { clientSecret } = await createSetupIntent({ user_id: user.id, customer_email: email, customer_name: name })
          if (!clientSecret) throw new Error('No client secret returned from payment server')
          const { error, setupIntent } = await stripe.confirmCardSetup(clientSecret, {
            payment_method: { card: cardElement, billing_details: { name: name || undefined, email: email || undefined } },
          })
          if (error) throw new Error(error.message)
          if (setupIntent?.status !== 'succeeded') throw new Error(`Card setup status: ${setupIntent?.status}`)
        }
        const { error: rpcErr } = await supabase.rpc('schedule_card_hold', { p_booking_id: bookingId })
        if (rpcErr) throw rpcErr
        navigate(`/job/${bookingId}`, { replace: true })
      } catch (err: any) {
        reportError(err, 'checkout_hold_later', { booking_id: bookingId, saved_card: !!selectedCardId })
        setPaymentError(err.message || 'Could not save your card. Please try again.')
        setIsProcessing(false)
      }
      return
    }

    try {
      // Create PaymentIntent via Edge Function
      // The server reads the price and the customer from the booking itself.
      const intentParams: any = {
        booking_id: bookingId,
        customer_email: email,
        customer_name: name,
      }
      if (selectedCardId) {
        // Use saved card
        intentParams.payment_method_id = selectedCardId
      } else if (saveCard || existingBooking?.plan_id) {
        // Save the new card after payment. Weekly / every-2-weeks plans always
        // save it: later visits are held on this card automatically.
        intentParams.save_card = true
      }

      const data = await createPaymentIntent(intentParams)
      const { clientSecret } = data
      if (!clientSecret) {
        throw new Error('No client secret returned from payment server')
      }

      let paymentIntent
      if (selectedCardId) {
        // Use saved card - confirm without user interaction
        const { error, paymentIntent: pi } = await stripe.confirmCardPayment(clientSecret)
        if (error) throw new Error(error.message)
        paymentIntent = pi
      } else {
        // New card - get card element
        const cardElement = elements.getElement(CardElement)
        if (!cardElement) throw new Error('Card element not found')

        const { error, paymentIntent: pi } = await stripe.confirmCardPayment(clientSecret, {
          payment_method: {
            card: cardElement,
            billing_details: {
              name: name || undefined,
              email: email || undefined,
            },
          },
        })
        if (error) throw new Error(error.message)
        paymentIntent = pi
      }

      // MowList authorizes the card now and captures later (pay-on-completion),
      // so a successful confirmation lands on `requires_capture`, NOT
      // `succeeded`. Treating only `succeeded` as success made every real
      // booking show "Payment status: requires_capture" to the customer even
      // though their card had been authorized correctly.
      const authorized =
        paymentIntent?.status === 'requires_capture' ||
        paymentIntent?.status === 'succeeded' ||
        paymentIntent?.status === 'processing'

      if (authorized) {
        // Straight to the live job screen: matching starts there.
        navigate(`/job/${bookingId}`, { replace: true })
      } else {
        throw new Error(`Payment status: ${paymentIntent?.status}`)
      }
    } catch (err: any) {
      reportError(err, 'checkout', { booking_id: bookingId, saved_card: !!selectedCardId })
      setPaymentError(err.message || 'Payment failed. Please try again.')
      setIsProcessing(false)
    }
  }

  // Every payment must belong to a booking that already exists. Without a
  // booking_id this page used to charge the card first and try to create the
  // booking afterwards — if that failed, the customer paid for nothing.
  if (!isPayingExisting) {
    return <Navigate to="/book" replace />
  }

  // Never show a made-up price: until this customer's own booking has loaded,
  // there is nothing to pay. (Before, a signed-out visitor or another account
  // saw an old $45 + $2.99 "service fee" checkout.)
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 flex items-center justify-center">
        <div className="bg-white rounded-xl p-6 max-w-md w-full border border-slate-200 text-center">
          <Lock className="text-[#2E7D46] mx-auto mb-3" size={32} />
          <h2 className="text-lg font-bold text-slate-900 mb-2">Sign in to finish booking</h2>
          <p className="text-slate-600 text-sm mb-5">Sign in with the account you booked with to confirm your mow.</p>
          <Link
            to="/login/customer"
            state={{ from: `${location.pathname}${location.search}` }}
            className="inline-flex items-center justify-center w-full min-h-[44px] bg-[#2E7D46] text-white rounded-xl font-semibold hover:bg-[#1F5135]"
          >
            Sign in
          </Link>
        </div>
      </div>
    )
  }
  if (!existingBooking) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 flex items-center justify-center">
        <div className="bg-white rounded-xl p-6 max-w-md w-full border border-slate-200 text-center">
          {!bookingLookupDone ? (
            <>
              <Loader2 className="animate-spin text-[#2E7D46] mx-auto mb-3" size={32} />
              <p className="text-slate-600 text-sm">Loading your booking…</p>
            </>
          ) : (
            <>
              <AlertCircle className="text-amber-500 mx-auto mb-3" size={32} />
              <h2 className="text-lg font-bold text-slate-900 mb-2">We couldn’t find this booking on your account</h2>
              <p className="text-slate-600 text-sm mb-5">Make sure you’re signed in with the account you booked with, or start a new booking.</p>
              <Link to="/book" className="inline-flex items-center justify-center w-full min-h-[44px] bg-[#2E7D46] text-white rounded-xl font-semibold hover:bg-[#1F5135]">
                Book a mow
              </Link>
            </>
          )}
        </div>
      </div>
    )
  }

  if (!stripePromise) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 flex items-center justify-center">
        <div className="bg-white rounded-xl p-6 max-w-md border border-red-200">
          <AlertCircle className="text-red-500 mb-3" size={32} />
          <h2 className="text-lg font-bold text-slate-900 mb-2">Payment Not Configured</h2>
          <p className="text-slate-600 text-sm">
            Stripe is not configured. The site admin needs to set VITE_STRIPE_PUBLISHABLE_KEY.
          </p>
        </div>
      </div>
    )
  }

  // Already paid or card already saved for this booking: nothing to do here.
  if (alreadyHandled) {
    return <Navigate to={`/job/${existingBookingId}`} replace />
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-3xl mx-auto">
        <Link
          to={`/book?zip=${initialZip}`}
          className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 mb-4"
        >
          <ChevronLeft size={18} /> Back to booking
        </Link>

        <h1 className="text-3xl font-bold text-slate-900 mb-2">Confirm your mow</h1>
        <p className="text-slate-600 mb-6">Last step. Then we find your pro right away.</p>

        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              {/* Service summary */}
              <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
                <h2 className="font-semibold text-slate-900 mb-3">Service</h2>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-slate-900">
                      {(isPayingExisting && existingBooking
                        ? serviceLabels[existingBooking.yard_size_category === 'standard'
                            ? 'medium'
                            : existingBooking.yard_size_category]
                        : serviceLabels[lawnSize]) || 'Lawn Service'}
                    </p>
                    <p className="text-sm text-slate-500">Lawn mowing</p>
                  </div>
                  <p className="font-semibold text-slate-900">${displayBase.toFixed(2)}</p>
                </div>

                {/* Add-ons the customer selected at booking time */}
                {addonList.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
                    <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                      Add-ons
                    </p>
                    {addonList.map((a) => (
                      <div key={a.id} className="flex items-center justify-between text-sm">
                        <span className="text-slate-700">
                          {a.icon} {a.name}
                        </span>
                        <span className="text-slate-900">${a.price.toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Contact info */}
              <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
                <h2 className="font-semibold text-slate-900 mb-3">Contact</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Name on card</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Jane Doe"
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="jane@example.com"
                      className="w-full px-3 py-2.5 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent"
                    />
                  </div>
                </div>
              </div>

              {/* Friend's code / MowBucks */}
              {isPayingExisting && existingBooking && (discount > 0 || canDiscount) && (
                <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
                  {discount > 0 ? (
                    <div className="flex items-center gap-3 rounded-lg bg-green-50 border border-green-200 p-3">
                      <Check size={18} className="text-[#2E7D46] flex-shrink-0" />
                      <p className="text-sm text-green-900">
                        <span className="font-semibold">${discount.toFixed(2)} off</span>{' '}
                        {existingBooking.discount_source === 'mowbucks' ? 'with your MowBucks' : "with your friend's code"}
                      </p>
                    </div>
                  ) : (
                    <>
                      <label htmlFor="ref-code" className="font-semibold text-slate-900 block mb-2">Have a friend's code?</label>
                      <div className="flex gap-2">
                        <input
                          id="ref-code"
                          value={codeInput}
                          onChange={(e) => { setCodeInput(e.target.value.toUpperCase()); setCodeError('') }}
                          placeholder="e.g. JANE7K2Q"
                          autoComplete="off"
                          autoCapitalize="characters"
                          className="flex-1 min-w-0 px-3 py-2.5 border border-slate-200 rounded-lg uppercase tracking-wide focus:outline-none focus:ring-2 focus:ring-green-200"
                        />
                        <button
                          type="button"
                          onClick={handleApplyCode}
                          disabled={applyingCode || !codeInput.trim()}
                          className="px-4 py-2.5 rounded-lg bg-slate-900 text-white font-semibold text-sm disabled:opacity-50"
                        >
                          {applyingCode ? <Loader2 size={16} className="animate-spin" /> : 'Apply'}
                        </button>
                      </div>
                      {codeError
                        ? <p className="text-sm text-red-600 mt-2">{codeError}</p>
                        : <p className="text-xs text-slate-500 mt-2">New to MowList? A friend's code takes $10 off your first mow.</p>}
                    </>
                  )}
                </div>
              )}

              {/* Payment method selector */}
              <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5">
                <h2 className="font-semibold text-slate-900 mb-3 flex items-center gap-2">
                  <CreditCard size={18} /> Payment method
                </h2>

                {loadingCards ? (
                  <div className="flex items-center justify-center py-6">
                    <Loader2 size={20} className="animate-spin text-slate-400" />
                  </div>
                ) : (
                  <div className="space-y-3">
                    {/* Saved cards */}
                    {savedCards.length > 0 && savedCards.map((card) => (
                      <label
                        key={card.id}
                        className={`flex items-center gap-3 p-3 border-2 rounded-lg cursor-pointer transition-colors ${
                          selectedCardId === card.id
                            ? 'border-[#2E7D46] bg-green-50'
                            : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name="payment_method"
                          checked={selectedCardId === card.id}
                          onChange={() => setSelectedCardId(card.id)}
                          className="w-4 h-4 accent-[#2E7D46]"
                        />
                        <div className="flex-1">
                          <div className="font-medium text-slate-900 text-sm">
                            {getCardBrandLabel(card.brand)} ending in {card.last4}
                          </div>
                          <div className="text-xs text-slate-500">
                            Expires {String(card.expMonth).padStart(2, '0')}/{String(card.expYear).slice(-2)}
                            {card.isDefault && <span className="ml-2 text-[#2E7D46] font-medium">Default</span>}
                          </div>
                        </div>
                        {selectedCardId === card.id && (
                          <Check size={18} className="text-[#2E7D46]" />
                        )}
                      </label>
                    ))}

                    {/* New card option */}
                    <label
                      className={`flex items-center gap-3 p-3 border-2 rounded-lg cursor-pointer transition-colors ${
                        selectedCardId === null
                          ? 'border-[#2E7D46] bg-green-50'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name="payment_method"
                        checked={selectedCardId === null}
                        onChange={() => setSelectedCardId(null)}
                        className="w-4 h-4 accent-[#2E7D46]"
                      />
                      <div className="flex-1">
                        <div className="font-medium text-slate-900 text-sm">Use a new card</div>
                        <div className="text-xs text-slate-500">Enter card details below</div>
                      </div>
                    </label>

                    {/* Stripe card element (shown when new card is selected) */}
                    {selectedCardId === null && (
                      <div className="mt-3 border border-slate-200 rounded-lg p-4 bg-slate-50">
                        <CardElement
                          options={{
                            style: {
                              base: {
                                fontSize: '16px',
                                color: '#1e293b',
                                fontFamily: 'system-ui, -apple-system, sans-serif',
                                '::placeholder': { color: '#94a3b8' },
                              },
                              invalid: { color: '#dc2626' },
                            },
                            hidePostalCode: true,
                          }}
                          onChange={(e) => {
                            setCardComplete(e.complete)
                            if (e.error) setPaymentError(e.error.message)
                            else setPaymentError('')
                          }}
                        />
                      </div>
                    )}

                    {/* Save card checkbox (only for new cards) */}
                    {selectedCardId === null && existingBooking?.plan_id && (
                      <p className="text-xs text-slate-600 mt-2">
                        This card is saved for your plan. Each future visit is held on it 2 days ahead and charged only after you approve the work.
                      </p>
                    )}
                    {selectedCardId === null && !existingBooking?.plan_id && (
                      <label className="flex items-center gap-2 mt-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={saveCard}
                          onChange={(e) => setSaveCard(e.target.checked)}
                          className="w-4 h-4 accent-[#2E7D46]"
                        />
                        <span className="text-sm text-slate-700">
                          Save this card for faster checkout next time
                        </span>
                      </label>
                    )}
                  </div>
                )}

                <p className="text-xs text-slate-500 mt-3 flex items-center gap-1">
                  <Lock size={12} /> Secured by Stripe. We never see your card details.
                </p>
                {/* Local / preview testing only — never on mowlist.com (src/lib/testCardHint.ts) */}
                {SHOW_TEST_CARD_HINT && (
                  <p className="text-xs text-slate-400 mt-1">
                    Test card: <span className="font-mono">4242 4242 4242 4242</span> · any future date · any CVC
                  </p>
                )}
              </div>

              {paymentError && (
                <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2">
                  <AlertCircle size={16} className="text-red-500 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-red-700">{paymentError}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={
                  !stripe ||
                  isProcessing ||
                  (!selectedCardId && !cardComplete)
                }
                className="w-full bg-[#2E7D46] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#1F5135] transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isProcessing ? (
                  <>
                    <Loader2 size={20} className="animate-spin" /> Processing...
                  </>
                ) : (
                  <>
                    <Lock size={20} /> {holdLater ? 'Save card & book' : `Hold $${holdAmount.toFixed(2)} on card`}
                  </>
                )}
              </button>
              {!stripe && (
                <p className="text-sm text-slate-500 mt-2 text-center" role="status">
                  Loading the secure card form… If this button stays gray, refresh the page.
                </p>
              )}

              <p className="text-xs text-slate-600 text-center leading-relaxed">
                {holdLater && <>We'll hold ${holdAmount.toFixed(2)} on this card 2 days before your visit. </>}
                You're not charged now. You're charged ${totalWithTax.toFixed(2)}{salesTax > 0 && ' (tax included)'} only after you approve the finished work
                {surchargeCap > 0 && (
                  <> (plus ${surchargeWithTax.toFixed(2)} only if the lawn is over 9 inches and the pro photographs it)</>
                )}
                . Cancel free until your pro is on the way.{' '}
                <Link to="/guarantee" className="font-semibold text-[#1F5135] underline">Done Right Policy</Link>
              </p>
              <PlatformDisclaimer />

              <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
                <Shield size={12} /> 256-bit SSL encryption
              </div>
            </div>

            {/* Order summary */}
            <div className="lg:col-span-1">
              <div className="bg-white rounded-xl shadow-sm border border-slate-100 p-5 sticky top-4">
                <h2 className="font-semibold text-slate-900 mb-4">Order Summary</h2>
                {isPayingExisting && existingBooking ? (
                  <div className="space-y-3 text-sm">
                    <div>
                      <span className="text-slate-500">Service</span>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {serviceLabels[existingBooking.yard_size_category] || serviceLabels[lawnSize] || 'Lawn Service'}
                      </div>
                    </div>
                    {existingBooking.scheduled_date && (
                      <div>
                        <span className="text-slate-500">When</span>
                        <div className="font-medium text-slate-900 mt-0.5">
                          {new Date(existingBooking.scheduled_date + 'T00:00:00').toLocaleDateString('en-US', {
                            weekday: 'short', month: 'short', day: 'numeric',
                          })}
                          {existingBooking.scheduled_time_window && ` · ${existingBooking.scheduled_time_window}`}
                        </div>
                      </div>
                    )}
                    {existingBooking.address && (
                      <div>
                        <span className="text-slate-500">Where</span>
                        <div className="font-medium text-slate-900 mt-0.5">
                          {existingBooking.address.street_1}
                          <br />
                          <span className="text-slate-500 font-normal">
                            {existingBooking.address.city}, {existingBooking.address.state} {existingBooking.address.zip_code}
                          </span>
                        </div>
                      </div>
                    )}
                    {existingBooking.pro?.display_name && (
                      <div>
                        <span className="text-slate-500">Your pro</span>
                        <div className="font-medium text-[#2E7D46] mt-0.5">
                          {existingBooking.pro.display_name}
                        </div>
                      </div>
                    )}
                    <div className="border-t border-slate-200 pt-3 space-y-1.5">
                      <div className="flex justify-between">
                        <span className="text-slate-600">Lawn mowing</span>
                        <span className="text-slate-900">${displayBase.toFixed(2)}</span>
                      </div>
                      {addonList.map((a) => (
                        <div key={a.id} className="flex justify-between">
                          <span className="text-slate-600">{a.icon} {a.name}</span>
                          <span className="text-slate-900">${a.price.toFixed(2)}</span>
                        </div>
                      ))}
                      {discount > 0 && (
                        <div className="flex justify-between">
                          <span className="text-[#2E7D46]">{existingBooking.discount_source === 'mowbucks' ? 'MowBucks' : "Friend's code"}</span>
                          <span className="text-[#2E7D46]">−${discount.toFixed(2)}</span>
                        </div>
                      )}
                      {salesTax > 0 && (
                        <div className="flex justify-between">
                          <span className="text-slate-600">PA sales tax ({taxPercentLabel(taxRate)})</span>
                          <span className="text-slate-900">${salesTax.toFixed(2)}</span>
                        </div>
                      )}
                    </div>
                    <div className="border-t border-slate-200 pt-3 flex justify-between font-semibold text-base">
                      <span className="text-slate-900">Total</span>
                      <span className="text-[#2E7D46]">${totalWithTax.toFixed(2)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Service ({serviceLabels[lawnSize]})</span>
                      <span className="text-slate-900">${basePrice.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600">Service fee</span>
                      <span className="text-slate-900">${serviceFee.toFixed(2)}</span>
                    </div>
                    <div className="border-t border-slate-200 pt-2 flex justify-between font-semibold text-base">
                      <span className="text-slate-900">Total</span>
                      <span className="text-[#2E7D46]">${total.toFixed(2)}</span>
                    </div>
                  </div>
                )}
                <p className="text-xs text-slate-500 mt-4">
                  No booking fees. Your pro is paid after you approve the work.
                </p>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function CheckoutPage() {
  if (!stripePromise) {
    return (
      <div className="min-h-screen bg-slate-50 p-4 flex items-center justify-center">
        <div className="bg-white rounded-xl p-6 max-w-md border border-red-200">
          <AlertCircle className="text-red-500 mb-3" size={32} />
          <h2 className="text-lg font-bold text-slate-900 mb-2">Payment Not Configured</h2>
          <p className="text-slate-600 text-sm">
            Stripe is not configured. Please set VITE_STRIPE_PUBLISHABLE_KEY in the environment.
          </p>
          <Link to="/" className="inline-block mt-4 text-[#2E7D46] hover:underline">
            ← Back to home
          </Link>
        </div>
      </div>
    )
  }

  return (
    <Elements stripe={stripePromise}>
      <CheckoutForm />
    </Elements>
  )
}
