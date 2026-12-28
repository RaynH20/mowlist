import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router-dom'
import { Check, ChevronRight, MapPin, Calendar, CreditCard, Clock, Home, RefreshCw, Star, Shield, Lock, Upload, X, Phone, Mail, MessageSquare, AlertCircle, Plus, Heart, Loader2 } from 'lucide-react'
import { useAuth } from '../lib/auth-context'
import { supabase } from '../lib/supabase'
import { createAddress, createBooking } from '../lib/api'
import { ADDON_CATALOG, ADDON_BY_ID, calculateAddonTotal, calculatePlatformFee, calculateProPayout, isAddonAvailableFor, calculateOvergrownCap, OVERGROWN_HEIGHT_INCHES } from '../lib/addons'
import { geocodeAddress } from '../lib/geocode'
import { getCustomerFavorites, type Favorite } from '../lib/api'
import { YARD_SIZES, getBasePrice, calculateQuoteTotal } from '../lib/pricing'
import { useSalesTaxRate, salesTaxOf, withSalesTax, taxPercentLabel } from '../lib/salesTax'
import PlatformDisclaimer from '../components/PlatformDisclaimer'
import WaitlistForm from '../components/WaitlistForm'
import { YARD_AREAS, DEFAULT_YARD_AREAS, normalizeAreas, areasSummary } from '../lib/yardAreas'
import { suggestSize, SIZE_NAME, type LotType, type MowTime } from '../lib/yardSize'
import { lookupZip } from '../lib/serviceAreas'
import { loadBookingDraft, saveBookingDraft, clearBookingDraft, type BookingDraft } from '../lib/bookingDraft'
import { PRO_PREFERENCES, createServicePlan, isMissingPlansSchema, type ProPreference } from '../lib/plans'
import { reportError } from '../lib/errorReporting'
import { GATE_WIDTH_OPTIONS, isGateAccess, describeGateForCustomer, isMissingColumnError } from '../lib/equipment'
import { resizeToJpeg, uploadInstructionPhotos, MAX_INSTRUCTION_PHOTOS } from '../lib/instructionPhotos'
import { ENTRY_TAGS, GATE_HOW_OPTIONS, PETS_OPTIONS, EMPTY_ENTRY_FORM, buildEntryDetails, entryNotesLines, type EntryForm } from '../lib/entryDetails'

type SelectedAddon = { id: string; name: string; price: number; icon: string }

// Rebuild add-on selections from the catalog by id, so restored drafts always
// use current catalog prices rather than whatever was stored.
function addonsFromIds(ids: string[]): SelectedAddon[] {
  return ids
    .map((id) => ADDON_CATALOG.find((a) => a.id === id))
    .filter(Boolean)
    .map((a) => ({ id: a.id, name: a.name, price: a.price, icon: a.icon }))
}

// Pick up a saved quote (from before a signup/login round-trip). If the URL
// carries a different ZIP (a fresh search from the homepage), keep only the
// quote choices and drop the address/schedule that belonged to the old ZIP.
function resolveInitialDraft(urlZip: string): BookingDraft | null {
  const draft = loadBookingDraft()
  if (!draft) return null
  if (urlZip && draft.zipCode && urlZip !== draft.zipCode) {
    return {
      ...draft,
      zipCode: urlZip,
      address: '',
      city: '',
      state: '',
      date: '',
      time: '',
      specialInstructions: '',
      instructionTags: [],
      entryForm: { ...EMPTY_ENTRY_FORM },
      // Gate/slope describe the old property, so ask again for the new one.
      gateAccess: '',
      steepSlope: false,
      step: 1,
    }
  }
  return { ...draft, zipCode: urlZip || draft.zipCode }
}

