import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { Check, ChevronRight, MapPin, Calendar, CreditCard, Clock, Home, RefreshCw, Star, Shield, Lock, Upload, X, Phone, Mail, MessageSquare, AlertCircle, Plus, Heart, Loader2 } from 'lucide-react'
import { useAuth } from '../lib/auth-context'
import { supabase } from '../lib/supabase'
import { createAddress, createBooking } from '../lib/api'
import { ADDON_CATALOG, ADDON_BY_ID, calculateAddonTotal, calculatePlatformFee, calculateProPayout, isAddonAvailableFor, calculateOvergrownCap, OVERGROWN_HEIGHT_INCHES } from '../lib/addons'
import { geocodeAddress } from '../lib/geocode'
import { getCustomerFavorites, type Favorite } from '../lib/api'

export default function BookPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const initialZip = searchParams.get('zip') || ''
  const { user, loading: authLoading } = useAuth()

  // State for saved address
  const [savedAddress, setSavedAddress] = useState<{ id: string; street_1: string; city: string; state: string; zip_code: string } | null>(null)
  const [useExistingAddress, setUseExistingAddress] = useState(false)
  // Set synchronously as soon as the customer edits any address field. A ref is
  // intentional here: an in-flight default-address request must see the lock
  // immediately, before React has committed the corresponding state update.
  const hasManuallyEditedAddress = useRef(false)

  // Favorited pros (shown at top of /book for returning customers)
  const [favorites, setFavorites] = useState<Favorite[]>([])
  const [selectedFavoriteId, setSelectedFavoriteId] = useState<string | null>(null)

  // Load saved default address on mount
  useEffect(() => {
    let cancelled = false

    const loadSavedAddress = async () => {
      if (!user?.id) return
      try {
        const { data: profile, error: profileError } = await supabase
          .from('customer_profiles')
          .select('default_address_id')
          .eq('user_id', user.id)
          .maybeSingle()

        if (profileError) throw profileError
        if (cancelled || !profile?.default_address_id) return

        const { data: address, error: addressError } = await supabase
          .from('addresses')
          .select('id, street_1, city, state, zip_code')
          .eq('id', profile.default_address_id)
          .eq('user_id', user.id)
          .maybeSingle()

        if (addressError) throw addressError
        if (!cancelled && address) {
          setSavedAddress(address)

          // Keep the saved address available for submit-time comparison, but
          // never overwrite fields after the customer has begun entering a
          // custom location while these requests were in flight.
          if (hasManuallyEditedAddress.current) return

          setUseExistingAddress(true)
          setFormData(prev => ({
            ...prev,
            address: address.street_1,
            city: address.city,
            state: address.state,
            zipCode: address.zip_code,
          }))
        }
      } catch (err) {
        console.error('Error loading saved address:', err)
      }
    }
    loadSavedAddress()

    return () => { cancelled = true }
  }, [user?.id])

  // Load customer's favorited pros (for "Use a pro you've used before")
  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    getCustomerFavorites(user.id).then((res) => {
      if (cancelled) return
      if (!res.error) setFavorites(res.data || [])
    })
    return () => { cancelled = true }
  }, [user?.id])

  // Load customer profile (name + phone) so we can prefill the custom quote contact info
  const [profilePrefill, setProfilePrefill] = useState<{ firstName: string; lastName: string; phone: string }>({ firstName: '', lastName: '', phone: '' })
  useEffect(() => {
    const loadProfile = async () => {
      if (!user?.id) return
      try {
        const [profileResult, userResult] = await Promise.all([
          supabase
            .from('customer_profiles')
            .select('first_name, last_name')
            .eq('user_id', user.id)
            .maybeSingle(),
          supabase
            .from('users')
            .select('phone')
            .eq('id', user.id)
            .maybeSingle(),
        ])

        if (profileResult.error) throw profileResult.error
        if (userResult.error) throw userResult.error

        const profile = profileResult.data
        const phone = userResult.data?.phone || ''
        if (profile || phone) {
          setProfilePrefill({
            firstName: profile?.first_name || '',
            lastName: profile?.last_name || '',
            phone,
          })
          setFormData(prev => ({
            ...prev,
            name: profile?.first_name ? `${profile.first_name} ${profile.last_name || ''}`.trim() : prev.name,
            phone: phone || prev.phone,
          }))
        }
      } catch (err) {
        console.error('Error loading customer profile:', err)
      }
    }
    loadProfile()
  }, [user?.id])

  // Additional session check - verify Supabase session is active
  const [sessionChecked, setSessionChecked] = useState(false)
  useEffect(() => {
    const checkSession = async () => {
      if (user) {
        const { data: { session } } = await supabase.auth.getSession()
        console.log('Supabase session check:', session ? 'Active' : 'None', 'User ID:', user.id)
        if (!session) {
          console.error('No active session despite user being set!')
        }
        setSessionChecked(true)
      }
    }
    checkSession()
  }, [user])

  // Redirect to login if not authenticated
  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/signup/customer', { state: { from: '/book' } })
    }
  }, [user, authLoading, navigate])

  const [step, setStep] = useState(1)
  const [isCustomQuote, setIsCustomQuote] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The quote ID returned after the custom quote request is submitted
  const [submittedQuoteId, setSubmittedQuoteId] = useState<string | null>(null)
  // The summary of what was submitted, for the confirmation page
  const [submittedQuoteSummary, setSubmittedQuoteSummary] = useState<{ propertyType: string; address: string; zipCode: string; contactMethod: string; contactValue: string } | null>(null)

  const [formData, setFormData] = useState({
    address: '',
    zipCode: initialZip,
    city: '',
    state: '',
    lawnSize: 'medium',
    serviceType: 'recurring',
    frequency: 'weekly',
    date: '',
    time: '',
    name: user?.email?.split('@')[0] || '',
    email: user?.email || '',
    phone: '',
    // Special Instructions fields
    specialInstructions: '',
    instructionPhotos: [] as string[],
    instructionTags: [] as string[],
    // Quote-specific fields
    propertyType: 'residential',
    propertyTypeOther: '',
    yardNotes: '',
    specialConditions: [] as string[],
    contactPreference: 'email',
    preferredTiming: 'flexible',
    photos: [] as string[],
    // Add-ons (lawn mowing only)
    selectedAddons: [] as Array<{ id: string; name: string; price: number; icon: string }>,
  })

  const frequencies = [
    { id: 'one-time', name: 'One-Time', description: 'Single service visit' },
    { id: 'weekly', name: 'Weekly', description: 'Every week - save 10%' },
    { id: 'biweekly', name: 'Bi-Weekly', description: 'Every two weeks - save 5%' },
    { id: 'monthly', name: 'Monthly', description: 'Once per month' },
    { id: 'custom', name: 'Custom Plan', description: "Let's discuss your needs" },
  ]

  const timeSlots = [
    '8:00 AM',
    '9:00 AM',
    '10:00 AM',
    '11:00 AM',
    '12:00 PM',
    '1:00 PM',
    '2:00 PM',
    '3:00 PM',
    '4:00 PM',
    '5:00 PM',
  ]

  const updateForm = (field: string, value: string | string[]) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const updateAddressField = (field: 'address' | 'city' | 'state' | 'zipCode', value: string) => {
    hasManuallyEditedAddress.current = true
    setUseExistingAddress(false)
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleLawnSizeChange = (size: string) => {
    updateForm('lawnSize', size)
    setIsCustomQuote(size === 'custom')
  }

  const toggleSpecialCondition = (condition: string) => {
    setFormData(prev => {
      const conditions = prev.specialConditions.includes(condition)
        ? prev.specialConditions.filter(c => c !== condition)
        : [...prev.specialConditions, condition]
      return { ...prev, specialConditions: conditions }
    })
  }

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (files) {
      const newPhotos = Array.from(files).slice(0, 5 - formData.photos.length).map((_, idx) =>
        `https://picsum.photos/seed/${Date.now() + idx}/400/300`
      )
      setFormData(prev => ({ ...prev, photos: [...prev.photos, ...newPhotos].slice(0, 5) }))
    }
  }

  const removePhoto = (index: number) => {
    setFormData(prev => ({ ...prev, photos: prev.photos.filter((_, i) => i !== index) }))
  }

  const toggleInstructionTag = (tag: string) => {
    setFormData(prev => {
      const tags = prev.instructionTags.includes(tag)
        ? prev.instructionTags.filter(t => t !== tag)
        : [...prev.instructionTags, tag]
      return { ...prev, instructionTags: tags }
    })
  }

  const handleInstructionPhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (files) {
      const newPhotos = Array.from(files).slice(0, 5 - formData.instructionPhotos.length).map((_, idx) =>
        `https://picsum.photos/seed/${Date.now() + idx}/400/300`
      )
      setFormData(prev => ({ ...prev, instructionPhotos: [...prev.instructionPhotos, ...newPhotos].slice(0, 5) }))
    }
  }

  const removeInstructionPhoto = (index: number) => {
    setFormData(prev => ({ ...prev, instructionPhotos: prev.instructionPhotos.filter((_, i) => i !== index) }))
  }

  const propertyTagOptions = [
    { id: 'pets', label: 'Pets on property', icon: '🐶' },
    { id: 'locked_gate', label: 'Locked gate', icon: '🔒' },
    { id: 'hills_slopes', label: 'Steep slopes / hills', icon: '⛰️' },
    { id: 'overgrown_grass', label: 'Overgrown / tall grass', icon: '🌱' },
    { id: 'water_features', label: 'Water features', icon: '💧' },
    { id: 'fragile', label: 'Fragile landscaping', icon: '🌷' },
    { id: 'obstacles', label: 'Obstacles to avoid', icon: '⚠️' },
    { id: 'call_first', label: 'Call before arriving', icon: '📞' },
  ]

  const nextStep = () => {
    if (isCustomQuote && step === 2) {
      setStep(5) // Go to details
    } else if (isCustomQuote && step === 5) {
      setStep(8) // Skip to confirmation
    } else {
      setStep(step + 1)
    }
  }

  const prevStep = () => {
    if (isCustomQuote && step === 5) {
      setStep(2)
    } else {
      setStep(step - 1)
    }
  }

  // Mowing only (after the frequency discount), without add-ons.
  const calculateMowingBase = () => {
    let base = formData.lawnSize === 'small' ? 35 : formData.lawnSize === 'medium' ? 45 : formData.lawnSize === 'large' ? 65 : 0
    if (formData.frequency === 'weekly') base = base * 0.9
    if (formData.frequency === 'biweekly') base = base * 0.95
    return Math.round(base)
  }

  const calculatePrice = () => {
    const addonTotal = calculateAddonTotal(formData.selectedAddons)
    return calculateMowingBase() + addonTotal
  }

  const overgrownCap = calculateOvergrownCap(calculateMowingBase())
  const [acceptedSurchargeTerms, setAcceptedSurchargeTerms] = useState(false)

  const mapYardSizeToSchema = (size: string): 'small' | 'standard' | 'large' | 'custom_quote' => {
    if (size === 'medium') return 'standard'
    if (size === 'custom') return 'custom_quote'
    return size as 'small' | 'standard' | 'large' | 'custom_quote'
  }

  const mapFrequencyToSchema = (freq: string): 'one_time' | 'weekly' | 'biweekly' => {
    if (freq === 'one-time' || freq === 'monthly' || freq === 'custom') return 'one_time'
    return freq as 'one_time' | 'weekly' | 'biweekly'
  }

  // Create a production-schema booking that the provider marketplace can claim.
  const handleSubmitBooking = async () => {
    setLoading(true)
    setError(null)
    try {
      if (!user?.id) throw new Error('Please sign in before booking.')

      // Reuse the saved address only while the entered values still match it.
      const matchesSavedAddress = !!savedAddress &&
        formData.address.trim() === savedAddress.street_1.trim() &&
        formData.city.trim().toLowerCase() === savedAddress.city.trim().toLowerCase() &&
        formData.state.trim().toUpperCase() === savedAddress.state.trim().toUpperCase() &&
        formData.zipCode.trim() === savedAddress.zip_code.trim()

      let addressId = matchesSavedAddress ? savedAddress.id : null

      if (!addressId) {
        // A new/edited address must be persisted first because bookings stores
        // an address_id foreign key rather than duplicate address text columns.
        const coords = await geocodeAddress(
          formData.address,
          formData.city,
          formData.state,
          formData.zipCode
        )

        const { data: address, error: addressError } = await createAddress({
          user_id: user.id,
          street_1: formData.address.trim(),
          city: formData.city.trim(),
          state: formData.state.trim().toUpperCase(),
          zip_code: formData.zipCode.trim(),
          country: 'USA',
          latitude: coords?.latitude ?? null,
          longitude: coords?.longitude ?? null,
          formatted_address: coords?.formattedAddress || null,
          geocoded_at: coords ? new Date().toISOString() : null,
          geocode_source: coords?.source || null,
        } as any)

        if (addressError || !address) {
          throw addressError || new Error('Failed to save the service address.')
        }
        addressId = address.id
      }

      const total = calculatePrice()
      const { data: newBooking, error: bookingError } = await createBooking({
        customer_id: user.id,
        address_id: addressId,
        yard_size_category: mapYardSizeToSchema(formData.lawnSize),
        service_type: 'lawn_mowing',
        service_frequency: mapFrequencyToSchema(formData.frequency),
        scheduled_date: formData.date || null,
        scheduled_time_window: formData.time || null,
        estimated_price: total,
        platform_fee: calculatePlatformFee(total),
        provider_payout_amount: calculateProPayout(total),
        payment_status: 'pending',
        booking_status: selectedFavoriteId ? 'provider_assigned' : 'requested',
        provider_id: selectedFavoriteId || null,
        notes: [
          formData.instructionTags.length
            ? 'Tags: ' + formData.instructionTags
                .map(id => {
                  const t = propertyTagOptions.find(p => p.id === id);
                  return t ? t.label : id;
                })
                .join(', ')
            : '',
          (formData.specialInstructions || '').trim()
        ].filter(Boolean).join('\n\n') || null,
        selected_addons: formData.selectedAddons,
        overgrown_surcharge_max: overgrownCap,
        surcharge_terms_accepted_at: acceptedSurchargeTerms ? new Date().toISOString() : null,
        }) as any
      if (bookingError || !newBooking) {
        throw bookingError || new Error('Failed to create booking.')
      }

      navigate(`/booking-pending/${newBooking.id}`)
    } catch (err: any) {
      console.error('Booking submission error:', err)
      setError(err.message || 'Failed to submit booking. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const getSteps = () => {
    if (isCustomQuote) {
      return [
        { number: 1, title: 'Address', realStep: 1 },
        { number: 2, title: 'Service', realStep: 2 },
        { number: 3, title: 'Details', realStep: 5 },
        { number: 4, title: 'Confirm', realStep: 8 },
      ]
    }
    return [
      { number: 1, title: 'Address', realStep: 1 },
      { number: 2, title: 'Service', realStep: 2 },
      { number: 3, title: 'Schedule', realStep: 3 },
      { number: 4, title: 'Instructions', realStep: 4 },
      { number: 5, title: 'Account', realStep: 5 },
      { number: 6, title: 'Review', realStep: 6 },
      { number: 7, title: 'Confirm', realStep: 7 },
    ]
  }

  const steps = getSteps()
  const currentDisplayStep = steps.find((s) => s.realStep === step)?.number || 1

  if (authLoading) {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-green-600"></div>
      </div>
    )
  }

  if (!user) return null

  return (
    <div className="relative pt-20 pb-12 bg-slate-50 min-h-screen">
      <div className="max-w-md mx-auto px-4">
        {/* Progress Steps - Compact mobile */}
        <div className="mb-6">
          <div className="flex items-center justify-between overflow-x-auto pb-2">
            {steps.map((s, index) => {
              const currentStepNum = currentDisplayStep
              return (
                <div key={s.number} className="flex items-center flex-shrink-0">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-semibold text-xs transition-all ${
                    currentStepNum >= s.number ? 'bg-[#22C55E] text-white shadow-md shadow-green-200' : 'bg-slate-200 text-slate-500'
                  }`} >
                    {currentStepNum > s.number ? <Check size={14} /> : s.number}
                  </div>
                  {index < steps.length - 1 && (
                    <div className={`w-8 sm:w-16 h-1 mx-1 sm:mx-2 rounded-full transition-all ${
                      currentStepNum > s.number ? 'bg-[#22C55E]' : 'bg-slate-200'
                    }`} />
                  )}
                </div>
              )
            })}
          </div>
          <div className="flex justify-between mt-2 overflow-x-auto px-1">
            {steps.map((s) => {
              const currentStepNum = currentDisplayStep
              return (
                <span key={s.number} className={`text-xs flex-shrink-0 ${
                  currentStepNum >= s.number ? 'text-[#22C55E] font-semibold' : 'text-slate-400'
                }`} >
                  {s.title}
                </span>
              )
            })}
          </div>
        </div>

        {/* Step Cards */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-6">
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-600 text-xs flex items-center gap-2">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: Address */}
          {step === 1 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Where is your property?</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Street Address</label>
                  <input
                    type="text"
                    value={formData.address}
                    onChange={(e) => updateAddressField('address', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="123 Lawn Street"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">City</label>
                    <input
                      type="text"
                      value={formData.city}
                      onChange={(e) => updateAddressField('city', e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                      placeholder="Dallas"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">State</label>
                    <input
                      type="text"
                      value={formData.state}
                      onChange={(e) => updateAddressField('state', e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                      placeholder="TX"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Zip Code</label>
                  <input
                    type="text"
                    value={formData.zipCode}
                    onChange={(e) => updateAddressField('zipCode', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="75201"
                  />
                </div>
                <button
                  onClick={nextStep}
                  disabled={!formData.address || !formData.zipCode}
                  className="w-full bg-[#22C55E] hover:bg-green-600 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-all flex items-center justify-center gap-1 mt-6 text-sm"
                >
                  Continue <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: Service Selection */}
          {step === 2 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Choose Your Yard Size</h2>
              <div className="grid grid-cols-1 gap-3 mb-6">
                {[
                  { id: 'small', title: 'Small Yard', desc: 'Up to 3,000 sq ft (Townhomes/Courtyards)', price: '$35' },
                  { id: 'medium', title: 'Standard Yard', desc: '3,000 - 8,000 sq ft (Typical suburban lawn)', price: '$45' },
                  { id: 'large', title: 'Large Yard', desc: '8,000 - 15,000 sq ft (Quarter-acre+ lot)', price: '$65' },
                  { id: 'custom', title: 'Custom Quote', desc: 'Over 15,000 sq ft or highly complex acreage', price: 'Free Quote' },
                ].map((size) => (
                  <button
                    key={size.id}
                    onClick={() => handleLawnSizeChange(size.id)}
                    className={`flex justify-between items-center p-4 border text-left rounded-xl transition-all ${
                      formData.lawnSize === size.id ? 'border-[#22C55E] bg-green-50/50 ring-2 ring-green-100' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-semibold text-slate-900 text-sm">{size.title}</div>
                      <div className="text-slate-400 text-xs mt-0.5">{size.desc}</div>
                    </div>
                    <div className="font-bold text-[#22C55E] text-sm">{size.price}</div>
                  </button>
                ))}
              </div>

              {!isCustomQuote && (
                <div className="mb-6">
                  <h3 className="font-bold text-slate-900 mb-3 text-sm">Select Service Frequency</h3>
                  <div className="grid grid-cols-1 gap-2">
                    {frequencies.slice(0, 4).map((f) => (
                      <button
                        key={f.id}
                        onClick={() => updateForm('frequency', f.id)}
                        className={`p-3 border text-left rounded-xl transition-all flex justify-between items-center ${
                          formData.frequency === f.id ? 'border-[#22C55E] bg-green-50/50' : 'border-slate-200'
                        }`}
                      >
                        <div>
                          <div className="font-semibold text-slate-800 text-xs">{f.name}</div>
                          <div className="text-slate-400 text-[11px] mt-0.5">{f.description}</div>
                        </div>
                        {formData.frequency === f.id && <Check size={14} className="text-[#22C55E]" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex gap-3">
                <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                  Back
                </button>
                <button onClick={nextStep} className="flex-1 bg-[#22C55E] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm">
                  Continue
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: Schedule Selection */}
          {step === 3 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">When should we mow?</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Preferred Date</label>
                  <input
                    type="date"
                    value={formData.date}
                    onChange={(e) => updateForm('date', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    min={new Date().toISOString().split('T')[0]}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-2">Preferred Time Window</label>
                  <div className="grid grid-cols-2 gap-2">
                    {timeSlots.slice(0, 6).map((t) => (
                      <button
                        key={t}
                        onClick={() => updateForm('time', t)}
                        className={`p-3 border rounded-xl text-center font-semibold text-xs transition-all ${
                          formData.time === t ? 'border-[#22C55E] bg-green-50 text-[#22C55E] ring-2 ring-green-100' : 'border-slate-200 hover:border-slate-300 text-slate-600'
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button onClick={nextStep} className="flex-1 bg-[#22C55E] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm">
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Instructions */}
          {step === 4 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Lawn Entry & Instructions</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-2">Entry tags (select all that apply)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {propertyTagOptions.map((tag) => (
                      <button
                        key={tag.id}
                        onClick={() => toggleInstructionTag(tag.id)}
                        className={`flex items-center gap-2 p-2.5 border rounded-xl text-left transition-all text-xs font-semibold ${
                          formData.instructionTags.includes(tag.id) ? 'border-[#22C55E] bg-green-50 text-[#22C55E]' : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span>{tag.icon}</span>
                        <span className="truncate">{tag.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Special Instructions for the Pro</label>
                  <textarea
                    value={formData.specialInstructions}
                    onChange={(e) => updateForm('specialInstructions', e.target.value)}
                    rows={3}
                    placeholder="E.g. Please close gate tightly, dog is friendly but fast. Do not cut backyard herbs."
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-xs"
                  />
                </div>

                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button onClick={nextStep} className="flex-1 bg-[#22C55E] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm">
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 5: Contact Details / Account */}
          {step === 5 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Contact Information</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Your Name</label>
                  <input
                    type="text"
                    value={formData.name}
                    onChange={(e) => updateForm('name', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="Rachel Hutson"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Mobile Phone (For real-time SMS tracking updates)</label>
                  <input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => updateForm('phone', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="(555) 555-5555"
                  />
                </div>

                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button onClick={nextStep} className="flex-1 bg-[#22C55E] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm" disabled={!formData.phone}>
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: Review Booking Details */}
          {step === 6 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Review Your Service Plan</h2>
              <div className="space-y-4 text-xs text-slate-600 mb-6">
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Service</span>
                  <span className="font-bold text-slate-800">Lawn Mowing</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Yard Size</span>
                  <span className="font-bold text-slate-800">{formData.lawnSize === 'small' ? 'Small' : formData.lawnSize === 'medium' ? 'Standard' : 'Large'} Yard</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Frequency</span>
                  <span className="font-bold text-slate-800">{formData.frequency === 'weekly' ? 'Weekly (Save 10%)' : formData.frequency === 'biweekly' ? 'Bi-Weekly (Save 5%)' : 'One-Time'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Address</span>
                  <span className="font-bold text-slate-800 text-right">{formData.address}, {formData.city}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Scheduled Date</span>
                  <span className="font-bold text-[#22C55E]">{formData.date || 'Earliest Available'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">When you pay</span>
                  <span className="font-bold text-slate-800 text-right">Card held, charged only after you approve the work</span>
                </div>
                <div className="flex justify-between py-3 border-t border-slate-100 mt-2 text-sm">
                  <span className="font-bold text-slate-800">Total Price</span>
                  <span className="font-extrabold text-[#22C55E] text-base">${calculatePrice()}</span>
                </div>
              </div>

              {/* Overgrown-lawn surcharge — disclosed up front, never a surprise */}
              <label className="flex items-start gap-3 p-3 mb-4 rounded-xl border border-amber-200 bg-amber-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedSurchargeTerms}
                  onChange={(e) => setAcceptedSurchargeTerms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#22C55E] flex-shrink-0"
                />
                <span className="text-xs text-amber-900 leading-relaxed">
                  <span className="font-bold">I understand the overgrown-lawn fee.</span> Most lawns never need it.
                  If my grass turns out to be over {OVERGROWN_HEIGHT_INCHES} inches when the pro arrives, the mow costs{' '}
                  <span className="font-bold">${overgrownCap} more</span>. The pro must photograph it first, and I can
                  dispute it before I'm charged. My card hold includes this amount, but I'm only charged if it applies.
                </span>
              </label>

              <div className="flex items-center gap-2 mb-4 text-xs text-slate-600">
                <Shield size={14} className="text-[#22C55E] flex-shrink-0" />
                <span>
                  Covered by the <Link to="/guarantee" className="font-semibold text-[#16A34A] underline">MowList Guarantee</Link>: not right? We'll redo it free or refund you.
                </span>
              </div>

              <div className="flex gap-3">
                <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                  Back
                </button>
                <button
                  onClick={nextStep}
                  disabled={!acceptedSurchargeTerms}
                  className="flex-1 bg-[#22C55E] hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-xl transition-all text-sm"
                >
                  Confirm Booking
                </button>
              </div>
            </div>
          )}

          {/* STEP 7: Send the request. No card is taken here — the customer
              adds their card after a pro accepts (CheckoutPage), and it's only
              held, not charged, until they approve the finished work. */}
          {step === 7 && (
            <div>
              <div className="text-center mb-6">
                <div className="w-12 h-12 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Check className="text-[#22C55E]" size={24} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">Send your request</h2>
                <p className="text-slate-500 text-xs mt-1">You won't pay anything yet.</p>
              </div>

              <ol className="space-y-3 text-xs text-slate-600 mb-6">
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-green-100 text-[#16A34A] font-bold flex items-center justify-center flex-shrink-0">1</span><span>We send your job to vetted local pros.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-green-100 text-[#16A34A] font-bold flex items-center justify-center flex-shrink-0">2</span><span>When a pro accepts, you add your card. It's <span className="font-semibold">held, not charged</span>.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-green-100 text-[#16A34A] font-bold flex items-center justify-center flex-shrink-0">3</span><span>After the mow, you see before and after photos. You're charged only when you approve, or 24 hours later if you don't flag a problem.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-green-100 text-[#16A34A] font-bold flex items-center justify-center flex-shrink-0">4</span><span>Cancel free anytime before your pro is on the way.</span></li>
              </ol>

              <button
                onClick={handleSubmitBooking}
                disabled={loading || !acceptedSurchargeTerms}
                className="w-full bg-[#22C55E] hover:bg-green-600 disabled:opacity-50 text-white font-bold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 text-sm"
              >
                {loading ? (
                  <>
                    <Loader2 className="animate-spin" size={16} />
                    Sending...
                  </>
                ) : (
                  `Send request · $${calculatePrice()}`
                )}
              </button>

              <button onClick={prevStep} className="w-full text-slate-400 hover:text-slate-500 text-xs font-semibold py-2 transition-all">
                Back to Review
              </button>
            </div>
          )}
        </div>
      </div>

    </div>
  )
}
