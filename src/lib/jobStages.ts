// One color code for every job, on every screen, for customers and pros.
//
//   amber  – finding a pro
//   blue   – scheduled (a pro has it)
//   purple – happening now (on the way, arrived, mowing)
//   orange – needs review (customer's turn)
//   green  – done
//   red    – problem (dispute, card declined)
//   gray   – cancelled
//
// Tailwind only ships classes it can see spelled out, so every class is a
// full literal string here. Use these instead of per-component color maps.

export type JobStage = 'finding' | 'scheduled' | 'happening' | 'review' | 'done' | 'problem' | 'cancelled'

export interface StageStyle {
  label: string
  /** solid dot / progress fill */
  dot: string
  /** light background for banners */
  soft: string
  /** border for banners and cards */
  border: string
  /** 4px left bar on list cards */
  bar: string
  /** text on the soft background */
  text: string
  /** small pill */
  pill: string
  /** big primary button */
  button: string
}

export const STAGE_STYLES: Record<JobStage, StageStyle> = {
  finding: {
    label: 'Finding a pro',
    dot: 'bg-amber-500', soft: 'bg-amber-50', border: 'border-amber-300', bar: 'border-l-amber-500',
    text: 'text-amber-900', pill: 'bg-amber-100 text-amber-800',
    button: 'bg-amber-500 hover:bg-amber-600 text-white',
  },
  scheduled: {
    label: 'Scheduled',
    dot: 'bg-blue-600', soft: 'bg-blue-50', border: 'border-blue-300', bar: 'border-l-blue-600',
    text: 'text-blue-900', pill: 'bg-blue-100 text-blue-800',
    button: 'bg-blue-600 hover:bg-blue-700 text-white',
  },
  happening: {
    label: 'Happening now',
    dot: 'bg-violet-600', soft: 'bg-violet-50', border: 'border-violet-300', bar: 'border-l-violet-600',
    text: 'text-violet-900', pill: 'bg-violet-100 text-violet-800',
    button: 'bg-violet-600 hover:bg-violet-700 text-white',
  },
  review: {
    label: 'Needs review',
    dot: 'bg-orange-500', soft: 'bg-orange-50', border: 'border-orange-300', bar: 'border-l-orange-500',
    text: 'text-orange-900', pill: 'bg-orange-100 text-orange-800',
    button: 'bg-orange-500 hover:bg-orange-600 text-white',
  },
  done: {
    label: 'Done',
    dot: 'bg-green-600', soft: 'bg-green-50', border: 'border-green-300', bar: 'border-l-green-600',
    text: 'text-green-900', pill: 'bg-green-100 text-green-800',
    button: 'bg-green-600 hover:bg-green-700 text-white',
  },
  problem: {
    label: 'Problem',
    dot: 'bg-red-600', soft: 'bg-red-50', border: 'border-red-300', bar: 'border-l-red-600',
    text: 'text-red-900', pill: 'bg-red-100 text-red-800',
    button: 'bg-red-600 hover:bg-red-700 text-white',
  },
  cancelled: {
    label: 'Cancelled',
    dot: 'bg-slate-400', soft: 'bg-slate-50', border: 'border-slate-300', bar: 'border-l-slate-300',
    text: 'text-slate-700', pill: 'bg-slate-100 text-slate-600',
    button: 'bg-slate-600 hover:bg-slate-700 text-white',
  },
}

/** Legend order, for the little color key on list screens. */
export const STAGE_ORDER: JobStage[] = ['finding', 'scheduled', 'happening', 'review', 'done', 'problem']

interface StageInput {
  booking_status: string
  payment_status?: string | null
  plan_id?: string | null
  hold_scheduled?: boolean | null
}

export function jobStage(b: StageInput): JobStage {
  const s = b.booking_status
  if (s === 'cancelled' || s === 'refunded') return 'cancelled'
  if (s === 'disputed') return 'problem'
  if (b.payment_status === 'failed') return 'problem'
  if (['requested', 'pushed_to_radar', 'matching_pending', 'searching_failed'].includes(s)) return 'finding'
  if (['booked', 'provider_assigned'].includes(s)) return 'scheduled'
  if (['on_the_way', 'arrived', 'in_progress', 'mowing'].includes(s)) return 'happening'
  if (s === 'pending_review') return 'review'
  if (s === 'completed') return 'done'
  return 'scheduled'
}

export function stageStyle(b: StageInput): StageStyle {
  return STAGE_STYLES[jobStage(b)]
}

