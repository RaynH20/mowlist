// Lightweight error monitoring: writes crashes and failed payments to the
// `client_errors` table (see supabase/migrations/2026-12-21_client_errors.sql).
// No third-party account needed. Never throws — reporting must not break the app.

import { supabase } from './supabase'

const MAX_REPORTS_PER_PAGE = 20
let sent = 0
const seen = new Set<string>()

export async function reportError(
  error: unknown,
  source: string = 'manual',
  context?: Record<string, unknown>
): Promise<void> {
  try {
    if (sent >= MAX_REPORTS_PER_PAGE) return
    const err = error instanceof Error ? error : new Error(String(error))
    const message = (err.message || 'Unknown error').slice(0, 2000)
    const key = `${source}:${message}`
    if (seen.has(key)) return
    seen.add(key)
    sent++

    const { data } = await supabase.auth.getSession()
    await supabase.from('client_errors').insert({
      user_id: data.session?.user?.id ?? null,
      source,
      message,
      stack: err.stack ? err.stack.slice(0, 8000) : null,
      url: window.location.href.slice(0, 1000),
      user_agent: navigator.userAgent.slice(0, 500),
      context: context ?? null,
    })
  } catch {
    // Swallow: monitoring must never cause a second failure.
  }
}

let installed = false

export function installErrorReporting(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (e) => {
    reportError(e.error ?? e.message, 'window')
  })
  window.addEventListener('unhandledrejection', (e) => {
    reportError(e.reason, 'promise')
  })
}
