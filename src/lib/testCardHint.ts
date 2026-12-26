// The "Test card: 4242…" helper on the payment screens.
// Shown only while Stripe is in test mode AND either:
//   • running locally (npm run dev), or
//   • VITE_SHOW_TEST_CARD_HINT is "true" for that build (e.g. set it for
//     Vercel's Preview environment only, never Production).
// So mowlist.com never shows it, even while Stripe is still in test mode.
export const SHOW_TEST_CARD_HINT: boolean =
  String(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY || '').startsWith('pk_test_') &&
  (import.meta.env.DEV === true || String(import.meta.env.VITE_SHOW_TEST_CARD_HINT || '') === 'true')
