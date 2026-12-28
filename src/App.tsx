import type { ReactNode } from 'react'
import { RouteMeta } from './lib/seo'
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth-context'
import { getRedirectFromState } from './lib/authRedirect'
import './App.css'

// Shared Components
import Header from './components/Header'
import Footer from './components/Footer'

// Public Pages
import HomePage from './pages/HomePage'
import HowItWorksPage from './pages/HowItWorksPage'
import BookPage from './pages/BookPage'
import CheckoutPage from './pages/CheckoutPage'
import BookingConfirmationPage from './pages/BookingConfirmationPage'
import LiveJobPage from './pages/LiveJobPage'
import ReferralLandingPage from './pages/ReferralLandingPage'
import ForProsPage from './pages/ForProsPage'
import PricingPage from './pages/PricingPage'
import ServiceAreasPage from './pages/ServiceAreasPage'
import SafetyPage from './pages/SafetyPage'
import FAQPage from './pages/FAQPage'
import HelpWidget from './components/HelpWidget'
import ContactPage from './pages/ContactPage'
import GuaranteePage from './pages/GuaranteePage'
import CityPage from './pages/CityPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import CustomerLoginPage from './pages/CustomerLoginPage'
import ProviderLoginPage from './pages/ProviderLoginPage'
import CustomerSignupPage from './pages/CustomerSignupPage'
import ProviderSignupPage from './pages/ProviderSignupPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import TermsPage from './pages/TermsPage'
import PrivacyPage from './pages/PrivacyPage'
import CancellationPage from './pages/CancellationPage'
import RefundPage from './pages/RefundPage'
import WeatherPage from './pages/WeatherPage'
import DisputePage from './pages/DisputePage'

// Supabase can return password recovery credentials to the configured Site URL
// instead of the exact redirect path (especially when an older email template is
// still in use). Normalize those callbacks before BrowserRouter reads the URL.
// Keep the query/hash intact here so ResetPasswordPage can verify the credentials;
// it removes them from browser history immediately after processing.
function normalizePasswordRecoveryPath() {
  if (typeof window === 'undefined') return

  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const type = query.get('type') || hash.get('type')
  const hasRecoveryCredentials =
    type === 'recovery' ||
    hash.has('access_token') ||
    (query.has('code') && type === 'recovery') ||
    (query.has('token_hash') && type === 'recovery')

  // The Supabase client reads and clears the #access_token hash while the app
  // still shows its loading spinner, before ResetPasswordPage mounts. Remember
  // here, synchronously at startup, that a recovery link was opened (or failed).
  try {
    if (hasRecoveryCredentials) sessionStorage.setItem('mowlist-password-recovery', 'true')
    const errCode = query.get('error_code') || hash.get('error_code')
    const errText = query.get('error_description') || hash.get('error_description')
    const onRecoveryPage =
      window.location.pathname === '/reset-password' || window.location.pathname === '/auth/callback'
    if (onRecoveryPage && (errCode || errText)) {
      sessionStorage.setItem('mowlist-recovery-error', errCode || errText || 'error')
    }
  } catch {
    // sessionStorage unavailable: the page falls back to the URL
  }

  if (
    hasRecoveryCredentials &&
    window.location.pathname !== '/reset-password' &&
    window.location.pathname !== '/auth/callback'
  ) {
    window.history.replaceState(
      window.history.state,
      '',
      `/auth/callback${window.location.search}${window.location.hash}`,
    )
  }
}

normalizePasswordRecoveryPath()

// Customer Dashboard
import DashboardLayout from './layouts/DashboardLayout'
import CustomerDashboard from './pages/dashboard/Dashboard'
import MyServices from './pages/dashboard/MyServices'
import AddCardPage from './pages/AddCardPage'
import PaymentMethods from './pages/dashboard/PaymentMethods'
import AccountSettings from './pages/dashboard/AccountSettings'

// Pro Dashboard
import ProLayout from './layouts/ProLayout'
import ProJobs from './pages/pro/ProJobs'
import ProEarnings from './pages/pro/ProEarnings'
import ProArea from './pages/pro/ProArea'
import ProProfile from './pages/pro/ProProfile'

