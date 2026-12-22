// Weekly / every-2-weeks plans and "who mows" choices (migration 33).
import { supabase } from './supabase'

export type ProPreference = 'keep' | 'best_rated' | 'fastest'
export type ProChoice = 'keep' | 'skip_next' | 'block' | 'unblock'

export const PRO_PREFERENCES: { id: ProPreference; label: string; description: string }[] = [
  {
    id: 'keep',
    label: 'Keep my pro',
    description: 'The same pro every visit. If they can’t make it, a nearby pro fills in.',
  },
  {
    id: 'best_rated',
    label: 'Best rated',
    description: 'Top-rated pros (4.8★ and up) get first pick. If none are free, any nearby pro.',
  },
  {
    id: 'fastest',
    label: 'Fastest available',
    description: 'Whoever is nearby and free.',
  },
]

export interface ServicePlan {
  id: string
  customer_id: string
  address_id: string
  frequency: 'weekly' | 'biweekly'
  yard_size_category: string
  pro_preference: ProPreference
  preferred_provider_id: string | null
  next_visit_date: string
  status: 'active' | 'cancelled'
  recurring_addons: any[]
}

export function isMissingPlansSchema(error: any): boolean {
  const msg = `${error?.message || ''} ${error?.code || ''}`
  return /service_plans|create_service_plan|set_pro_choice|PGRST202|42P01|42883/i.test(msg)
}

export async function createServicePlan(bookingId: string, preference: ProPreference) {
  const { data, error } = await supabase.rpc('create_service_plan', {
    p_booking_id: bookingId,
    p_preference: preference,
  })
  return { planId: (data as string) ?? null, error }
}

export async function getMyPlans(): Promise<{ data: ServicePlan[]; error: any }> {
  const { data, error } = await supabase
    .from('service_plans')
    .select('*')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
  return { data: (data as ServicePlan[]) || [], error }
}

export async function setPlanPreference(planId: string, preference: ProPreference) {
  const { error } = await supabase.rpc('set_plan_preference', { p_plan_id: planId, p_preference: preference })
  return { error }
}

export async function cancelServicePlan(planId: string) {
  const { error } = await supabase.rpc('cancel_service_plan', { p_plan_id: planId })
  return { error }
}

export async function setProChoice(providerId: string, action: ProChoice) {
  const { error } = await supabase.rpc('set_pro_choice', { p_provider_id: providerId, p_action: action })
  return { error }
}

/** This customer's skip / block marks, keyed by provider id. */
export async function getMyProChoices(): Promise<Record<string, 'skip_next' | 'blocked'>> {
  const { data } = await supabase.from('customer_pro_prefs').select('provider_id, kind')
  const out: Record<string, 'skip_next' | 'blocked'> = {}
  for (const row of (data as any[]) || []) {
    if (row.kind === 'blocked' || !out[row.provider_id]) out[row.provider_id] = row.kind
  }
  return out
}

/** Pro: "Can't make this one" — hand an upcoming job back to matching. */
export async function releaseVisit(bookingId: string) {
  const { data, error } = await supabase.rpc('pro_release_visit', { p_booking_id: bookingId })
  return { status: (data as string) ?? null, error }
}

export function frequencyLabel(f: string): string {
  return f === 'weekly' ? 'Every week' : f === 'biweekly' ? 'Every 2 weeks' : 'One time'
}
