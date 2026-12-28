import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Lock, Eye, EyeOff, Shield, AlertCircle, CheckCircle } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../lib/auth-context'
import Logo from '../components/Logo'

const RECOVERY_IN_PROGRESS_KEY = 'mowlist-password-recovery'

type TokenState = 'checking' | 'valid' | 'invalid'

export default function ResetPasswordPage() {
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [tokenState, setTokenState] = useState<TokenState>('checking')
  const [tokenError, setTokenError] = useState<string | null>(null)
  const navigate = useNavigate()
  const { user } = useAuth()
  const recoveryStarted = useRef(false)

  useEffect(() => {
    if (recoveryStarted.current) return
    recoveryStarted.current = true

    const query = new URLSearchParams(window.location.search)
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    const type = query.get('type') || hash.get('type')
    const accessToken = hash.get('access_token')
    const refreshToken = hash.get('refresh_token')
    const code = query.get('code')
    const tokenHash = query.get('token_hash')
    const callbackError = query.get('error_description') || hash.get('error_description')
    let storedError: string | null = null
    try {
      storedError = sessionStorage.getItem('mowlist-recovery-error')
      sessionStorage.removeItem('mowlist-recovery-error')
    } catch {
      storedError = null
    }
    const callbackErrorCode = query.get('error_code') || hash.get('error_code') || storedError
    const hasIncomingRecovery =
      Boolean(callbackError || callbackErrorCode) ||
      type === 'recovery' ||
      Boolean(accessToken) ||
      (window.location.pathname === '/auth/callback' && Boolean(code || tokenHash))
    const recoveryWasStarted = sessionStorage.getItem(RECOVERY_IN_PROGRESS_KEY) === 'true'

    if (hasIncomingRecovery) {
      sessionStorage.setItem(RECOVERY_IN_PROGRESS_KEY, 'true')
    }

    const cleanRecoveryUrl = () => {
      window.history.replaceState(window.history.state, '', '/reset-password')
    }

    // Subscribe before reading the session so we cannot miss Supabase's async
    // PASSWORD_RECOVERY event while it consumes an implicit hash callback.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) {
        sessionStorage.setItem(RECOVERY_IN_PROGRESS_KEY, 'true')
        cleanRecoveryUrl()
        setTokenError(null)
        setTokenState('valid')
      }
    })

    const establishRecoverySession = async () => {
      if (!hasIncomingRecovery && !recoveryWasStarted) {
        setTokenState('invalid')
        return
      }

      try {
        if (callbackError || callbackErrorCode) {
          // Supabase sends people back here with #error_code=otp_expired when the
          // link was already used, replaced by a newer email, or is over an hour old.
          throw new Error(
            callbackErrorCode === 'otp_expired'
              ? 'This link was already used, or a newer reset email replaced it, or it is more than an hour old. Request a new link and use the newest email.'
              : callbackError || 'This password reset link did not work. Please request a new one.',
          )
        }

        if (accessToken || refreshToken) {
          if (!accessToken || !refreshToken) {
            throw new Error('The password reset link is incomplete. Please request a new one.')
          }

          const { error: sessionError } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          })
          if (sessionError) throw sessionError
        } else if (tokenHash) {
          const { error: verifyError } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: 'recovery',
          })
          if (verifyError) throw verifyError
        } else if (code) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
          if (exchangeError) {
            // detectSessionInUrl may have exchanged the one-time code already.
            const { data } = await supabase.auth.getSession()
            if (!data.session) throw exchangeError
          }
        }

        const { data: { session }, error: sessionError } = await supabase.auth.getSession()
        if (sessionError) throw sessionError
        if (!session) throw new Error('This password reset link is invalid or has expired.')

        cleanRecoveryUrl()
        setTokenError(null)
        setTokenState('valid')
      } catch (err) {
        sessionStorage.removeItem(RECOVERY_IN_PROGRESS_KEY)
        cleanRecoveryUrl()
        setTokenError(err instanceof Error ? err.message : 'This password reset link is invalid or has expired.')
        setTokenState('invalid')
      }
    }

    establishRecoverySession()

    return () => {
      subscription.unsubscribe()
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }

    setLoading(true)

    try {
      const { error } = await supabase.auth.updateUser({
        password,
      })

      if (error) throw error
      sessionStorage.removeItem(RECOVERY_IN_PROGRESS_KEY)
      setSuccess(true)

      // Redirect after success
      setTimeout(() => {
        if (user?.role === 'provider') {
          navigate('/pro')
        } else {
          navigate('/dashboard')
        }
      }, 2000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password')
    } finally {
      setLoading(false)
    }
  }

  if (success) {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
        <div className="absolute inset-0 opacity-50 pointer-events-none">
          <div className="absolute top-20 left-10 w-64 h-64 bg-green-200 rounded-full blur-3xl opacity-20"></div>
          <div className="absolute bottom-20 right-10 w-96 h-96 bg-blue-200 rounded-full blur-3xl opacity-20"></div>
        </div>

        <div className="max-w-md mx-auto px-4 sm:px-6 lg:px-8 relative">
          <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
            <div className="text-center">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle className="text-[#2E7D46]" size={32} />
              </div>
              <h1 className="text-2xl font-bold text-slate-900 mb-2">Password Reset!</h1>
              <p className="text-slate-600 mb-6">
                Your password has been successfully reset. Redirecting you to your dashboard...
              </p>
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-2 text-[#2E7D46] hover:underline"
              >
                Go to Dashboard Now
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (tokenState === 'checking') {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen flex items-center justify-center">
        <div className="text-center" role="status" aria-live="polite">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[#2E7D46] mx-auto mb-4"></div>
          <p className="text-slate-600">Verifying your secure reset link...</p>
        </div>
      </div>
    )
  }

  if (tokenState === 'invalid') {
    return (
      <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
        <div className="absolute inset-0 opacity-50 pointer-events-none">
          <div className="absolute top-20 left-10 w-64 h-64 bg-red-200 rounded-full blur-3xl opacity-20"></div>
        </div>

        <div className="max-w-md mx-auto px-4 sm:px-6 lg:px-8 relative">
          <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
            <div className="text-center">
              <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <AlertCircle className="text-red-500" size={32} />
              </div>
              <h1 className="text-2xl font-bold text-slate-900 mb-2">Invalid Link</h1>
              <p className="text-slate-600 mb-6">
                {tokenError || 'This password reset link is invalid or has expired. Please request a new one.'}
              </p>
              <Link
                to="/forgot-password"
                className="inline-flex items-center gap-2 bg-[#2E7D46] text-white px-6 py-2.5 rounded-lg font-medium hover:bg-[#1F5135] transition-colors"
              >
                Request New Link
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="pt-24 pb-16 bg-slate-50 min-h-screen">
      {/* Background Pattern */}
      <div className="absolute inset-0 opacity-50 pointer-events-none">
        <div className="absolute top-20 left-10 w-64 h-64 bg-green-200 rounded-full blur-3xl opacity-20"></div>
        <div className="absolute bottom-20 right-10 w-96 h-96 bg-blue-200 rounded-full blur-3xl opacity-20"></div>
      </div>

      <div className="max-w-md mx-auto px-4 sm:px-6 lg:px-8 relative">
        <div className="bg-white rounded-2xl shadow-lg p-8 border border-slate-100">
          <div className="text-center mb-8">
            <Link to="/" className="inline-flex items-center">
              <Logo className="text-[32px]" />
            </Link>
            <h1 className="text-2xl font-bold text-slate-900 mt-6 mb-2">Create New Password</h1>
            <p className="text-slate-600">Enter a new password for your account</p>
          </div>

          {error && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3">
              <AlertCircle className="text-red-500 flex-shrink-0 mt-0.5" size={20} />
              <p className="text-sm text-red-700">{error}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">New Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400" size={20} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  name="new-password"
                  autoComplete="new-password"
                  placeholder="Enter new password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-12 py-3.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent bg-slate-50 focus:bg-white transition-colors"
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">Confirm Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400" size={20} />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  name="confirm-password"
                  autoComplete="new-password"
                  placeholder="Confirm new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full pl-10 pr-12 py-3.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-[#2E7D46] focus:border-transparent bg-slate-50 focus:bg-white transition-colors"
                  required
                  minLength={8}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 transform -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#2E7D46] text-white py-3.5 rounded-lg font-semibold hover:bg-[#1F5135] transition-colors shadow-md hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              {loading ? (
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
              ) : (
                'Reset Password'
              )}
            </button>
          </form>

          {/* Trust Badge */}
          <div className="mt-6 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Shield className="text-[#2E7D46]" size={16} />
            <span>Your password is encrypted</span>
          </div>
        </div>
      </div>
    </div>
  )
}