export default function BookPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const initialZip = (searchParams.get('zip') || '').replace(/\D/g, '').slice(0, 5)
  const { user, loading: authLoading } = useAuth()
  // Saved quote from before signup/login, read once on mount.
  const [initialDraft] = useState(() => resolveInitialDraft(initialZip))

  // State for saved address
  const [savedAddress, setSavedAddress] = useState<{ id: string; street_1: string; city: string; state: string; zip_code: string } | null>(null)
  const [useExistingAddress, setUseExistingAddress] = useState(false)
  // Set synchronously as soon as the customer edits any address field. A ref is
  // intentional here: an in-flight default-address request must see the lock
  // immediately, before React has committed the corresponding state update.
  // A restored draft address counts as a manual edit so the saved default
  // address doesn't overwrite what the visitor typed before signing up.
  const hasManuallyEditedAddress = useRef(!!initialDraft?.address)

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
          // Came in with a different zip (e.g. from a city page): don't swap
          // it for the saved address in another town.
          if (initialZip && address.zip_code !== initialZip) return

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

  // Logged-out visitors can build a full quote here. They're only asked to
  // sign up / log in at the Account step (see step 5 below).

  const [step, setStep] = useState(() => initialDraft?.step ?? 1)
  const [isCustomQuote, setIsCustomQuote] = useState(() => initialDraft?.lawnSize === 'custom')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The quote ID returned after the custom quote request is submitted
  const [submittedQuoteId, setSubmittedQuoteId] = useState<string | null>(null)
  // The summary of what was submitted, for the confirmation page
  const [submittedQuoteSummary, setSubmittedQuoteSummary] = useState<{ propertyType: string; address: string; zipCode: string; contactMethod: string; contactValue: string } | null>(null)

  const [formData, setFormData] = useState({
    address: initialDraft?.address ?? '',
    zipCode: initialDraft?.zipCode ?? initialZip,
    city: initialDraft?.city ?? '',
    state: initialDraft?.state ?? '',
    lawnSize: initialDraft?.lawnSize || 'medium',
    serviceType: 'recurring',
    // ?plan=one-time|weekly|biweekly (footer links) picks the plan.
    frequency: (['one-time', 'weekly', 'biweekly'].includes(searchParams.get('plan') || '') ? searchParams.get('plan')! : null) || initialDraft?.frequency || 'weekly',
    date: initialDraft?.date ?? '',
    time: initialDraft?.time ?? '',
    name: user?.email?.split('@')[0] || '',
    email: user?.email || '',
    phone: '',
    // Special Instructions fields
    specialInstructions: initialDraft?.specialInstructions ?? '',
    // "Steep slopes / hills" used to be a tag here; step 1 asks it now, so an
    // old draft's tag becomes the step-1 answer.
    instructionTags: (initialDraft?.instructionTags ?? ([] as string[])).filter((t) => t !== 'hills_slopes'),
    // Follow-up answers for the entry tags (gate access, pets, "where?")
    entryForm: initialDraft?.entryForm ?? ({ ...EMPTY_ENTRY_FORM } as EntryForm),
    // Quote-specific fields
    propertyType: 'residential',
    propertyTypeOther: '',
    yardNotes: '',
    specialConditions: [] as string[],
    contactPreference: 'email',
    preferredTiming: 'flexible',
    photos: [] as string[],
    // Add-ons (lawn mowing only)
    selectedAddons: addonsFromIds(initialDraft?.addonIds ?? []),
    // Equipment matching: fence gate + slopes.
    // gateAccess: '' = not answered, 'none', 'yes' = picked Yes but no width yet, or a width id.
    gateAccess: initialDraft?.gateAccess ?? '',
    steepSlope: (initialDraft?.steepSlope ?? false) || !!initialDraft?.instructionTags?.includes('hills_slopes'),
    // Parts of the yard to mow; the pro photographs each one.
    yardAreas: (normalizeAreas(initialDraft?.yardAreas).length ? normalizeAreas(initialDraft?.yardAreas) : [...DEFAULT_YARD_AREAS]) as string[],
  })
  const [bigYard, setBigYard] = useState(false)
  // "Not sure of your size?" helper
  const [sizeHelpOpen, setSizeHelpOpen] = useState(false)
  const [lotType, setLotType] = useState<LotType | null>(null)
  const [mowTime, setMowTime] = useState<MowTime | null>(null)

  // Keep the quote in sessionStorage so it survives the signup/login trip.
  useEffect(() => {
    saveBookingDraft({
      zipCode: formData.zipCode,
      lawnSize: formData.lawnSize,
      frequency: formData.frequency,
      addonIds: formData.selectedAddons.map((a) => a.id),
      date: formData.date,
      time: formData.time,
      address: formData.address,
      city: formData.city,
      state: formData.state,
      specialInstructions: formData.specialInstructions,
      instructionTags: formData.instructionTags,
      gateAccess: formData.gateAccess,
      steepSlope: formData.steepSlope,
      entryForm: formData.entryForm,
      yardAreas: formData.yardAreas,
      step,
    })
  }, [
    formData.zipCode, formData.lawnSize, formData.frequency, formData.selectedAddons, formData.yardAreas,
    formData.date, formData.time, formData.address, formData.city, formData.state,
    formData.specialInstructions, formData.instructionTags, formData.gateAccess, formData.steepSlope, formData.entryForm, step,
  ])

  // Mirror the ZIP into the URL (?zip=) so refreshes and the signup/login
  // "send me back" link land on the same ZIP.
  useEffect(() => {
    const zip = formData.zipCode.trim()
    if ((searchParams.get('zip') || '') === zip) return
    const next = new URLSearchParams(searchParams)
    if (zip) next.set('zip', zip)
    else next.delete('zip')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.zipCode])

  const zipDigits = formData.zipCode.replace(/\D/g, '')
  const zipCoverage = zipDigits.length === 5 ? lookupZip(zipDigits) : null
  // Booking is open only in the launch area (the database checks too, migration 51).
  const outsideArea = !!zipCoverage && zipCoverage.status === 'coming_soon'

  const frequencies = [
    { id: 'one-time', name: 'One-Time', description: 'A single visit' },
    { id: 'weekly', name: 'Weekly', description: 'Every week' },
    { id: 'biweekly', name: 'Every 2 Weeks', description: 'Every two weeks' },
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

  // Times must be at least 2 hours from now (Wilkes-Barre time), so a pro can
  // get there. Today's past times can't be picked.
  const nyNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const todayNY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const slotHour = (t: string) => {
    const [hm, ap] = t.split(' ')
    const h = Number(hm.split(':')[0]) % 12
    return ap === 'PM' ? h + 12 : h
  }
  const slotOpen = (t: string, date: string) =>
    date !== todayNY || slotHour(t) * 60 >= nyNow.getHours() * 60 + nyNow.getMinutes() + 120
  const noSlotsLeftToday = !timeSlots.some((t) => slotOpen(t, todayNY))
  const tomorrowNY = (() => {
    const d = new Date(todayNY + 'T12:00:00')
    d.setDate(d.getDate() + 1)
    return d.toLocaleDateString('en-CA')
  })()
  const minBookDate = noSlotsLeftToday ? tomorrowNY : todayNY
  // A saved draft (or a page left open) can hold a time that has passed.
  useEffect(() => {
    if (formData.date && formData.date < minBookDate) updateForm('date', '')
    else if (formData.time && !slotOpen(formData.time, formData.date)) updateForm('time', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.date, formData.time, step])

  // What we save on the booking. "Yes" without a width counts as "Not sure".
  const gateAccessForBooking = (): string | null => {
    if (formData.gateAccess === 'yes') return 'not_sure'
    return isGateAccess(formData.gateAccess) ? formData.gateAccess : null
  }
  const gateAnswered = formData.gateAccess !== '' && formData.gateAccess !== 'yes'
  const gateYes = formData.gateAccess !== '' && formData.gateAccess !== 'none'

  const updateForm = (field: string, value: string | string[]) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const updateAddressField = (field: 'address' | 'city' | 'state' | 'zipCode', value: string) => {
    hasManuallyEditedAddress.current = true
    setUseExistingAddress(false)
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  // Quote step zip. A new zip that isn't the one the saved street/city belong
  // to starts the address fresh (with the zip's city when we know it), so
  // "123 Main St, Austin TX" never ships with a Wilkes-Barre zip.
  const updateQuoteZip = (value: string) => {
    hasManuallyEditedAddress.current = true
    setUseExistingAddress(false)
    setFormData(prev => {
      if (value.length === 5 && value !== prev.zipCode) {
        const z = lookupZip(value)
        return { ...prev, zipCode: value, address: '', city: z.city || '', state: z.stateCode || '' }
      }
      return { ...prev, zipCode: value }
    })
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

  // Optional photos for the pro (step 4). Kept in memory, resized, and
  // uploaded once the booking exists (they can't survive the sign-in trip).
  const [instrPhotos, setInstrPhotos] = useState<{ blob: Blob; url: string }[]>([])
  const [instrPhotoBusy, setInstrPhotoBusy] = useState(false)
  const [instrPhotoError, setInstrPhotoError] = useState<string | null>(null)
  const instrPhotosRef = useRef(instrPhotos)
  instrPhotosRef.current = instrPhotos
  useEffect(() => () => { instrPhotosRef.current.forEach((p) => URL.revokeObjectURL(p.url)) }, [])

  const handleInstructionPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target
    const files = Array.from(input.files || []).slice(0, MAX_INSTRUCTION_PHOTOS - instrPhotos.length)
    input.value = '' // let the same photo be picked again after removing it
    if (files.length === 0) return
    setInstrPhotoBusy(true)
    setInstrPhotoError(null)
    const added: { blob: Blob; url: string }[] = []
    for (const f of files) {
      try {
        const blob = await resizeToJpeg(f)
        added.push({ blob, url: URL.createObjectURL(blob) })
      } catch (err: any) {
        setInstrPhotoError(err?.message || "That photo couldn't be opened. Try a JPG or PNG.")
      }
    }
    setInstrPhotos((prev) => [...prev, ...added].slice(0, MAX_INSTRUCTION_PHOTOS))
    setInstrPhotoBusy(false)
  }

  const removeInstructionPhoto = (index: number) => {
    setInstrPhotos((prev) => {
      const gone = prev[index]
      if (gone) URL.revokeObjectURL(gone.url)
      return prev.filter((_, i) => i !== index)
    })
  }

  // Entry tags (src/lib/entryDetails.ts). "Steep slopes" was removed — step 1 asks it.
  const propertyTagOptions = ENTRY_TAGS

  const updateEntry = <K extends keyof EntryForm>(field: K, value: EntryForm[K]) => {
    setFormData(prev => ({ ...prev, entryForm: { ...prev.entryForm, [field]: value } }))
  }

  // Each step starts at the top of the page (otherwise a phone stays scrolled
  // to the footer after tapping Continue), and the address step starts with
  // the zip's city/state filled in.
  useEffect(() => {
    window.scrollTo({ top: 0 })
    if (step === 2) {
      setFormData((prev) => {
        if (prev.city || prev.state || prev.zipCode.length !== 5) return prev
        const z = lookupZip(prev.zipCode)
        return z.city ? { ...prev, city: z.city, state: z.stateCode } : prev
      })
    }
  }, [step])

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

  // Prices come from src/lib/pricing.ts (same table as the Pricing page);
  // add-on prices come from src/lib/addons.ts.
  // MowList only serves PA today; the database stamps the real rate on the booking.
  const taxRate = useSalesTaxRate('PA')
  const calculatePrice = () =>
    calculateQuoteTotal(formData.lawnSize, formData.frequency, formData.selectedAddons) ?? 0

  const toggleAddon = (addonId: string) => {
    setFormData(prev => {
      const has = prev.selectedAddons.some(a => a.id === addonId)
      const ids = has
        ? prev.selectedAddons.filter(a => a.id !== addonId).map(a => a.id)
        : [...prev.selectedAddons.map(a => a.id), addonId]
      // Rebuild in catalog order with catalog prices.
      return { ...prev, selectedAddons: addonsFromIds(ADDON_CATALOG.map(a => a.id).filter(id => ids.includes(id))) }
    })
  }

  // Send a logged-out visitor to signup/login, remembering exactly where to
  // bring them back (including the ?zip= query string). Their quote is
  // already saved in sessionStorage by the effect above; save once more
  // synchronously so nothing is lost if navigation happens first.
  const goToAuth = (path: '/signup/customer' | '/login/customer') => {
    saveBookingDraft({
      zipCode: formData.zipCode,
      lawnSize: formData.lawnSize,
      frequency: formData.frequency,
      addonIds: formData.selectedAddons.map((a) => a.id),
      date: formData.date,
      time: formData.time,
      address: formData.address,
      city: formData.city,
      state: formData.state,
      specialInstructions: formData.specialInstructions,
      instructionTags: formData.instructionTags,
      gateAccess: formData.gateAccess,
      steepSlope: formData.steepSlope,
      entryForm: formData.entryForm,
      yardAreas: formData.yardAreas,
      step,
    })
    const params = new URLSearchParams(searchParams)
    const zip = formData.zipCode.trim()
    if (zip) params.set('zip', zip)
    const qs = params.toString()
    navigate(path, { state: { from: `/book${qs ? `?${qs}` : ''}` } })
  }

  // Mowing only (no add-ons) — the overgrown surcharge is 50% of this.
  const calculateMowingBase = () => getBasePrice(formData.lawnSize, formData.frequency) ?? 0

  const overgrownCap = calculateOvergrownCap(calculateMowingBase())
  const [acceptedSurchargeTerms, setAcceptedSurchargeTerms] = useState(false)
  // Weekly / every-2-weeks: who mows each visit (migration 33)
  const [proPreference, setProPreference] = useState<ProPreference>('keep')
  const isRecurring = formData.frequency === 'weekly' || formData.frequency === 'biweekly'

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
      const entryDetails = buildEntryDetails(formData.instructionTags, formData.entryForm)
      const bookingPayload: Record<string, any> = {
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
        // Readable lines for older screens. Never the gate code — that's
        // only in entry_details (assigned pro + customer can read it).
        notes: [
          entryNotesLines(formData.instructionTags, entryDetails).join('\n'),
          (formData.specialInstructions || '').trim()
        ].filter(Boolean).join('\n\n') || null,
        entry_details: entryDetails,
        selected_addons: formData.selectedAddons,
        overgrown_surcharge_max: overgrownCap,
        surcharge_terms_accepted_at: acceptedSurchargeTerms ? new Date().toISOString() : null,
        // Equipment matching (migration 32)
        gate_access: gateAccessForBooking(),
        steep_slope: formData.steepSlope || formData.instructionTags.includes('hills_slopes'),
        // Migration 44: which parts of the yard to mow
        yard_areas: normalizeAreas(formData.yardAreas).length ? normalizeAreas(formData.yardAreas) : null,
      }
      let { data: newBooking, error: bookingError } = await createBooking(bookingPayload as any)
      if (bookingError && isMissingColumnError(bookingError) && /yard_areas/.test(bookingError.message || '')) {
        // Migration 44 not run yet: book without the yard areas.
        delete bookingPayload.yard_areas
        ;({ data: newBooking, error: bookingError } = await createBooking(bookingPayload as any))
      }
      if (bookingError && isMissingColumnError(bookingError) && /entry_details/.test(bookingError.message || '')) {
        // Migration 38 not run yet — book without the entry details.
        reportError(bookingError, 'booking_entry_details_missing', {})
        delete bookingPayload.entry_details
        ;({ data: newBooking, error: bookingError } = await createBooking(bookingPayload as any))
      }
      if (bookingError && isMissingColumnError(bookingError)) {
        // Migration 32 not run yet — book without the gate/slope fields rather
        // than failing the customer's booking.
        const { gate_access: _g, steep_slope: _s, entry_details: _e, ...withoutEquipmentFields } = bookingPayload
        ;({ data: newBooking, error: bookingError } = await createBooking(withoutEquipmentFields as any))
      }
      if (bookingError || !newBooking) {
        throw bookingError || new Error('Failed to create booking.')
      }

      // Weekly / every-2-weeks: set up the plan so later visits are created
      // automatically. Must happen before the booking goes to matching
      // (after checkout), so the first visit uses the chosen preference.
      if (isRecurring) {
        const { error: planError } = await createServicePlan(newBooking.id, proPreference)
        if (planError && !isMissingPlansSchema(planError)) {
          reportError(planError, 'create_service_plan', { booking_id: newBooking.id })
        }
      }

      // Optional step-4 photos. A failed upload never blocks the booking.
      if (instrPhotos.length > 0) {
        const up = await uploadInstructionPhotos(newBooking.id, instrPhotos.map((p) => p.blob))
        if (up.error) reportError(up.error, 'upload_instruction_photos', { booking_id: newBooking.id, uploaded: up.uploaded })
      }

      clearBookingDraft()
      // Pay (hold or save card) now, once. Then the live job screen finds a pro.
      navigate(`/checkout?booking_id=${newBooking.id}`)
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
        { number: 1, title: 'Service', realStep: 1 },
        { number: 2, title: 'Address', realStep: 2 },
        { number: 3, title: 'Details', realStep: 5 },
        { number: 4, title: 'Confirm', realStep: 8 },
      ]
    }
    return [
      { number: 1, title: 'Price', realStep: 1 },
      { number: 2, title: 'Address', realStep: 2 },
      { number: 3, title: 'Schedule', realStep: 3 },
      { number: 4, title: 'Instructions', realStep: 4 },
      { number: 5, title: 'Account', realStep: 5 },
      { number: 6, title: 'Review', realStep: 6 },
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

  return (
    <div className="relative pt-20 pb-12 bg-slate-50 min-h-screen">
      <div className="max-w-md mx-auto px-4">
        {/* Progress Steps - Compact mobile */}
        <div className="mb-6">
          <div className="flex items-center pb-2">
            {steps.map((s, index) => {
              const currentStepNum = currentDisplayStep
              return (
                <div key={s.number} className={`flex items-center ${index < steps.length - 1 ? 'flex-1' : 'flex-shrink-0'}`}>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center font-semibold text-xs transition-all ${
                    currentStepNum >= s.number ? 'bg-[#2E7D46] text-white shadow-md shadow-green-200' : 'bg-slate-200 text-slate-500'
                  }`} >
                    {currentStepNum > s.number ? <Check size={14} /> : s.number}
                  </div>
                  {index < steps.length - 1 && (
                    <div className={`flex-1 min-w-[6px] h-1 mx-1 sm:mx-2 rounded-full transition-all ${
                      currentStepNum > s.number ? 'bg-[#2E7D46]' : 'bg-slate-200'
                    }`} />
                  )}
                </div>
              )
            })}
          </div>
          <div className="flex justify-between gap-1 mt-2">
            {steps.map((s) => {
              const currentStepNum = currentDisplayStep
              return (
                <span key={s.number} className={`text-[11px] sm:text-xs flex-shrink-0 ${
                  currentStepNum >= s.number ? 'text-[#2E7D46] font-semibold' : 'text-slate-400'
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

          {/* STEP 1: Instant Quote — no account needed */}
          {step === 1 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-1">Get your instant price</h2>
              <p className="text-slate-400 text-xs mb-4">No account needed to see your price.</p>

              {/* ZIP + coverage note */}
              <div className="mb-5">
                <label className="block text-xs font-semibold text-slate-500 mb-1">Zip Code</label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                  <input
                    type="text"
                    inputMode="numeric"
                    name="postal-code"
                    autoComplete="postal-code"
                    aria-label="Zip code"
                    value={formData.zipCode}
                    onChange={(e) => updateQuoteZip(e.target.value.replace(/\D/g, '').slice(0, 5))}
                    className="w-full pl-9 pr-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="18701"
                  />
                </div>
                {zipCoverage && zipCoverage.status === 'live' && (
                  <div className="mt-2 p-3 bg-green-50 border border-green-200 rounded-xl text-green-700 text-xs flex items-start gap-2">
                    <Check size={14} className="flex-shrink-0 mt-0.5" />
                    <span>Great news — local pros are mowing{zipCoverage.city ? ` in ${zipCoverage.city}` : ' in your area'} now.</span>
                  </div>
                )}
                {zipCoverage && zipCoverage.status === 'launching' && (
                  <div className="mt-2 p-3 bg-green-50 border border-green-200 rounded-xl text-green-700 text-xs flex items-start gap-2">
                    <Check size={14} className="flex-shrink-0 mt-0.5" />
                    <span>MowList is booking{zipCoverage.city ? ` in ${zipCoverage.city}` : ' here'}.</span>
                  </div>
                )}
                {outsideArea && zipCoverage && (
                  <div className="mt-2 p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs space-y-2">
                    <p className="flex items-start gap-2">
                      <MapPin size={14} className="flex-shrink-0 mt-0.5" />
                      <span>MowList isn't booking {zipCoverage.stateName ? `in ${zipCoverage.stateName} ` : 'here '}yet. We're starting in Northeast Pennsylvania (Wilkes-Barre, Scranton, Kingston, Mountain Top, Pittston and Hazleton). Leave your email and we'll tell you when we come to you.</span>
                    </p>
                    <WaitlistForm zip={zipDigits} placeName={zipCoverage.stateName || undefined} compact />
                  </div>
                )}
              </div>

              <h3 className="font-bold text-slate-900 mb-3 text-sm">Yard Size</h3>
              <div className="grid grid-cols-1 gap-3 mb-6">
                {[
                  ...YARD_SIZES.map((y) => {
                    const p = getBasePrice(y.id, formData.frequency)
                    return { id: y.id as string, title: `${y.label} Yard`, desc: `${y.sqft} sq ft · mowing, edging and blow-off included`, price: p !== null ? `$${p}` : '' }
                  }),
                ].map((size) => (
                  <button
                    key={size.id}
                    onClick={() => { setBigYard(false); handleLawnSizeChange(size.id) }}
                    className={`flex justify-between items-center p-4 border text-left rounded-xl transition-all ${
                      formData.lawnSize === size.id && !bigYard ? 'border-[#2E7D46] bg-green-50/50 ring-2 ring-green-100' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="font-semibold text-slate-900 text-sm">{size.title}</div>
                      <div className="text-slate-400 text-xs mt-0.5">{size.desc}</div>
                    </div>
                    <div className="font-bold text-[#2E7D46] text-sm">{size.price}</div>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setBigYard(true)}
                  className={`flex justify-between items-center p-4 border text-left rounded-xl transition-all ${
                    bigYard ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-100' : 'border-dashed border-slate-300 hover:border-slate-400'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-slate-900 text-sm">Bigger than that?</div>
                    <div className="text-slate-400 text-xs mt-0.5">Over 20,000 sq ft (about half an acre)</div>
                  </div>
                </button>
              </div>
              <div className="-mt-3 mb-6">
                {!sizeHelpOpen ? (
                  <button type="button" onClick={() => setSizeHelpOpen(true)} className="text-sm font-semibold text-[#1F5135] underline">
                    Not sure of your size?
                  </button>
                ) : (
                  <div className="p-4 rounded-xl bg-blue-50 border border-blue-100 text-sm">
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <p className="font-semibold text-slate-900">Two quick questions</p>
                      <button type="button" onClick={() => setSizeHelpOpen(false)} className="text-xs text-slate-500 underline">Close</button>
                    </div>
                    <p className="text-slate-700 mb-2">What kind of lot is it?</p>
                    <div className="grid grid-cols-3 gap-2 mb-4">
                      {([['city', 'City lot'], ['suburban', 'Typical suburban'], ['big', 'Big lot']] as [LotType, string][]).map(([id, label]) => (
                        <button key={id} type="button" aria-pressed={lotType === id} onClick={() => setLotType(id)}
                          className={`py-2.5 px-1 border rounded-xl text-xs font-semibold transition-all ${lotType === id ? 'border-[#1E40AF] bg-white text-[#1E40AF] ring-2 ring-blue-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-slate-700 mb-2">How long does it take to mow with a push mower?</p>
                    <div className="grid grid-cols-3 gap-2 mb-4">
                      {([['short', 'Under 30 min'], ['medium', '30–60 min'], ['long', 'Over an hour']] as [MowTime, string][]).map(([id, label]) => (
                        <button key={id} type="button" aria-pressed={mowTime === id} onClick={() => setMowTime(id)}
                          className={`py-2.5 px-1 border rounded-xl text-xs font-semibold transition-all ${mowTime === id ? 'border-[#1E40AF] bg-white text-[#1E40AF] ring-2 ring-blue-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
                          {label}
                        </button>
                      ))}
                    </div>
                    {suggestSize(lotType, mowTime) && (
                      <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-white border border-blue-100">
                        <p className="text-slate-800">
                          Sounds like a <span className="font-semibold">{SIZE_NAME[suggestSize(lotType, mowTime)!]} yard</span>.
                          {mowTime === 'long' && lotType === 'big' ? ' If it takes well over two hours, it may be over half an acre.' : ''}
                        </p>
                        <button type="button" onClick={() => { setBigYard(false); handleLawnSizeChange(suggestSize(lotType, mowTime)!); setSizeHelpOpen(false) }}
                          className="flex-shrink-0 px-3 py-2 rounded-lg bg-[#2E7D46] text-white text-xs font-semibold hover:bg-[#1F5135]">
                          Use {SIZE_NAME[suggestSize(lotType, mowTime)!]}
                        </button>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500 mt-3">If your pro finds the yard is bigger, they'll ask you to OK the right price before mowing.</p>
                  </div>
                )}
              </div>

              {bigYard && (
                <div className="-mt-3 mb-6 p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
                  <p className="font-semibold mb-1">We can't book lawns over half an acre online yet.</p>
                  <p className="mb-3">Tell us about your property and we'll let you know as soon as a pro can take it.</p>
                  <Link
                    to={`/contact?topic=booking&about=large-yard${formData.zipCode ? `&zip=${formData.zipCode}` : ''}`}
                    className="inline-flex items-center gap-1 font-semibold text-[#1F5135] underline"
                  >
                    Tell us about your yard
                  </Link>
                </div>
              )}

              {!bigYard && (
                <div className="mb-6">
                  <h3 className="font-bold text-slate-900 mb-1 text-sm">Which parts should we mow?</h3>
                  <p className="text-slate-400 text-[11px] mb-3">Same price for the whole lawn. Your pro sends before and after photos of each part.</p>
                  <div className="grid grid-cols-3 gap-2">
                    {YARD_AREAS.map((a) => {
                      const on = formData.yardAreas.includes(a.id)
                      return (
                        <button
                          key={a.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => {
                            const next = on ? formData.yardAreas.filter((x) => x !== a.id) : [...formData.yardAreas, a.id]
                            if (next.length === 0) return
                            updateForm('yardAreas', normalizeAreas(next))
                          }}
                          className={`py-2.5 border rounded-xl text-xs font-semibold transition-all ${
                            on ? 'border-[#2E7D46] bg-green-50 text-[#1F5135] ring-2 ring-green-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          {a.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}


              {!isCustomQuote && (
                <div className="mb-6 p-4 rounded-xl border border-slate-200 bg-slate-50/60">
                  <h3 className="font-bold text-slate-900 mb-1 text-sm">Is any part of the lawn behind a fence gate?</h3>
                  <p className="text-slate-400 text-[11px] mb-3">Helps us send a pro with a mower that fits.</p>
                  <div className="grid grid-cols-2 gap-2">
                    {[{ id: 'none', label: 'No' }, { id: 'yes', label: 'Yes' }].map((o) => {
                      const selected = o.id === 'none' ? formData.gateAccess === 'none' : gateYes
                      return (
                        <button
                          key={o.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => updateForm('gateAccess', o.id === 'none' ? 'none' : (gateYes ? formData.gateAccess : 'yes'))}
                          className={`py-2.5 border rounded-xl text-xs font-semibold transition-all ${
                            selected ? 'border-[#2E7D46] bg-green-50 text-[#1F5135] ring-2 ring-green-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          {o.label}
                        </button>
                      )
                    })}
                  </div>

                  {gateYes && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold text-slate-600 mb-2">About how wide is the narrowest gate?</p>
                      <div className="grid grid-cols-2 gap-2">
                        {GATE_WIDTH_OPTIONS.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            aria-pressed={formData.gateAccess === o.id}
                            onClick={() => updateForm('gateAccess', o.id)}
                            className={`py-2.5 border rounded-xl text-xs font-semibold transition-all ${
                              formData.gateAccess === o.id ? 'border-[#2E7D46] bg-green-50 text-[#1F5135] ring-2 ring-green-100' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-slate-600">Steep slopes? <span className="text-slate-400 font-normal">(optional)</span></span>
                    <div className="flex gap-2">
                      {[{ v: false, label: 'No' }, { v: true, label: 'Yes' }].map((o) => (
                        <button
                          key={o.label}
                          type="button"
                          aria-pressed={formData.steepSlope === o.v}
                          onClick={() => setFormData((prev) => ({ ...prev, steepSlope: o.v }))}
                          className={`px-4 py-2 border rounded-xl text-xs font-semibold transition-all ${
                            formData.steepSlope === o.v ? 'border-[#2E7D46] bg-green-50 text-[#1F5135]' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {!isCustomQuote && (
                <div className="mb-6">
                  <h3 className="font-bold text-slate-900 mb-3 text-sm">Select Service Frequency</h3>
                  <div className="grid grid-cols-1 gap-2">
                    {frequencies.slice(0, 4).map((f) => {
                      const p = getBasePrice(formData.lawnSize, f.id)
                      return (
                        <button
                          key={f.id}
                          onClick={() => updateForm('frequency', f.id)}
                          className={`p-3 border text-left rounded-xl transition-all flex justify-between items-center ${
                            formData.frequency === f.id ? 'border-[#2E7D46] bg-green-50/50' : 'border-slate-200'
                          }`}
                        >
                          <div>
                            <div className="font-semibold text-slate-800 text-xs">{f.name}</div>
                            <div className="text-slate-400 text-[11px] mt-0.5">{f.description}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            {p !== null && <span className="text-xs font-semibold text-slate-600">${p}/visit</span>}
                            {formData.frequency === f.id && <Check size={14} className="text-[#2E7D46]" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {!isCustomQuote && isAddonAvailableFor('lawn_mowing') && (
                <div className="mb-6">
                  <h3 className="font-bold text-slate-900 mb-1 text-sm">Add-ons <span className="text-slate-400 font-normal text-xs">(optional)</span></h3>
                  <p className="text-slate-400 text-[11px] mb-3">
                    {isRecurring
                      ? 'Mowing, edging and blow-off are included. Bagging repeats every visit. Hedge trimming and leaf cleanup are for your first visit. You can add them to any later visit from its page.'
                      : 'Added to this visit.'}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {ADDON_CATALOG.map((a) => {
                      const selected = formData.selectedAddons.some((s) => s.id === a.id)
                      return (
                        <button
                          key={a.id}
                          onClick={() => toggleAddon(a.id)}
                          className={`p-3 border text-left rounded-xl transition-all flex justify-between items-center gap-3 ${
                            selected ? 'border-[#2E7D46] bg-green-50/50' : 'border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <span className="text-base leading-none mt-0.5">{a.icon}</span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 text-xs">{a.name}</div>
                              <div className="text-slate-400 text-[11px] mt-0.5">{a.description}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            <span className="text-xs font-semibold text-slate-600">+${a.price}</span>
                            {selected ? <Check size={14} className="text-[#2E7D46]" /> : <Plus size={14} className="text-slate-400" />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Live total */}
              {!isCustomQuote ? (
                <div className="mb-6 p-4 rounded-xl bg-green-50 border border-green-200">
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Lawn mowing ({YARD_SIZES.find((y) => y.id === formData.lawnSize)?.label ?? ''} yard, {frequencies.find((f) => f.id === formData.frequency)?.name ?? ''})</span>
                    <span>${getBasePrice(formData.lawnSize, formData.frequency) ?? 0}</span>
                  </div>
                  {formData.selectedAddons.map((a) => (
                    <div key={a.id} className="flex justify-between text-xs text-slate-600 mt-1">
                      <span>{a.name}</span>
                      <span>+${a.price}</span>
                    </div>
                  ))}
                  <div className="flex justify-between items-baseline mt-3 pt-3 border-t border-green-200">
                    <span className="font-bold text-slate-800 text-sm">Your price</span>
                    <span className="font-extrabold text-[#2E7D46] text-xl">${calculatePrice()}<span className="text-xs font-semibold text-slate-500">/visit</span></span>
                  </div>
                  {taxRate > 0 && (
                    <p className="text-right text-[11px] text-slate-500 mt-0.5">+ ${salesTaxOf(calculatePrice(), taxRate).toFixed(2)} PA sales tax</p>
                  )}
                </div>
              ) : (
                <div className="mb-6 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                  We'll review your property and send you a free custom quote.
                </div>
              )}

              <button
                onClick={nextStep}
                disabled={bigYard || zipDigits.length !== 5 || outsideArea || (!isCustomQuote && !gateAnswered)}
                className="w-full bg-[#2E7D46] hover:bg-green-600 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-all flex items-center justify-center gap-1 text-sm"
              >
                Continue <ChevronRight size={16} />
              </button>
              {!isCustomQuote && !gateAnswered && zipDigits.length === 5 && (
                <p className="text-center text-[11px] text-slate-400 mt-2">
                  {formData.gateAccess === 'yes' ? 'Pick a gate width (or "Not sure") to continue.' : 'Answer the gate question above to continue.'}
                </p>
              )}
            </div>
          )}

          {/* STEP 2: Address */}
          {step === 2 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Where is your property?</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Street Address</label>
                  <input
                    type="text"
                    autoComplete="address-line1"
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
                      placeholder="Wilkes-Barre"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 mb-1">State</label>
                    <input
                      type="text"
                      value={formData.state}
                      onChange={(e) => updateAddressField('state', e.target.value)}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                      placeholder="PA"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Zip Code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    name="postal-code"
                    autoComplete="postal-code"
                    value={formData.zipCode}
                    onChange={(e) => updateAddressField('zipCode', e.target.value.replace(/\D/g, '').slice(0, 5))}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="18701"
                  />
                </div>
                {outsideArea && (
                  <p className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                    MowList isn't booking in this ZIP code yet. We're starting in Northeast Pennsylvania. Go back a step to leave your email and we'll tell you when we come to you.
                  </p>
                )}
                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button
                    onClick={nextStep}
                    disabled={!formData.address || !formData.zipCode || outsideArea}
                    className="flex-1 bg-[#2E7D46] hover:bg-green-600 disabled:opacity-50 text-white font-semibold py-3 rounded-xl transition-all text-sm"
                  >
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Schedule Selection */}
          {step === 3 && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">When should we mow?</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Preferred Date <span className="font-normal text-slate-400">(leave blank for the earliest open day)</span></label>
                  <input
                    type="date"
                    value={formData.date}
                    onChange={(e) => {
                      const d = e.target.value
                      updateForm('date', d && d < minBookDate ? minBookDate : d)
                      if (formData.time && !slotOpen(formData.time, d)) updateForm('time', '')
                    }}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    min={minBookDate}
                  />
                  {formData.date === todayNY && (
                    <p className="text-[11px] text-slate-500 mt-1">Today: times at least 2 hours from now.</p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-2">Preferred Time Window</label>
                  <div className="grid grid-cols-2 gap-2">
                    {timeSlots.map((t) => {
                      const open = slotOpen(t, formData.date)
                      return (
                      <button
                        key={t}
                        type="button"
                        disabled={!open}
                        onClick={() => updateForm('time', t)}
                        className={`p-3 border rounded-xl text-center font-semibold text-xs transition-all ${
                          !open ? 'border-slate-100 text-slate-300 line-through cursor-not-allowed'
                            : formData.time === t ? 'border-[#2E7D46] bg-green-50 text-[#2E7D46] ring-2 ring-green-100' : 'border-slate-200 hover:border-slate-300 text-slate-600'
                        }`}
                      >
                        {t}
                      </button>
                      )
                    })}
                  </div>
                </div>

                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button onClick={nextStep} className="flex-1 bg-[#2E7D46] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm">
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
                        type="button"
                        onClick={() => toggleInstructionTag(tag.id)}
                        aria-pressed={formData.instructionTags.includes(tag.id)}
                        className={`flex items-center gap-2 p-2.5 min-h-[44px] border rounded-xl text-left transition-all text-xs font-semibold ${
                          formData.instructionTags.includes(tag.id) ? 'border-[#2E7D46] bg-green-50 text-[#2E7D46]' : 'border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span>{tag.icon}</span>
                        <span className="leading-tight">{tag.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Follow-up questions for the ticked tags */}
                {formData.instructionTags.includes('locked_gate') && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-bold text-slate-800 mb-2">🔒 How will the pro get in?</p>
                    <div className="grid grid-cols-1 gap-2">
                      {GATE_HOW_OPTIONS.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => updateEntry('gateHow', o.id)}
                          aria-pressed={formData.entryForm.gateHow === o.id}
                          className={`min-h-[44px] px-3 border rounded-xl text-left text-xs font-semibold transition-all ${
                            formData.entryForm.gateHow === o.id ? 'border-[#2E7D46] bg-green-50 text-[#1F5135]' : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                    {formData.entryForm.gateHow === 'code' && (
                      <div className="mt-2">
                        <label htmlFor="gate-code" className="block text-[11px] font-semibold text-slate-500 mb-1">Gate code</label>
                        <input
                          id="gate-code"
                          type="text"
                          inputMode="text"
                          autoComplete="off"
                          maxLength={40}
                          value={formData.entryForm.gateCode}
                          onChange={(e) => updateEntry('gateCode', e.target.value)}
                          placeholder="e.g. 1234#"
                          className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm bg-white"
                        />
                        <p className="text-[11px] text-slate-500 mt-1">Only your booked pro sees this, after they accept the job.</p>
                      </div>
                    )}
                  </div>
                )}

                {formData.instructionTags.includes('pets') && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-xs font-bold text-slate-800 mb-2">🐶 During the visit, pets will be:</p>
                    <div className="grid grid-cols-1 gap-2">
                      {PETS_OPTIONS.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => updateEntry('pets', o.id)}
                          aria-pressed={formData.entryForm.pets === o.id}
                          className={`min-h-[44px] px-3 border rounded-xl text-left text-xs font-semibold transition-all ${
                            formData.entryForm.pets === o.id ? 'border-[#2E7D46] bg-green-50 text-[#1F5135]' : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {formData.instructionTags.includes('overgrown_grass') && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    🌱 Expect a <span className="font-bold">+${overgrownCap} overgrown fee</span> (already included in your card hold). The pro photographs it first.
                  </div>
                )}

                {([
                  { tag: 'water_features', field: 'waterWhere', icon: '💧', label: 'Water features' },
                  { tag: 'fragile', field: 'fragileWhere', icon: '🌷', label: 'Fragile landscaping' },
                  { tag: 'obstacles', field: 'obstaclesWhere', icon: '⚠️', label: 'Obstacles' },
                ] as const).filter((w) => formData.instructionTags.includes(w.tag)).map((w) => (
                  <div key={w.tag} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <label htmlFor={`where-${w.tag}`} className="block text-xs font-bold text-slate-800 mb-2">
                      {w.icon} {w.label}: where? <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      id={`where-${w.tag}`}
                      type="text"
                      maxLength={200}
                      value={formData.entryForm[w.field]}
                      onChange={(e) => updateEntry(w.field, e.target.value)}
                      placeholder={w.tag === 'water_features' ? 'e.g. pond by the back fence' : w.tag === 'fragile' ? 'e.g. tulip bed along the driveway' : 'e.g. sprinkler heads in the front yard'}
                      className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm bg-white"
                    />
                  </div>
                ))}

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

                {/* Optional photos for the pro */}
                <div>
                  <p className="block text-xs font-semibold text-slate-500 mb-1">
                    Add a photo <span className="font-normal text-slate-400">(optional, up to {MAX_INSTRUCTION_PHOTOS})</span>
                  </p>
                  <p className="text-[11px] text-slate-500 mb-2">Show the pro things that are easy to miss, like hidden sprinkler heads or a bed not to mow. Only your booked pro sees them.</p>
                  {!user ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
                      📷 You can add photos after signing in. Come back to this step after the Account step.
                    </div>
                  ) : (
                    <>
                      {instrPhotos.length > 0 && (
                        <div className="grid grid-cols-3 gap-2 mb-2">
                          {instrPhotos.map((p, i) => (
                            <div key={p.url} className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                              <img src={p.url} alt={`Photo ${i + 1} for the pro`} className="w-full h-full object-cover" />
                              <button
                                type="button"
                                onClick={() => removeInstructionPhoto(i)}
                                className="absolute top-0 right-0 w-11 h-11 flex items-start justify-end p-1.5"
                                aria-label={`Remove photo ${i + 1}`}
                              >
                                <span className="w-6 h-6 rounded-full bg-black/60 text-white flex items-center justify-center"><X size={14} /></span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {instrPhotos.length < MAX_INSTRUCTION_PHOTOS && (
                        <label className={`flex items-center justify-center gap-2 min-h-[44px] px-3 border-2 border-dashed rounded-xl text-sm font-semibold cursor-pointer transition-all ${instrPhotoBusy ? 'border-slate-200 text-slate-400' : 'border-slate-300 text-slate-600 hover:border-[#2E7D46] hover:text-[#1F5135]'}`}>
                          {instrPhotoBusy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                          {instrPhotoBusy ? 'Getting photo ready…' : instrPhotos.length === 0 ? 'Add a photo' : 'Add another photo'}
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            className="sr-only"
                            disabled={instrPhotoBusy}
                            onChange={handleInstructionPhotoUpload}
                          />
                        </label>
                      )}
                      {instrPhotoError && <p className="text-[11px] text-red-600 mt-1">{instrPhotoError}</p>}
                      {instrPhotos.length > 0 && (
                        <p className="text-[11px] text-slate-400 mt-1">Photos are sent when you finish booking. If you leave this page before then, add them again.</p>
                      )}
                    </>
                  )}
                </div>

                <div className="flex gap-3 mt-6">
                  <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                    Back
                  </button>
                  <button onClick={nextStep} className="flex-1 bg-[#2E7D46] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all text-sm">
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ACCOUNT GATE: logged-out visitors reaching the Account step are
              asked to sign up or log in. Their quote is saved and restored
              when they come back to /book. */}
          {!user && step >= 5 && (
            <div>
              <div className="text-center mb-5">
                <div className="w-12 h-12 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Lock className="text-[#2E7D46]" size={22} />
                </div>
                <h2 className="text-xl font-bold text-slate-900">Almost done!</h2>
                <p className="text-slate-400 text-xs mt-1">Create a free account (or log in) to book. We'll keep your price and details right where you left them.</p>
              </div>

              <div className="mb-5 p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                {isCustomQuote ? (
                  <div className="flex justify-between"><span>Service</span><span className="font-semibold text-slate-800">Custom quote</span></div>
                ) : (
                  <>
                    <div className="flex justify-between"><span>Yard</span><span className="font-semibold text-slate-800">{YARD_SIZES.find((y) => y.id === formData.lawnSize)?.label ?? ''} yard</span></div>
                    <div className="flex justify-between"><span>Frequency</span><span className="font-semibold text-slate-800">{frequencies.find((f) => f.id === formData.frequency)?.name ?? ''}</span></div>
                    {formData.selectedAddons.length > 0 && (
                      <div className="flex justify-between"><span>Add-ons</span><span className="font-semibold text-slate-800 text-right">{formData.selectedAddons.map((a) => a.name).join(', ')}</span></div>
                    )}
                  </>
                )}
                {formData.zipCode && (
                  <div className="flex justify-between"><span>ZIP</span><span className="font-semibold text-slate-800">{formData.zipCode}</span></div>
                )}
                {formData.date && (
                  <div className="flex justify-between"><span>Date</span><span className="font-semibold text-slate-800">{formData.date}</span></div>
                )}
                {!isCustomQuote && (
                  <div className="flex justify-between pt-2 mt-2 border-t border-slate-200 text-sm">
                    <span className="font-bold text-slate-800">Your price</span>
                    <span className="font-extrabold text-[#2E7D46]">${calculatePrice()}/visit</span>
                  </div>
                )}
              </div>

              <button
                onClick={() => goToAuth('/signup/customer')}
                className="w-full bg-[#2E7D46] hover:bg-green-600 text-white font-semibold py-3 rounded-xl transition-all flex items-center justify-center gap-1 text-sm"
              >
                Create account & continue <ChevronRight size={16} />
              </button>
              <button
                onClick={() => goToAuth('/login/customer')}
                className="w-full mt-3 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm"
              >
                I already have an account — Log in
              </button>
              <button onClick={() => setStep(isCustomQuote ? 2 : 4)} className="w-full text-slate-400 hover:text-slate-500 text-xs font-semibold py-2 mt-2 transition-all">
                Back
              </button>
            </div>
          )}

          {/* STEP 5: Contact Details / Account */}
          {step === 5 && user && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Contact Information</h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Your Name</label>
                  <input
                    type="text"
                    autoComplete="name"
                    value={formData.name}
                    onChange={(e) => updateForm('name', e.target.value)}
                    className="w-full px-4 py-3 border border-slate-200 rounded-xl focus:ring-2 focus:ring-green-500 text-sm"
                    placeholder="Jamie Smith"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-500 mb-1">Mobile Phone (so your pro can reach you)</label>
                  <input
                    type="tel"
                    autoComplete="tel"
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
                  <button onClick={nextStep} className="flex-1 bg-[#2E7D46] hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-xl transition-all text-sm" disabled={!formData.phone}>
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: Review Booking Details */}
          {step === 6 && user && (
            <div>
              <h2 className="text-xl font-bold text-slate-900 mb-4">Review Your Service Plan</h2>
              <div className="space-y-4 text-xs text-slate-600 mb-6">
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Service</span>
                  <span className="font-bold text-slate-800">Lawn Mowing</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Yard Size</span>
                  <span className="font-bold text-slate-800">{YARD_SIZES.find((y) => y.id === formData.lawnSize)?.label ?? 'Custom'} Yard</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Mow</span>
                  <span className="font-bold text-slate-800">{areasSummary(formData.yardAreas)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Frequency</span>
                  <span className="font-bold text-slate-800">{frequencies.find((f) => f.id === formData.frequency)?.name ?? 'One-Time'}</span>
                </div>
                {isRecurring && (
                  <div className="py-2 border-b border-slate-100">
                    <span className="font-semibold text-slate-500">Who mows each visit?</span>
                    <div className="grid grid-cols-1 gap-2 mt-2">
                      {PRO_PREFERENCES.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setProPreference(p.id)}
                          className={`p-3 border text-left rounded-xl transition-all flex justify-between items-start gap-2 ${
                            proPreference === p.id ? 'border-[#2E7D46] bg-green-50/50' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div>
                            <div className="font-semibold text-slate-800 text-xs">{p.label}</div>
                            <div className="text-slate-500 text-[11px] mt-0.5">{p.description}</div>
                          </div>
                          {proPreference === p.id && <Check size={14} className="text-[#2E7D46] flex-shrink-0 mt-0.5" />}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-2">
                      After each visit you can keep that pro, try someone new, or never get them again. Your next
                      visit is set up automatically 2 days ahead and your saved card is held, not charged. Cancel your plan anytime.
                    </p>
                  </div>
                )}
                {formData.selectedAddons.length > 0 && (
                  <div className="flex justify-between py-2 border-b border-slate-100">
                    <span className="font-semibold text-slate-500">Add-ons</span>
                    <span className="font-bold text-slate-800 text-right">
                      {formData.selectedAddons.map((a) => `${a.name} (+$${a.price})`).join(', ')}
                    </span>
                  </div>
                )}
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Yard access</span>
                  <span className="font-bold text-slate-800 text-right">
                    {describeGateForCustomer(gateAccessForBooking())}{formData.steepSlope ? ' · Steep slopes' : ''}
                  </span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Address</span>
                  <span className="font-bold text-slate-800 text-right">{formData.address}, {formData.city}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">Scheduled Date</span>
                  <span className="font-bold text-[#2E7D46]">
                    {formData.date
                      ? new Date(formData.date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
                      : 'Earliest Available'}
                    {formData.time ? ` · ${formData.time}` : ''}
                  </span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="font-semibold text-slate-500">When you pay</span>
                  <span className="font-bold text-slate-800 text-right">Card held, charged only after you approve the work</span>
                </div>
                {taxRate > 0 && (
                  <div className="flex justify-between py-2 border-b border-slate-100">
                    <span className="font-semibold text-slate-500">PA sales tax ({taxPercentLabel(taxRate)})</span>
                    <span className="font-bold text-slate-800">${salesTaxOf(calculatePrice(), taxRate).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between py-3 border-t border-slate-100 mt-2 text-sm">
                  <span className="font-bold text-slate-800">Total Price</span>
                  <span className="font-extrabold text-[#2E7D46] text-base">${withSalesTax(calculatePrice(), taxRate).toFixed(2)}</span>
                </div>
              </div>

              {/* Overgrown-lawn surcharge — disclosed up front, never a surprise */}
              <label className="flex items-start gap-3 p-3 mb-4 rounded-xl border border-amber-200 bg-amber-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedSurchargeTerms}
                  onChange={(e) => setAcceptedSurchargeTerms(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#2E7D46] flex-shrink-0"
                />
                <span className="text-xs text-amber-900 leading-relaxed">
                  <span className="font-bold">I understand the overgrown-lawn fee.</span> Most lawns never need it.
                  If my grass turns out to be over {OVERGROWN_HEIGHT_INCHES} inches when the pro arrives, the mow costs{' '}
                  <span className="font-bold">${overgrownCap} more</span>{taxRate > 0 ? ' plus tax' : ''}. The pro must photograph it first, and I can
                  dispute it before I'm charged. My card hold includes this amount, but I'm only charged if it applies.
                </span>
              </label>

              <ol className="space-y-2 text-xs text-slate-600 mb-4 rounded-xl bg-slate-50 p-3">
                <li className="flex gap-2"><span className="w-4 h-4 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">1</span><span>Add your card next. It's <span className="font-semibold">held, not charged</span>.</span></li>
                <li className="flex gap-2"><span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">2</span><span>We find a local pro right away.</span></li>
                <li className="flex gap-2"><span className="w-4 h-4 rounded-full bg-violet-600 text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">3</span><span>Watch it live. No need to be home.</span></li>
                <li className="flex gap-2"><span className="w-4 h-4 rounded-full bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center flex-shrink-0">4</span><span>Approve the photos to pay. Cancel free until your pro is on the way.</span></li>
              </ol>

              <div className="flex items-center gap-2 mb-4 text-xs text-slate-600">
                <Shield size={14} className="text-[#2E7D46] flex-shrink-0" />
                <span>
                  Not right? Your pro fixes it free, or you don't pay. <Link to="/guarantee" className="font-semibold text-[#1F5135] underline">Done Right Policy</Link>
                </span>
              </div>

              <PlatformDisclaimer className="mb-4" />

              <div className="flex gap-3">
                <button onClick={prevStep} className="flex-1 border border-slate-200 text-slate-600 font-semibold py-3 rounded-xl hover:bg-slate-50 transition-all text-sm">
                  Back
                </button>
                <button
                  onClick={handleSubmitBooking}
                  disabled={!acceptedSurchargeTerms || loading}
                  className="flex-[2] bg-[#2E7D46] hover:bg-green-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 rounded-xl transition-all text-sm flex items-center justify-center gap-2"
                >
                  {loading ? <><Loader2 className="animate-spin" size={16} /> One moment...</> : `Continue to card · $${calculatePrice()}`}
                </button>
              </div>
              {!acceptedSurchargeTerms && !loading && (
                <p className="text-[11px] text-amber-700 text-center mt-2">Tick the overgrown-lawn box above to continue.</p>
              )}
            </div>
          )}

          {/* STEP 7: How it works, then on to the card (CheckoutPage). The
              card is held, never charged, until the customer approves. */}
          {step === 7 && user && (
            <div>
              <div className="text-center mb-6">
                <div className="w-12 h-12 bg-green-50 rounded-full flex items-center justify-center mx-auto mb-3">
                  <Check className="text-[#2E7D46]" size={24} />
                </div>
                <h2 className="text-lg font-bold text-slate-900">Almost done</h2>
                <p className="text-slate-500 text-xs mt-1">Add your card next. It’s held, not charged.</p>
              </div>

              <ol className="space-y-3 text-xs text-slate-600 mb-6">
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-amber-500 text-white font-bold flex items-center justify-center flex-shrink-0">1</span><span>Add your card. It's <span className="font-semibold">held, not charged</span>.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center flex-shrink-0">2</span><span>We find a local pro right away. You'll see who on your job page.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-violet-600 text-white font-bold flex items-center justify-center flex-shrink-0">3</span><span>Watch it live: on the way, mowing, done. No need to be home.</span></li>
                <li className="flex gap-3"><span className="w-5 h-5 rounded-full bg-orange-500 text-white font-bold flex items-center justify-center flex-shrink-0">4</span><span>Check the before and after photos. You're charged only when you approve, or after 24 hours if you don't flag a problem.</span></li>
              </ol>
              <p className="text-[11px] text-slate-500 text-center mb-3">Cancel free anytime before your pro is on the way.</p>

              <button
                onClick={handleSubmitBooking}
                disabled={loading || !acceptedSurchargeTerms}
                className="w-full bg-[#2E7D46] hover:bg-green-600 disabled:opacity-50 text-white font-bold py-3.5 rounded-xl transition-all flex items-center justify-center gap-2 text-sm"
              >
                {loading ? (
                  <>
                    <Loader2 className="animate-spin" size={16} />
                    One moment...
                  </>
                ) : (
                  `Continue to card · $${calculatePrice()}`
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
