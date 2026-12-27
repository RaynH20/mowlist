import { supabase } from './supabase'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Tables } from './database.generated.types'
import type { Address, Booking } from './database.types'
import { fetchProEquipment, formatEquipmentLine } from './equipment'

type ProductionBooking = Tables<'bookings'>
type ProductionPayment = Tables<'payments'>
type ProductionAddress = Tables<'addresses'>

// Scope strict production-schema checking to this new data service. The legacy
// app still contains older hand-written queries that will be migrated gradually.
const db = supabase as SupabaseClient<Database>

export type CustomerBookingDetails = Booking & {
  address: Address | null
  provider_name: string | null
  provider_image_url: string | null
  /** Short equipment summary for the pro, e.g. "Zero-turn 52in · Push mower" ('' if none listed) */
  provider_equipment_line?: string
}

export type CustomerPaymentDetails = ProductionPayment & {
  booking?: Pick<
    CustomerBookingDetails,
    'id' | 'scheduled_date' | 'service_type' | 'service_frequency' | 'yard_size_category'
  >
}

export interface CustomerDashboardData {
  bookings: CustomerBookingDetails[]
  payments: CustomerPaymentDetails[]
  totals: {
    paid: number
    refunded: number
  }
}

function asLegacyBooking(row: ProductionBooking): Booking {
  // Existing UI components use narrower status unions than Postgres. Keep that
  // compatibility boundary here while all query fields remain production-typed.
  return row as unknown as Booking
}

function asLegacyAddress(row: ProductionAddress): Address {
  return row as unknown as Address
}

export async function getCustomerDashboardData(
  customerId: string,
): Promise<{ data: CustomerDashboardData | null; error: Error | null }> {
  try {
    const [bookingsResult, addressesResult, paymentsResult] = await Promise.all([
      db
        .from('bookings')
        .select('*')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: false }),
      db
        .from('addresses')
        .select('*')
        .eq('user_id', customerId),
      db
        .from('payments')
        .select('*')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: false }),
    ])

    if (bookingsResult.error) throw bookingsResult.error
    if (addressesResult.error) throw addressesResult.error
    if (paymentsResult.error) throw paymentsResult.error

    const rawBookings = bookingsResult.data || []
    const providerIds = [...new Set(rawBookings.map((booking) => booking.provider_id).filter(Boolean))] as string[]

    let providersById = new Map<string, { display_name: string | null; profile_image_url: string | null }>()
    if (providerIds.length > 0) {
      const providersResult = await db
        .from('provider_profiles')
        .select('id, display_name, profile_image_url')
        .in('id', providerIds)

      // A booking remains useful if an older/unverified provider is hidden by
      // RLS, so provider decoration is intentionally optional.
      if (!providersResult.error) {
        providersById = new Map(
          (providersResult.data || []).map((provider) => [provider.id, provider]),
        )
      }
    }

    // Equipment summary — separate, optional lookup (see fetchProEquipment).
    const equipmentById = await fetchProEquipment(providerIds)

    const addressesById = new Map(
      (addressesResult.data || []).map((address) => [address.id, asLegacyAddress(address)]),
    )

    const bookings: CustomerBookingDetails[] = rawBookings.map((row) => {
      const provider = row.provider_id ? providersById.get(row.provider_id) : null
      return {
        ...asLegacyBooking(row),
        address: addressesById.get(row.address_id) || null,
        provider_name: provider?.display_name || null,
        provider_image_url: provider?.profile_image_url || null,
        provider_equipment_line: (() => {
          const e = row.provider_id ? equipmentById.get(row.provider_id) : undefined
          return e ? formatEquipmentLine(e.equipment, e.max_deck_inches, e.has_trailer) : ''
        })(),
      }
    })

    const bookingById = new Map(bookings.map((booking) => [booking.id, booking]))
    const payments: CustomerPaymentDetails[] = (paymentsResult.data || []).map((payment) => {
      const booking = bookingById.get(payment.booking_id)
      return booking
        ? {
            ...payment,
            booking: {
              id: booking.id,
              scheduled_date: booking.scheduled_date,
              service_type: booking.service_type,
              service_frequency: booking.service_frequency,
              yard_size_category: booking.yard_size_category,
              // Payment activity labels a cancelled mow ("Trip fee" / "not
              // charged") from this; it was never passed, so they never showed.
              booking_status: booking.booking_status,
            } as any,
          }
        : payment
    })

    const refunded = payments.reduce(
      (sum, payment) => sum + Number(payment.refunded_amount || 0),
      0,
    )
    const paid = payments
      .filter((payment) => payment.status === 'captured' || payment.status === 'partially_refunded')
      .reduce(
        (sum, payment) => sum + Number(payment.amount || 0) - Number(payment.refunded_amount || 0),
        0,
      )

    return { data: { bookings, payments, totals: { paid, refunded } }, error: null }
  } catch (error) {
    return { data: null, error: error as Error }
  }
}

export async function getCustomerDashboardBookings(
  customerId: string,
): Promise<{ data: CustomerBookingDetails[]; error: Error | null }> {
  const result = await getCustomerDashboardData(customerId)
  return {
    data: result.data?.bookings || [],
    error: result.error,
  }
}