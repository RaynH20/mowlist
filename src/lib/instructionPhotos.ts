// Optional customer photos added at booking step 4 ("hidden sprinkler head
// here"). Private storage bucket 'booking-instructions' (migration 39):
//   booking-instructions/<booking id>/<random>.jpg
// Readable only by the customer, the assigned pro (and the pro on later
// visits of the same plan) and admins — always through short-lived signed URLs.
import { supabase } from './supabase'

export const INSTRUCTION_PHOTO_BUCKET = 'booking-instructions'
export const MAX_INSTRUCTION_PHOTOS = 3
const MAX_SIDE = 1600

/** Shrink a phone photo to ≤1600px on the long side, as a JPEG (~200–500 KB). */
export async function resizeToJpeg(file: File, maxSide = MAX_SIDE, quality = 0.82): Promise<Blob> {
  let source: CanvasImageSource
  let w: number
  let h: number
  let cleanup = () => {}
  try {
    // Respects the photo's EXIF rotation in modern browsers.
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions)
    source = bmp; w = bmp.width; h = bmp.height
    cleanup = () => bmp.close()
  } catch {
    const url = URL.createObjectURL(file)
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error("That photo couldn't be opened. Try a JPG or PNG."))
      i.src = url
    }).finally(() => URL.revokeObjectURL(url))
    source = img; w = img.naturalWidth; h = img.naturalHeight
  }
  const scale = Math.min(1, maxSide / Math.max(w, h))
  const cw = Math.max(1, Math.round(w * scale))
  const ch = Math.max(1, Math.round(h * scale))
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error("That photo couldn't be opened.")
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, cw, ch)
  ctx.drawImage(source, 0, 0, cw, ch)
  cleanup()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob) throw new Error("That photo couldn't be opened.")
  return blob
}

function randomName(): string {
  const c = (globalThis.crypto as Crypto | undefined)
  const id = c?.randomUUID ? c.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${id}.jpg`
}

/** Upload after the booking row exists. Returns how many made it. Never throws. */
export async function uploadInstructionPhotos(bookingId: string, photos: Blob[]): Promise<{ uploaded: number; error: any }> {
  let uploaded = 0
  let lastError: any = null
  for (const blob of photos.slice(0, MAX_INSTRUCTION_PHOTOS)) {
    const { error } = await supabase.storage
      .from(INSTRUCTION_PHOTO_BUCKET)
      .upload(`${bookingId}/${randomName()}`, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' })
    if (error) lastError = error
    else uploaded++
  }
  return { uploaded, error: lastError }
}

/**
 * Signed URLs (1 hour) for a booking's instruction photos. For a weekly /
 * every-2-weeks visit, the photos live on the plan's first booking.
 */
export async function getInstructionPhotoUrls(bookingId: string): Promise<string[]> {
  const folders = [bookingId]
  try {
    const { data } = await supabase.rpc('get_instruction_photo_folder', { p_booking_id: bookingId })
    if (typeof data === 'string' && data && data !== bookingId) folders.push(data)
  } catch { /* migration 39 not run yet */ }

  const urls: string[] = []
  for (const folder of folders) {
    const { data: files, error } = await supabase.storage.from(INSTRUCTION_PHOTO_BUCKET).list(folder, { limit: 10 })
    if (error || !files?.length) continue
    const paths = files.filter((f) => f.name && !f.name.startsWith('.')).map((f) => `${folder}/${f.name}`)
    if (!paths.length) continue
    const { data: signed } = await supabase.storage.from(INSTRUCTION_PHOTO_BUCKET).createSignedUrls(paths, 3600)
    for (const s of signed || []) if (s.signedUrl) urls.push(s.signedUrl)
    if (urls.length) break // the visit's own photos win; otherwise the plan's
  }
  return urls.slice(0, MAX_INSTRUCTION_PHOTOS)
}
