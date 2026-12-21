# MowList Production Launch Checklist

## Go-live order (updated 2026-12-21, branch fix/launch-blockers)

Do these in order. Steps 1–4 are safe to do in test mode first.

1. **Run the migration** `supabase/migrations/2026-12-21_client_errors.sql`
   in Supabase → SQL Editor. Errors will then show up in
   Table Editor → `client_errors`.
2. **Set the webhook secret (test mode first).** Stripe → Developers →
   Webhooks → your endpoint → "Signing secret" → copy it into
   Supabase → Edge Functions → Secrets as `STRIPE_WEBHOOK_SECRET`.
   ⚠️ After this branch deploys, the webhook REJECTS every event until this
   secret is set — that is on purpose.
   Make sure the endpoint sends `payment_intent.amount_capturable_updated`.
3. **Redeploy two edge functions:** `create-payment-intent` and
   `stripe-webhook`.
4. **Merge the branch to main** so Vercel deploys the checkout changes.
5. **Test in test mode:** book a job as a customer, accept as the pro,
   pay with 4242 4242 4242 4242, approve the job. Confirm in Stripe you see
   the authorization, then the capture, then the transfer to the pro.
6. **Switch to live mode** (only after step 5 passes):
   - Stripe → toggle off "Test mode" → Developers → API keys.
   - Vercel env `VITE_STRIPE_PUBLISHABLE_KEY` → the `pk_live_…` key, redeploy.
   - Supabase secret `STRIPE_SECRET_KEY` → the `sk_live_…` key.
   - Create the webhook endpoint again in LIVE mode (same URL, same events)
     and put its new signing secret in `STRIPE_WEBHOOK_SECRET`.
   - Pros must redo Stripe Connect onboarding in live mode.
7. **Real-money test:** one small real booking with your own card, approve
   it, then refund it from Stripe.

## What changed on fix/launch-blockers

- Payment amount now comes from the booking in the database, not the browser.
- The paying user comes from the login session, not the browser.
- You can only pay for a booking that exists, is yours, and a pro accepted.
- No double holds on the same booking.
- Checkout without a booking redirects to /book (this removed the old
  "pay first, create booking after" path and its $2.99 fee).
- Webhook refuses unsigned events.
- Browser crashes and failed payments are logged to `client_errors`.

---

## Pre-launch (do these BEFORE going live)

### 1. Stripe Webhook (5 min)
- Go to https://dashboard.stripe.com/test/webhooks (or live when ready)
- Click "Add endpoint"
- URL: `https://tnqcmfqnzuuvdrgpqpwv.supabase.co/functions/v1/stripe-webhook`
- Events to send:
  - `payment_intent.succeeded`
  - `payment_intent.payment_failed`
  - `charge.refunded`
  - `account.updated` (for Connect)
  - `customer.subscription.*` (for pro subscriptions)
- Copy the signing secret and add as `STRIPE_WEBHOOK_SECRET` in Supabase Edge Function secrets
- Test by clicking "Send test event" in the Stripe dashboard

### 2. Database Migrations (5 min)
Run these SQL files in Supabase SQL Editor (in order):
1. `supabase/migrations/2026-07-28_save_payment_methods.sql` — adds stripe_customer_id, payments table, webhook_events table
2. (Previous RLS fixes from earlier sessions)

### 3. Edge Function Deployment (10 min)
Deploy these functions via Supabase Dashboard → Edge Functions:
- `create-payment-intent` (UPDATED — gets/creates Stripe Customer, supports Connect)
- `list-payment-methods` (NEW)
- `delete-payment-method` (NEW)
- `create-connect-account` (NEW)
- `stripe-webhook` (NEW)

For each:
1. Create a new function with the function name
2. Paste the code from `supabase/functions/<name>/index.ts`
3. Set the secret `STRIPE_SECRET_KEY` (and `SUPABASE_SERVICE_ROLE_KEY` for the webhook)
4. Deploy

### 4. Environment Variables
- Vercel: `VITE_STRIPE_PUBLISHABLE_KEY` (already set ✅)
- Vercel: `VITE_SUPABASE_URL` (already set ✅)
- Vercel: `VITE_SUPABASE_ANON_KEY` (already set ✅)

### 5. Switch to Stripe Live Mode (when ready)
- Create live Stripe keys
- Update Vercel env: `VITE_STRIPE_PUBLISHABLE_KEY` → `pk_live_...`
- Update Supabase Edge Function secret: `STRIPE_SECRET_KEY` → `sk_live_...`
- Update Stripe webhook endpoint to live mode
- Test with real $1 payment and refund

## Optional but recommended

### Rotate Secrets
- Generate new `SUPABASE_SERVICE_ROLE_KEY` in Supabase → Settings → API
- Generate new `SUPABASE_ANON_KEY` (forces all users to re-auth)
- Delete old GitHub PAT

### Re-enable Email Confirmation
- Supabase → Authentication → Providers → Email → toggle "Confirm email" on
- This requires users to click a link in their email to verify
- Update auth-context to handle the "email not confirmed" state

### Update Supabase RLS
The bookings/policies should already be working from previous sessions. Test by:
- Sign in as Jane (customer) → can only see her own bookings ✅
- Sign in as a pro → can see unassigned + their assigned bookings ✅
- Sign in as admin → should see everything (if admin dashboard is built)

## Launch

Once all the above is done:
1. Switch Supabase project to Pro plan ($25/mo) for backup + better performance
2. Switch Stripe to live mode (see #5 above)
3. Test one full booking end-to-end with a real card
4. Add MowList to your phone home screen
5. Start onboarding your first 1-2 pros
6. Take your first real booking 🎉

## Support

- Documentation: This file
- Edge Function logs: Supabase Dashboard → Edge Functions → Logs
- Stripe logs: https://dashboard.stripe.com/logs
- Vercel deploy logs: https://vercel.com/dashboard → MowList → Deployments
- GitHub: https://github.com/RaynH20/mowlist
