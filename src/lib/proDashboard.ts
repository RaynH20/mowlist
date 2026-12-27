import { supabase } from './supabase'
import { getJobBoard, isMissingFunctionError } from './matching'
import { mowSlots, normalizeAreas, photoInSlot } from './yardAreas'

// ============ PRO DASHBOARD ENHANCED HELPERS ============
// These helpers fetch bookings with JOINED customer + address data
// so the Pro UI can show real names, addresses, etc.

export interface ProBookingWithDetails {
  id: string
  customer_id: string
  provider_id: string | null
  address_id: string
  service_type: string
  service_frequency: string
  yard_size_category: string
  scheduled_date: string
  scheduled_time_window: string | null
  estimated_price: number
  provider_payout_amount: number | null
  platform_fee_amount: number | null
  booking_status: string
  payment_status: string
  notes: string | null
  completed_at: string | null
  created_at: string
  // Joined data
  customer_name: string | null
  customer_email: string | null
  customer_phone: string | null
  customer_avatar_url: string | null
  address_line: string | null
  address_city: string | null
  address_state: string | null
  address_zip: string | null
  // Customer's address coordinates (geocoded). Used for the geofence check
  // when the pro marks a booking complete.
  address_latitude: number | null
  address_longitude: number | null
  // Job Board only: miles from the pro's last known location (null if unknown)
  distance_miles?: number | null
  // Migration 32: fence gate width bucket + steep slopes (null on older bookings)
  gate_access?: string | null
  steep_slope?: boolean | null
  // Migration 38. Job Board / offer: three yes/no flags only. Assigned
  // jobs (select *) also carry entry_details (gate code etc.).
  has_pets_in_yard?: boolean | null
  has_locked_gate?: boolean | null
  customer_says_overgrown?: boolean | null
  // Migration 39, Job Board only: approximate map pin (never the house).
  approx_lat?: number | null
  approx_lng?: number | null
  entry_details?: Record<string, unknown> | null
  overgrown_surcharge_max?: number | null
  surcharge_amount?: number | null
  before_photo_url?: string | null
  after_photo_url?: string | null
}

/**
 * Fetch all available (unassigned) bookings with joined customer/address data.
 * Returns jobs that any pro can accept.
 */
export async function getAvailableJobsWithDetails(): Promise<{
  data: ProBookingWithDetails[]
  error: Error | null
}> {
  // Preferred path: the Job Board database function (migration 31). It
  // filters to the pro's area, includes jobs no standby pro took
  // ('searching_failed'), adds distance, and only reveals the general area
  // (city/state/ZIP) until the job is claimed.
  const board = await getJobBoard()
  if (!board.error) {
    return {
      data: board.data.map((r) => ({
        ...r,
        customer_id: '',
        provider_id: null,
        platform_fee_amount: null,
        completed_at: null,
        customer_name: null,
        customer_email: null,
        customer_phone: null,
        customer_avatar_url: null,
        address_line: null,
        address_latitude: null,
        address_longitude: null,
      })) as ProBookingWithDetails[],
      error: null,
    }
  }
  if (!isMissingFunctionError(board.error)) {
    console.warn('Job board lookup failed, falling back to legacy query:', board.error?.message)
  }
  return getAvailableJobsLegacy()
}