// Admin Dashboard
import AdminLayout from './layouts/AdminLayout'
import AdminUsers from './pages/admin/AdminUsers'
import AdminPros from './pages/admin/AdminPros'
import AdminBookings from './pages/admin/AdminBookings'
import AdminPayments from './pages/admin/AdminPayments'
import AdminDisputes from './pages/admin/AdminDisputes'
import AdminAnalytics from './pages/admin/AdminAnalytics'

// Protected Route Component
function ProtectedRoute({ children, allowedRoles }: { children: React.ReactNode; allowedRoles?: string[] }) {
  const { user, loading } = useAuth()

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-green-600"></div>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    // Redirect to appropriate dashboard based on role
    if (user.role === 'provider') return <Navigate to="/pro" replace />
    if (user.role === 'admin') return <Navigate to="/admin/users" replace />
    return <Navigate to="/dashboard" replace />
  }

  return <>{children}</>
}

// Route that redirects authenticated users
function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-green-600"></div>
      </div>
    )
  }

  if (user) {
    // Redirect to appropriate dashboard based on role
    if (user.role === 'provider') return <Navigate to="/pro" replace />
    if (user.role === 'admin') return <Navigate to="/admin/users" replace />
    // Customers who were sent here mid-booking go back to where they were
    // (e.g. /book?zip=...) rather than the dashboard.
    return <Navigate to={getRedirectFromState(location.state) || '/dashboard'} replace />
  }

  return <>{children}</>
}

// Pages built ahead of time (scripts/prerender.mjs) set this flag so the
// public page shows right away instead of a spinner while sign-in loads.
const PRERENDERED = typeof window !== 'undefined' && (window as unknown as { __ML_PRERENDERED?: boolean }).__ML_PRERENDERED === true

type RouterLike = (props: { children: ReactNode }) => JSX.Element

