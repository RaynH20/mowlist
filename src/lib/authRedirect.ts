// Helpers for "send me back where I was" after customer signup / login.
//
// Pages that require an account navigate to /signup/customer or
// /login/customer with router state `{ from: '/book?zip=78701' }`.
// After a successful auth, those pages return the customer to `from`
// (including its query string) instead of the dashboard.

export interface AuthRedirectState {
  from?: string
}

/**
 * Return `from` only if it is a same-site path ("/book?x=1"). Rejects
 * protocol-relative ("//evil.com") and absolute URLs so the redirect can't
 * be used to bounce customers to another site.
 */
export function getSafeRedirect(from: unknown): string | null {
  if (typeof from !== 'string') return null
  if (!from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\')) return null
  return from
}

/** Read a safe `from` path out of react-router location state. */
export function getRedirectFromState(state: unknown): string | null {
  if (!state || typeof state !== 'object') return null
  return getSafeRedirect((state as AuthRedirectState).from)
}