/** Legacy available-jobs query (used until migration 31 is applied). */
async function getAvailableJobsLegacy(): Promise<{
  data: ProBookingWithDetails[]
  error: Error | null
}> {
  try {
    // First, fetch all unassigned bookings waiting for a pro to accept.
    // Status 'requested' = waiting for a pro; 'booked' = already paid+confirmed
    // (no need to re-display those to the marketplace).
    const { data: bookings, error: bookingsErr } = await supabase
      .from('bookings')
      .select('*')
      .is('provider_id', null)
      .eq('booking_status', 'requested')
      // Hide jobs whose date already passed — nobody can do those.
      .or(`scheduled_date.is.null,scheduled_date.gte.${new Date().toLocaleDateString('en-CA')}`)
      .order('scheduled_date', { ascending: true })

    if (bookingsErr) throw bookingsErr
    if (!bookings || bookings.length === 0) {
      return { data: [], error: null }
    }

    // Collect IDs for batched lookups
    const customerIds = [...new Set(bookings.map(b => b.customer_id).filter(Boolean))]
    const addressIds = [...new Set(bookings.map(b => b.address_id).filter(Boolean))]

    // Fetch all customers' user + profile data in one go
    const { data: usersData } = await supabase
      .from('users')
      .select('id, email, phone')
      .in('id', customerIds)

    const userIds = usersData?.map(u => u.id) || []

    const { data: profilesData } = await supabase
      .from('customer_profiles')
      .select('user_id, first_name, last_name, avatar_url')
      .in('user_id', userIds)

    // Fetch all addresses in one go
    const { data: addressesData } = await supabase
      .from('addresses')
      .select('id, street_1, city, state, zip_code, latitude, longitude')
      .in('id', addressIds)

    // Build lookup maps
    const usersById = new Map((usersData || []).map(u => [u.id, u]))
    const profilesById = new Map((profilesData || []).map(p => [p.user_id, p]))
    const addressesById = new Map((addressesData || []).map(a => [a.id, a]))

    // Merge
    const result: ProBookingWithDetails[] = bookings.map(b => {
      const user = usersById.get(b.customer_id)
      const profile = user ? profilesById.get(user.id) : null
      const address = addressesById.get(b.address_id)
      return {
        ...b,
        customer_name: profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() : null,
        customer_avatar_url: (profile as any)?.avatar_url || null,
        customer_email: user?.email || null,
        customer_phone: user?.phone || null,
        address_line: address?.street_1 || null,
        address_city: address?.city || null,
        address_state: address?.state || null,
        address_zip: address?.zip_code || null,
        // Geofence support: customer address coords
        address_latitude: address?.latitude ?? null,
        address_longitude: address?.longitude ?? null,
      }
    })

    return { data: result, error: null }
  } catch (error) {
    return { data: [], error: error as Error }
  }
}

/**
 * Fetch a single pro's assigned jobs with joined customer/address data.
 * Includes in-progress, scheduled, and recently-completed jobs.
 */
export async function getProAssignedJobsWithDetails(providerId: string): Promise<{
  data: ProBookingWithDetails[]
  error: Error | null
}> {
  try {
    // Get the provider's profile ID using SECURITY DEFINER (bypasses RLS)
    const { data: profileId } = await supabase.rpc('current_provider_id')

    if (!profileId) {
      return { data: [], error: null }
    }

    // Fetch all assigned bookings (active + pending_review + recent completed)
    // IMPORTANT: pending_review is included here so the pro can find jobs
    // that are done and waiting on customer approval. Without it, those
    // jobs vanish from the pro's view entirely once they leave the active
    // "in_progress" state.
    const { data: bookings, error: bookingsErr } = await supabase
      .from('bookings')
      .select('*')
      .eq('provider_id', profileId)
      .in('booking_status', [
        'provider_assigned',
        'on_the_way',
        'arrived',
        'in_progress',
        'pending_review',
        'disputed',
        'completed',
      ])
      .order('scheduled_date', { ascending: true })

    if (bookingsErr) throw bookingsErr
    if (!bookings || bookings.length === 0) {
      return { data: [], error: null }
    }

    // Same merge logic as above
    const customerIds = [...new Set(bookings.map(b => b.customer_id).filter(Boolean))]
    const addressIds = [...new Set(bookings.map(b => b.address_id).filter(Boolean))]

    const { data: usersData } = await supabase
      .from('users')
      .select('id, email, phone')
      .in('id', customerIds)

    const userIds = usersData?.map(u => u.id) || []

    const { data: profilesData } = await supabase
      .from('customer_profiles')
      .select('user_id, first_name, last_name, avatar_url')
      .in('user_id', userIds)

    const { data: addressesData } = await supabase
      .from('addresses')
      .select('id, street_1, city, state, zip_code, latitude, longitude')
      .in('id', addressIds)

    const usersById = new Map((usersData || []).map(u => [u.id, u]))
    const profilesById = new Map((profilesData || []).map(p => [p.user_id, p]))
    const addressesById = new Map((addressesData || []).map(a => [a.id, a]))

    const result: ProBookingWithDetails[] = bookings.map(b => {
      const user = usersById.get(b.customer_id)
      const profile = user ? profilesById.get(user.id) : null
      const address = addressesById.get(b.address_id)
      return {
        ...b,
        customer_name: profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() : null,
        customer_avatar_url: (profile as any)?.avatar_url || null,
        customer_email: user?.email || null,
        customer_phone: user?.phone || null,
        address_line: address?.street_1 || null,
        address_city: address?.city || null,
        address_state: address?.state || null,
        address_zip: address?.zip_code || null,
        // Geofence support: customer address coords
        address_latitude: address?.latitude ?? null,
        address_longitude: address?.longitude ?? null,
      }
    })

    return { data: result, error: null }
  } catch (error) {
    return { data: [], error: error as Error }
  }
}

