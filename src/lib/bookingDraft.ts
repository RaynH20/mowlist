// Saves an in-progress /book quote in sessionStorage so a visitor's choices
// (ZIP, yard size, frequency, add-ons, date, etc.) survive the trip through
// signup/login and come back when they return to /book.
//
// sessionStorage is per-tab and is cleared when the tab closes, so nothing
// lingers on a shared computer after the visitor leaves.

import { EMPTY_ENTRY_FORM, type EntryForm } from './entryDetails'

const DRAFT_KEY = 'mowlist.bookDraft.v1'
// Ignore drafts older than this (a stale half-finished quote from yesterday
// shouldn't silently reappear).
const MAX_AGE_MS = 24 * 60 * 60 * 1000

export interface BookingDraft {
  zipCode: string
  lawnSize: string
  frequency: string
  addonIds: string[]
  date: string
  time: string
  address: string
  city: string
  state: string
  specialInstructions: string
  instructionTags: string[]
  /** Fence gate answer: '' (not answered), 'none', 'yes' (width not picked yet), or a width id */
  gateAccess: string
  steepSlope: boolean
  /** Follow-up answers for the entry tags (gate access, pets, "where?" notes) */
  entryForm: EntryForm
  /** Parts of the yard to mow (front/back/side) */
  yardAreas?: string[]
  step: number
  savedAt: number
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function readEntryForm(v: unknown): EntryForm {
  if (!v || typeof v !== 'object') return { ...EMPTY_ENTRY_FORM }
  const o = v as Record<string, unknown>
  const str = (x: unknown) => (typeof x === 'string' ? x : '')
  const gateHow = str(o.gateHow)
  const pets = str(o.pets)
  return {
    gateHow: (['unlocked', 'code', 'home', 'call'].includes(gateHow) ? gateHow : '') as EntryForm['gateHow'],
    gateCode: str(o.gateCode).slice(0, 40),
    pets: (['inside', 'yard_dog', 'yard_other'].includes(pets) ? pets : '') as EntryForm['pets'],
    waterWhere: str(o.waterWhere),
    fragileWhere: str(o.fragileWhere),
    obstaclesWhere: str(o.obstaclesWhere),
  }
}

export function loadBookingDraft(): BookingDraft | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const d = JSON.parse(raw) as Partial<BookingDraft>
    if (!d || typeof d !== 'object') return null
    if (typeof d.savedAt !== 'number' || Date.now() - d.savedAt > MAX_AGE_MS) {
      window.sessionStorage.removeItem(DRAFT_KEY)
      return null
    }
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    return {
      zipCode: str(d.zipCode),
      lawnSize: str(d.lawnSize),
      frequency: str(d.frequency),
      addonIds: isStringArray(d.addonIds) ? d.addonIds : [],
      date: str(d.date),
      time: str(d.time),
      address: str(d.address),
      city: str(d.city),
      state: str(d.state),
      specialInstructions: str(d.specialInstructions),
      instructionTags: isStringArray(d.instructionTags) ? d.instructionTags : [],
      gateAccess: str(d.gateAccess),
      steepSlope: d.steepSlope === true,
      entryForm: readEntryForm(d.entryForm),
      yardAreas: isStringArray(d.yardAreas) ? d.yardAreas : undefined,
      step: typeof d.step === 'number' && d.step >= 1 ? Math.floor(d.step) : 1,
      savedAt: d.savedAt,
    }
  } catch {
    return null
  }
}

export function saveBookingDraft(draft: Omit<BookingDraft, 'savedAt'>): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }))
  } catch {
    // Storage full or disabled (e.g. some private-browsing modes) — the quote
    // still works, it just won't survive the signup round-trip.
  }
}

export function clearBookingDraft(): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    // ignore
  }
}