function AppRoutes({ RouterComponent = Router as unknown as RouterLike, prerender = false }: { RouterComponent?: RouterLike; prerender?: boolean }) {
  const { user, loading } = useAuth()

  if (loading && !prerender && !PRERENDERED) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-green-600"></div>
      </div>
    )
  }

  return (
    <RouterComponent>
      <RouteMeta />
      <div className="min-h-screen flex flex-col bg-slate-50">
        <Routes>
          {/* Public Pages */}
          <Route path="/" element={<><Header /><HomePage /><Footer /></>} />
          <Route path="/how-it-works" element={<><Header /><HowItWorksPage /><Footer /></>} />
          <Route path="/book" element={<><Header /><BookPage /><Footer /></>} />
          <Route path="/checkout" element={<><Header /><CheckoutPage /><Footer /></>} />
          <Route path="/r/:code" element={<><Header /><ReferralLandingPage /><Footer /></>} />
          {/* One live screen per job for the customer. Old links still work. */}
          <Route path="/job/:bookingId" element={<ProtectedRoute allowedRoles={['customer']}><Header /><LiveJobPage /></ProtectedRoute>} />
          <Route path="/booking-pending/:bookingId" element={<RedirectToJob />} />
          <Route path="/booking-confirmation" element={<><Header /><BookingConfirmationPage /><Footer /></>} />
          <Route path="/for-pros" element={<><Header /><ForProsPage /><Footer /></>} />
          <Route path="/pricing" element={<><Header /><PricingPage /><Footer /></>} />
          <Route path="/service-areas" element={<><Header /><ServiceAreasPage /><Footer /></>} />
          <Route path="/safety" element={<><Header /><SafetyPage /><Footer /></>} />
          <Route path="/faq" element={<><Header /><FAQPage /><Footer /></>} />
          <Route path="/contact" element={<><Header /><ContactPage /><Footer /></>} />
          <Route path="/guarantee" element={<><Header /><GuaranteePage /><Footer /></>} />
          <Route path="/lawn-mowing/:citySlug" element={<><Header /><CityPage /><Footer /></>} />
          <Route path="/login" element={<><Header /><PublicOnlyRoute><LoginPage /></PublicOnlyRoute><Footer /></>} />
          {/* Login pages deliberately NOT wrapped in PublicOnlyRoute — a signed-in
              user (e.g. a pro) visiting /login/customer should be able to see
              the form and get the "wrong role" error if they try to sign in
              with their pro credentials on the customer login page. */}
          <Route path="/login/customer" element={<><Header /><CustomerLoginPage /><Footer /></>} />
          <Route path="/login/pro" element={<><Header /><ProviderLoginPage /><Footer /></>} />
          <Route path="/signup" element={<><Header /><PublicOnlyRoute><SignupPage /></PublicOnlyRoute><Footer /></>} />
          <Route path="/signup/customer" element={<><Header /><PublicOnlyRoute><CustomerSignupPage /></PublicOnlyRoute><Footer /></>} />
          <Route path="/signup/pro" element={<><Header /><PublicOnlyRoute><ProviderSignupPage /></PublicOnlyRoute><Footer /></>} />
          <Route path="/forgot-password" element={<><Header /><ForgotPasswordPage /><Footer /></>} />
          <Route path="/reset-password" element={<><Header /><ResetPasswordPage /><Footer /></>} />
          <Route path="/auth/callback" element={<><Header /><ResetPasswordPage /><Footer /></>} />

          {/* Policy Pages */}
          <Route path="/terms" element={<><Header /><TermsPage /><Footer /></>} />
          <Route path="/privacy" element={<><Header /><PrivacyPage /><Footer /></>} />
          <Route path="/cancellation" element={<><Header /><CancellationPage /><Footer /></>} />
          <Route path="/refund" element={<><Header /><RefundPage /><Footer /></>} />
          <Route path="/weather" element={<><Header /><WeatherPage /><Footer /></>} />
          <Route path="/dispute" element={<><Header /><DisputePage /><Footer /></>} />

          {/* Customer Dashboard */}
          <Route path="/dashboard" element={<ProtectedRoute allowedRoles={['customer']}><DashboardLayout /></ProtectedRoute>}>
            <Route index element={<CustomerDashboard />} />
            <Route path="services" element={<MyServices />} />
            <Route path="track" element={<TrackRedirect />} />
            <Route path="payment" element={<PaymentMethods />} />
            <Route path="payment/add" element={<AddCardPage />} />
            <Route path="settings" element={<AccountSettings />} />
          </Route>

          {/* Pro Dashboard */}
          <Route path="/pro" element={<ProtectedRoute allowedRoles={['provider']}><ProLayout /></ProtectedRoute>}>
            {/* Today · Find Jobs · My Jobs · Earnings */}
            <Route index element={<ProJobs view="today" />} />
            <Route path="available" element={<ProJobs view="find" />} />
            <Route path="jobs" element={<ProJobs view="mine" />} />
            <Route path="schedule" element={<Navigate to="/pro/jobs" replace />} />
            <Route path="earnings" element={<ProEarnings />} />
            <Route path="area" element={<ProArea />} />
            <Route path="profile" element={<ProProfile />} />
          </Route>

          {/* Admin Dashboard */}
          <Route path="/admin" element={<ProtectedRoute allowedRoles={['admin']}><AdminLayout /></ProtectedRoute>}>
            <Route path="users" element={<AdminUsers />} />
            <Route path="pros" element={<AdminPros />} />
            <Route path="bookings" element={<AdminBookings />} />
            <Route path="payments" element={<AdminPayments />} />
            <Route path="disputes" element={<AdminDisputes />} />
            <Route path="analytics" element={<AdminAnalytics />} />
          </Route>
          {/* Any unknown address: show a real page instead of a blank screen */}
          <Route path="*" element={<><Header /><div className="pt-32 pb-24 text-center px-4"><h1 className="text-3xl font-bold text-slate-900 mb-3">Page not found</h1><p className="text-slate-600 mb-6">That link doesn't go anywhere.</p><a href="/" className="inline-block bg-[#2E7D46] text-white px-6 py-3 rounded-lg font-semibold">Go to the home page</a></div><Footer /></>} />
        </Routes>
      </div>
      {!prerender && <HelpWidget />}
    </RouterComponent>
  )
}

function App({ RouterComponent, prerender }: { RouterComponent?: RouterLike; prerender?: boolean } = {}) {
  return (
    <AuthProvider>
      <AppRoutes RouterComponent={RouterComponent} prerender={prerender} />
    </AuthProvider>
  )
}

export default App

function RedirectToJob() {
  const { bookingId } = useParams()
  return <Navigate to={`/job/${bookingId}`} replace />
}

// /dashboard/track?booking=X → that job's live screen; plain /track → My Mows.
function TrackRedirect() {
  const [params] = useSearchParams()
  const id = params.get('booking')
  return <Navigate to={id ? `/job/${id}` : '/dashboard/services'} replace />
}