/**
 * Get pro's earnings broken down by today / this week / this month
 * plus a list of completed jobs with amounts.
 */
export async function getProEarningsBreakdown(providerId: string): Promise<{
  data: {
    today: number
    thisWeek: number
    thisMonth: number
    allTime: number
    pendingPayout: number
    paidOut: number
    completedJobs: ProBookingWithDetails[]
    tripFees: TripFee[]
  }
  error: Error | null
}> {
  try {
    const { data: profile } = await supabase
      .from('provider_profiles')
      .select('id')
      .eq('user_id', providerId)
      .single()

    if (!profile) {
      return {
        data: {
          today: 0,
          thisWeek: 0,
          thisMonth: 0,
          allTime: 0,
          pendingPayout: 0,
          paidOut: 0,
          completedJobs: [],
          tripFees: [],
        },
        error: null,
      }
    }

    // Fetch completed bookings
    const { data: bookings, error: bookingsErr } = await supabase
      .from('bookings')
      .select('*')
      .eq('provider_id', profile.id)
      .eq('booking_status', 'completed')
      .order('completed_at', { ascending: false })

    if (bookingsErr) throw bookingsErr

    // $15 trip fees from customers who cancelled after the pro was on the way
    const tripFees = await getTripFeesForProfile(profile.id)

    // Fetch payouts
    const { data: payouts } = await supabase
      .from('payouts')
      .select('amount, status')
      .eq('provider_id', profile.id)

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const startOfWeek = new Date(now)
    startOfWeek.setDate(now.getDate() - now.getDay()) // Sunday as start of week
    startOfWeek.setHours(0, 0, 0, 0)
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)

    let today = 0
    let thisWeek = 0
    let thisMonth = 0
    let allTime = 0

    for (const b of bookings || []) {
      const amount = b.provider_payout_amount || 0
      const completedAt = b.completed_at ? new Date(b.completed_at) : new Date(b.updated_at || b.created_at)
      allTime += amount
      if (completedAt >= startOfMonth) thisMonth += amount
      if (completedAt >= startOfWeek) thisWeek += amount
      if (completedAt >= startOfToday) today += amount
    }
    for (const f of tripFees) {
      const at = new Date(f.cancelled_at)
      allTime += f.amount
      if (at >= startOfMonth) thisMonth += f.amount
      if (at >= startOfWeek) thisWeek += f.amount
      if (at >= startOfToday) today += f.amount
    }

    const pendingPayout = (payouts || [])
      .filter(p => p.status === 'pending')
      .reduce((sum, p) => sum + (p.amount || 0), 0)
    const paidOut = (payouts || [])
      .filter(p => p.status === 'paid')
      .reduce((sum, p) => sum + (p.amount || 0), 0)

    // Hydrate completed jobs with customer info (reuse the join logic, scoped)
    const completedJobs: ProBookingWithDetails[] = []
    if (bookings && bookings.length > 0) {
      const customerIds = [...new Set(bookings.map(b => b.customer_id).filter(Boolean))]
      const addressIds = [...new Set(bookings.map(b => b.address_id).filter(Boolean))]

      const { data: usersData } = await supabase
        .from('users')
        .select('id, email, phone')
        .in('id', customerIds)
      const userIds = usersData?.map(u => u.id) || []

      const { data: profilesData } = await supabase
        .from('customer_profiles')
        .select('user_id, first_name, last_name, avatar_url')
        .in('user_id', userIds)
      const { data: addressesData } = await supabase
        .from('addresses')
        .select('id, street_1, city, state, zip_code, latitude, longitude')
        .in('id', addressIds)

      const usersById = new Map((usersData || []).map(u => [u.id, u]))
      const profilesById = new Map((profilesData || []).map(p => [p.user_id, p]))
      const addressesById = new Map((addressesData || []).map(a => [a.id, a]))

      for (const b of bookings) {
        const user = usersById.get(b.customer_id)
        const profile = user ? profilesById.get(user.id) : null
        const address = addressesById.get(b.address_id)
        completedJobs.push({
          ...b,
          customer_name: profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() : null,
        customer_avatar_url: (profile as any)?.avatar_url || null,
          customer_email: user?.email || null,
          customer_phone: user?.phone || null,
          address_line: address?.street_1 || null,
          address_city: address?.city || null,
          address_state: address?.state || null,
          address_zip: address?.zip_code || null,
        // Geofence support: customer address coords
        address_latitude: address?.latitude ?? null,
        address_longitude: address?.longitude ?? null,
        })
      }
    }

    return {
      data: {
        today,
        thisWeek,
        thisMonth,
        allTime,
        pendingPayout,
        paidOut,
        completedJobs,
        tripFees,
      },
      error: null,
    }
  } catch (error) {
    return {
      data: {
        today: 0,
        thisWeek: 0,
        thisMonth: 0,
        allTime: 0,
        pendingPayout: 0,
        paidOut: 0,
        completedJobs: [],
        tripFees: [],
      },
      error: error as Error,
    }
  }
}