/** The customer's timeline: these five steps, in order. */
export const CUSTOMER_STEPS: { stage: JobStage; label: string }[] = [
  { stage: 'finding', label: 'Booked' },
  { stage: 'scheduled', label: 'Pro set' },
  { stage: 'happening', label: 'Mowing' },
  { stage: 'review', label: 'Review' },
  { stage: 'done', label: 'Done' },
]

/** Short status line for a customer, by exact status. */
export function customerStatusLine(b: StageInput & { provider_name?: string | null }): { title: string; detail: string } {
  // Full name: many pros are businesses ("Go Mow Lawncare"), so no first-name guessing.
  const pro = b.provider_name || 'Your pro'
  if (b.payment_status === 'failed' && !['cancelled', 'completed'].includes(b.booking_status)) {
    return { title: 'Your card didn’t go through', detail: 'Add a working card under Payment. We’ll try again tomorrow.' }
  }
  if (b.hold_scheduled && b.payment_status !== 'authorized' && ['requested', 'pushed_to_radar'].includes(b.booking_status)) {
    return { title: 'Visit set up', detail: 'We’ll hold your card 2 days before and start finding your pro then. You’re only charged after you approve the mow.' }
  }
  switch (b.booking_status) {
    case 'requested':
    case 'pushed_to_radar':
    case 'matching_pending':
      return { title: 'Finding your pro', detail: 'We’re offering your job to nearby pros right now.' }
    case 'searching_failed':
      return { title: 'Posted to local pros', detail: 'The first pro to claim it gets it. We’ll update this page the moment one does.' }
    case 'booked':
    case 'provider_assigned':
      return { title: `${pro} is booked`, detail: 'Nothing for you to do. We’ll update this page when they head over.' }
    case 'on_the_way':
      return { title: `${pro} is on the way`, detail: 'No need to be home. Just make sure the yard is reachable.' }
    case 'arrived':
      return { title: `${pro} has arrived`, detail: 'They’re taking a before photo now.' }
    case 'in_progress':
    case 'mowing':
      return { title: `${pro} is mowing`, detail: 'You’ll get before and after photos when they finish.' }
    case 'pending_review':
      return { title: 'Your turn: check the photos', detail: 'Approve to pay, or report a problem. Auto-approves after 24 hours.' }
    case 'completed':
      return { title: 'All done', detail: 'Paid. Thanks for using MowList.' }
    case 'disputed':
      return { title: 'Problem reported', detail: `${pro} has been asked to fix it. You haven’t been charged.` }
    case 'cancelled':
    case 'refunded':
      if ((b as any).no_pro_found_at) {
        return { title: 'No pro found', detail: 'No pro nearby could take this day, so we released your card hold. You weren’t charged.' }
      }
      return Number((b as any).cancellation_fee || 0) > 0
        ? { title: 'Cancelled', detail: `A $${Number((b as any).cancellation_fee).toFixed(0)} trip fee was charged because ${pro} was already on the way. The rest of the hold was released.` }
        : { title: 'Cancelled', detail: 'You weren’t charged. Any card hold was released.' }
    default:
      return { title: 'Booked', detail: '' }
  }
}

/** A 1–2 word status for list cards and pills. */
export function shortStatusLabel(b: StageInput, viewer: 'customer' | 'pro' = 'customer'): string {
  if (b.payment_status === 'failed' && !['cancelled', 'completed', 'refunded'].includes(b.booking_status)) {
    return viewer === 'customer' ? 'Card issue' : 'Payment issue'
  }
  if (viewer === 'customer' && b.hold_scheduled && b.payment_status !== 'authorized' && ['requested', 'pushed_to_radar'].includes(b.booking_status)) {
    return 'Set up'
  }
  switch (b.booking_status) {
    case 'requested':
    case 'pushed_to_radar':
    case 'matching_pending':
    case 'searching_failed': return viewer === 'customer' ? 'Finding a pro' : 'Open job'
    case 'booked':
    case 'provider_assigned': return 'Scheduled'
    case 'on_the_way': return 'On the way'
    case 'arrived': return 'Arrived'
    case 'in_progress':
    case 'mowing': return 'Mowing'
    case 'pending_review': return viewer === 'customer' ? 'Review now' : 'Awaiting OK'
    case 'completed': return viewer === 'customer' ? 'Done' : 'Paid'
    case 'disputed': return viewer === 'customer' ? 'Problem' : 'Fix needed'
    case 'cancelled':
    case 'refunded': return (b as any).no_pro_found_at ? 'No pro found' : 'Cancelled'
    default: return 'Scheduled'
  }
}
