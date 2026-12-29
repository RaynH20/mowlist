import { Link, useNavigate, useLocation } from 'react-router-dom'
import { Menu, X, LogOut, User } from 'lucide-react'
import { useState, useRef, useEffect } from 'react'
import { useAuth } from '../lib/auth-context'
import Logo from './Logo'
import { supabase } from '../lib/supabase'
import { Avatar, PROFILE_UPDATED_EVENT } from '../lib/avatars'

export default function Header() {
  const { pathname } = useLocation()
  const isForPros = pathname.replace(/\/+$/, '') === '/for-pros'
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [loginDropdownOpen, setLoginDropdownOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const { user, signOut } = useAuth()
  const navigate = useNavigate()

  // The signed-in person's own picture: a pro's profile photo, or a
  // customer's photo / preset icon. Falls back to the plain person icon.
  const [myAvatar, setMyAvatar] = useState<string | null>(null)
  const [myName, setMyName] = useState<string | null>(null)
  useEffect(() => {
    if (!user) { setMyAvatar(null); setMyName(null); return }
    let cancelled = false
    const load = async () => {
      if (user.role === 'provider') {
        const { data } = await supabase
          .from('provider_profiles')
          .select('display_name, profile_image_url')
          .eq('user_id', user.id)
          .maybeSingle()
        if (!cancelled) {
          setMyAvatar((data as any)?.profile_image_url ?? null)
          setMyName((data as any)?.display_name ?? null)
        }
      } else if (user.role !== 'admin') {
        const { data } = await supabase
          .from('customer_profiles')
          .select('first_name, last_name, avatar_url')
          .eq('user_id', user.id)
          .maybeSingle()
        if (!cancelled) {
          setMyAvatar((data as any)?.avatar_url ?? null)
          setMyName([(data as any)?.first_name, (data as any)?.last_name].filter(Boolean).join(' ') || null)
        }
      }
    }
    load()
    window.addEventListener(PROFILE_UPDATED_EVENT, load)
    return () => { cancelled = true; window.removeEventListener(PROFILE_UPDATED_EVENT, load) }
  }, [user])

  // Close dropdown when clicking outside
  useEffect(() => {
    if (!loginDropdownOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setLoginDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [loginDropdownOpen])

  const handleSignOut = async () => {
    await signOut()
    setIsMenuOpen(false)
    navigate('/', { replace: true })
  }

  const getDashboardLink = () => {
    if (!user) return '/login'
    switch (user.role) {
      case 'provider':
        return '/pro'
      case 'admin':
        return '/admin/users'
      default:
        return '/dashboard'
    }
  }

  return (
    <header className="fixed top-0 left-0 right-0 bg-white shadow-sm z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          {/* Logo */}
          <Link to="/" className="flex items-center">
            <Logo className="text-[28px]" pro={isForPros} />
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden lg:flex items-center space-x-6 xl:space-x-8 whitespace-nowrap">
            <Link to="/how-it-works" className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium">
              How It Works
            </Link>
            <Link to="/pricing" className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium">
              Pricing
            </Link>
            <Link to="/service-areas" className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium">
              Service Areas
            </Link>
            <Link to="/for-pros" className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium">
              For Pros
            </Link>
          </nav>

          {/* CTA Buttons */}
          <div className="hidden lg:flex items-center space-x-3 whitespace-nowrap">
            {user ? (
              <>
                <Link
                  to={getDashboardLink()}
                  className="flex items-center gap-2 text-slate-600 hover:text-[#2E7D46] transition-colors p-1"
                  title={user.email || 'Dashboard'}
                  aria-label="Go to dashboard"
                >
                  {myAvatar ? (
                    <Avatar url={myAvatar} name={myName || user.email} tone="light" className="w-9 h-9" textClass="text-xs" emojiClass="text-lg" />
                  ) : (
                    <div className="w-9 h-9 bg-slate-200 rounded-full flex items-center justify-center">
                      <User size={18} className="text-slate-600" />
                    </div>
                  )}
                </Link>
                <button
                  onClick={handleSignOut}
                  className="flex items-center text-slate-600 hover:text-red-500 transition-colors p-1"
                  title="Sign Out"
                  aria-label="Sign out"
                >
                  <LogOut size={20} />
                </button>
              </>
            ) : (
              <>
                <div className="relative" ref={dropdownRef}>
                  <button
                    onClick={() => setLoginDropdownOpen(!loginDropdownOpen)}
                    aria-haspopup="true"
                    aria-expanded={loginDropdownOpen}
                    className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium flex items-center gap-1 px-2 py-1"
                  >
                    Log In
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg" className={`transition-transform ${loginDropdownOpen ? 'rotate-180' : ''}`}>
                      <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                  {loginDropdownOpen && (
                    <div
                      className="absolute right-0 top-full mt-2 w-56 bg-white rounded-lg shadow-lg border border-slate-100 py-2 z-50"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <Link
                        to="/login/customer"
                        onClick={() => setLoginDropdownOpen(false)}
                        className="block px-4 py-2.5 hover:bg-slate-50 transition-colors"
                      >
                        <div className="font-medium text-slate-900 text-sm">I'm a customer</div>
                        <div className="text-xs text-slate-500">Book lawn care for my home</div>
                      </Link>
                      <div className="border-t border-slate-100 my-1" />
                      <Link
                        to="/login/pro"
                        onClick={() => setLoginDropdownOpen(false)}
                        className="block px-4 py-2.5 hover:bg-slate-50 transition-colors"
                      >
                        <div className="font-medium text-slate-900 text-sm">I'm a lawn pro</div>
                        <div className="text-xs text-slate-500">Sign in to my pro dashboard</div>
                      </Link>
                    </div>
                  )}
                </div>
                <Link
                  to="/book"
                  className="bg-[#2E7D46] text-white px-5 py-2.5 rounded-lg font-medium hover:bg-[#1F5135] transition-colors"
                >
                  Book Now
                </Link>
              </>
            )}
          </div>

          {/* Mobile Menu Button */}
          <button
            className="lg:hidden p-2.5 -mr-2"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setIsMenuOpen(!isMenuOpen)}
          >
            {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>

        {/* Mobile Navigation */}
        {isMenuOpen && (
          <div className="lg:hidden py-4 border-t max-h-[calc(100vh-4rem)] overflow-y-auto">
            <nav className="flex flex-col space-y-1">
              <Link
                to="/how-it-works"
                className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium py-2.5"
                onClick={() => setIsMenuOpen(false)}
              >
                How It Works
              </Link>
              <Link
                to="/pricing"
                className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium py-2.5"
                onClick={() => setIsMenuOpen(false)}
              >
                Pricing
              </Link>
              <Link
                to="/service-areas"
                className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium py-2.5"
                onClick={() => setIsMenuOpen(false)}
              >
                Service Areas
              </Link>
              <Link
                to="/for-pros"
                className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium py-2.5"
                onClick={() => setIsMenuOpen(false)}
              >
                For Pros
              </Link>
              <div className="flex flex-col space-y-3 pt-4 border-t">
                {user ? (
                  <>
                    <Link
                      to={getDashboardLink()}
                      className="flex items-center gap-2 text-slate-600 hover:text-[#2E7D46] transition-colors font-medium py-2.5"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      {myAvatar ? (
                        <Avatar url={myAvatar} name={myName || user.email} tone="light" className="w-7 h-7" textClass="text-[10px]" emojiClass="text-base" />
                      ) : (
                        <User size={18} />
                      )}
                      Dashboard
                    </Link>
                    <button
                      onClick={handleSignOut}
                      className="flex items-center gap-2 text-slate-600 hover:text-red-500 transition-colors font-medium py-2.5"
                    >
                      <LogOut size={18} />
                      Sign Out
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col space-y-1">
                      <Link
                        to="/login/customer"
                        className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium text-center py-2"
                        onClick={() => setIsMenuOpen(false)}
                      >
                        Log In (Customer)
                      </Link>
                      <Link
                        to="/login/pro"
                        className="text-slate-600 hover:text-[#2E7D46] transition-colors font-medium text-center py-2"
                        onClick={() => setIsMenuOpen(false)}
                      >
                        Log In (Lawn Pro)
                      </Link>
                    </div>
                    <Link
                      to="/book"
                      className="bg-[#2E7D46] text-white px-5 py-2.5 rounded-lg font-medium hover:bg-[#1F5135] transition-colors text-center"
                      onClick={() => setIsMenuOpen(false)}
                    >
                      Book Now
                    </Link>
                  </>
                )}
              </div>
            </nav>
          </div>
        )}
      </div>
    </header>
  )
}