/**
 * Fetch the pro's skills (services they offer).
 */
export async function getProSkills(providerUserId: string): Promise<{
  data: Array<{ service_key: string; years_experience: number; is_active: boolean; display_name: string }>
  error: Error | null
}> {
  try {
    // Use SECURITY DEFINER function (bypasses RLS)
    const { data: profileId } = await supabase.rpc('current_provider_id')

    if (!profileId) return { data: [], error: null }

    const { data: skills, error } = await supabase
      .from('pro_skills')
      .select(`
        service_key,
        years_experience,
        is_active,
        pro_service_types ( display_name )
      `)
      .eq('provider_id', profileId)

    if (error) throw error

    const result = (skills || []).map((s: any) => ({
      service_key: s.service_key,
      years_experience: s.years_experience,
      is_active: s.is_active,
      display_name: s.pro_service_types?.display_name || s.service_key,
    }))

    return { data: result, error: null }
  } catch (error) {
    return { data: [], error: error as Error }
  }
}

/**
 * Add or update a skill for the pro.
 */
export async function setProSkill(
  providerUserId: string,
  serviceKey: string,
  yearsExperience: number = 0
): Promise<{ error: Error | null }> {
  try {
    // Use SECURITY DEFINER function to bypass RLS
    const { data: profileId, error: rpcError } = await supabase.rpc('current_provider_id')
    if (rpcError || !profileId) throw new Error(`Provider profile not found: ${rpcError?.message || 'no profile id'}`)

    const { error } = await supabase
      .from('pro_skills')
      .upsert(
        {
          provider_id: profileId,
          service_key: serviceKey,
          years_experience: yearsExperience,
          is_active: true,
        },
        { onConflict: 'provider_id,service_key' }
      )

    if (error) throw error
    return { error: null }
  } catch (error) {
    return { error: error as Error }
  }
}

/**
 * Remove a skill from the pro.
 */
export async function removeProSkill(
  providerUserId: string,
  serviceKey: string
): Promise<{ error: Error | null }> {
  try {
    // Use SECURITY DEFINER function to bypass RLS
    const { data: profileId, error: rpcError } = await supabase.rpc('current_provider_id')
    if (rpcError || !profileId) throw new Error(`Provider profile not found: ${rpcError?.message || 'no profile id'}`)

    const { error } = await supabase
      .from('pro_skills')
      .delete()
      .eq('provider_id', profileId)
      .eq('service_key', serviceKey)

    if (error) throw error
    return { error: null }
  } catch (error) {
    return { error: error as Error }
  }
}

/**
 * Mark a booking as in-progress or completed by the pro.
 *
 * When newStatus === 'completed' (or new 'pending_review'), the booking
 * transitions into the 24h escrow review window. We set:
 *   - ready_for_review_at = now()
 *   - auto_capture_at = now() + 24 hours
 *   - status = 'pending_review' (NOT 'completed' — customer hasn't approved yet)
 */
export async function updateBookingProgress(
  bookingId: string,
  newStatus: 'on_the_way' | 'arrived' | 'in_progress' | 'completed' | 'pending_review'
): Promise<{ error: Error | null }> {
  try {
    const now = new Date()
    const updates: any = {
      booking_status: newStatus,
      updated_at: now.toISOString(),
    }

    if (newStatus === 'completed') {
      // Legacy path — pro tapped "complete" without going through review window
      updates.completed_at = now.toISOString()
    } else if (newStatus === 'pending_review') {
      // Pro marked the job done — start the 24h review window
      updates.ready_for_review_at = now.toISOString()
      updates.auto_capture_at = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString()
      // Don't set completed_at yet — that happens when customer approves

      // If the booking was previously disputed, mark the dispute as resolved
      // by the pro re-fixing the issue, and clear the active dispute_reason.
      // (We keep dispute_count so we can see if it's a repeat issue.)
      const { data: prev } = await supabase
        .from('bookings')
        .select('booking_status, dispute_reason')
        .eq('id', bookingId)
        .maybeSingle()
      if (prev?.booking_status === 'disputed') {
        updates.dispute_resolution = 'pro_refixed'
        updates.dispute_resolved_at = now.toISOString()
        // Keep dispute_reason on the row so the pro can see what was wrong
        // until the customer re-approves. We clear it on final approval.
      }
    }

    // .select() so a write that RLS silently skips shows up as an error
    // instead of a step that looks done but isn't.
    const { data: saved, error: bookingErr } = await supabase
      .from('bookings')
      .update(updates)
      .eq('id', bookingId)
      .select('id')
      .maybeSingle()

    if (bookingErr) throw bookingErr
    if (!saved) throw new Error('This job couldn’t be updated. Refresh and try again.')

    // Log status event
    await supabase.from('booking_status_events').insert({
      booking_id: bookingId,
      status: newStatus,
    })

    return { error: null }
  } catch (error) {
    return { error: error as Error }
  }
}

/**
 * Pro marks the job as ready for customer review.
 * Equivalent to updateBookingProgress(bookingId, 'pending_review') but
 * validates that all required photos are uploaded first.
 *
 * Required photos:
 *   - 1 BEFORE + 1 AFTER for the base mowing (booking.before_photo_url + after_photo_url)
 *   - 1 BEFORE + 1 AFTER for EACH addon in booking.selected_addons
 */
export async function markReadyForReview(
  bookingId: string
): Promise<{ error: Error | null; missing?: string[] }> {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: new Error('Not signed in') }

    // Get the booking with its photos
    const { data: booking, error: bErr } = await supabase
      .from('bookings')
      .select('id, provider_id, before_photo_url, after_photo_url, selected_addons, booking_status, yard_areas')
      .eq('id', bookingId)
      .single()

    if (bErr) throw bErr
    if (!booking) return { error: new Error('Booking not found') }

    // Verify pro owns it
    const { data: provider } = await supabase
      .from('provider_profiles')
      .select('id')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!provider || (booking as any).provider_id !== provider.id) {
      return { error: new Error('Not your booking') }
    }

    if (booking.booking_status === 'pending_review') {
      return { error: new Error('Already pending review') }
    }
    if (booking.booking_status === 'completed') {
      return { error: new Error('Already completed') }
    }
    // Allowed source statuses:
    //   in_progress — first time marking complete
    //   disputed    — pro re-fixed the issue after customer dispute
    if (!['in_progress', 'disputed'].includes(booking.booking_status)) {
      return { error: new Error(`Cannot mark ready from status: ${booking.booking_status}`) }
    }

    // Fetch all photos for this booking (booking_photos is the source of truth for
    // per-addon photos; we still fall back to before_photo_url/after_photo_url for
    // legacy base-mow photos that predate migration 23)
    const { data: photos, error: pErr } = await supabase
      .from('booking_photos')
      .select('addon_id, photo_role, area')
      .eq('booking_id', bookingId)
    if (pErr) throw pErr
    const allPhotos = (photos || []) as Array<{ addon_id: string | null; photo_role: string; area?: string | null }>

    // Validate photos
    const missing: string[] = []

    // Base mow: needs 1 before + 1 after. Prefer booking_photos (addon_id IS NULL),
    // fall back to legacy before_photo_url/after_photo_url columns.
    const hasBaseBefore = allPhotos.some((p) => p.addon_id === null && p.photo_role === 'before') || !!booking.before_photo_url
    const hasBaseAfter = allPhotos.some((p) => p.addon_id === null && p.photo_role === 'after') || !!booking.after_photo_url
    if (!hasBaseBefore) missing.push('Before photo of Lawn Mowing')
    if (!hasBaseAfter) missing.push('After photo of Lawn Mowing')

    // Two or more yard areas booked: every area needs its own Before + After.
    const slots = mowSlots((booking as any).yard_areas)
    if (slots.length > 1) {
      const first = normalizeAreas((booking as any).yard_areas)[0] ?? null
      for (const sl of slots.slice(1)) {
        const mine = allPhotos.filter((ph) => photoInSlot(ph, sl, first))
        if (!mine.some((ph) => ph.photo_role === 'before')) missing.push(`Before photo of ${sl.label.replace('Mowing: ', '')}`)
        if (!mine.some((ph) => ph.photo_role === 'after')) missing.push(`After photo of ${sl.label.replace('Mowing: ', '')}`)
      }
    }

    // Per-addon photos: 1 before + 1 after for each selected addon
    const selectedAddons = (booking.selected_addons as any[]) || []
    for (const addon of selectedAddons) {
      const hasBefore = allPhotos.some(
        (p) => p.addon_id === addon.id && p.photo_role === 'before'
      )
      const hasAfter = allPhotos.some(
        (p) => p.addon_id === addon.id && p.photo_role === 'after'
      )
      if (!hasBefore) missing.push(`Before photo of ${addon.name}`)
      if (!hasAfter) missing.push(`After photo of ${addon.name}`)
    }

    if (missing.length > 0) {
      return { error: new Error('Missing required photos'), missing }
    }

    // All good — transition to pending_review
    const result = await updateBookingProgress(bookingId, 'pending_review')
    return result
  } catch (err) {
    return { error: err as Error }
  }
}


export interface TripFee {
  booking_id: string
  amount: number
  cancelled_at: string
  scheduled_date: string | null
  city: string | null
}

/** Trip fees ($15 when a customer cancels after the pro is on the way) for a provider profile id. */
export async function getTripFeesForProfile(profileId: string): Promise<TripFee[]> {
  const { data, error } = await supabase
    .from('bookings')
    .select('id, cancellation_fee, cancelled_at, updated_at, scheduled_date, address:addresses(city)')
    .eq('provider_id', profileId)
    .eq('booking_status', 'cancelled')
    .gt('cancellation_fee', 0)
    .order('cancelled_at', { ascending: false })
  if (error) return []   // column missing before migration 35: no trip fees yet
  return ((data as any[]) || []).map((b) => ({
    booking_id: b.id,
    amount: Number(b.cancellation_fee) || 0,
    cancelled_at: b.cancelled_at || b.updated_at,
    scheduled_date: b.scheduled_date,
    city: b.address?.city ?? null,
  }))
}
