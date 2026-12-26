import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Briefcase, DollarSign, MapPin, User, LogOut, Home, Menu, X, Scissors, Search } from 'lucide-react'
import { useState, useEffect } from 'react'
import { useAuth } from '../lib/auth-context'
import { supabase } from '../lib/supabase'
import { ProOfferModal } from '../components/pro/ProOfferModal'
import { ProCancellationAlerts } from '../components/pro/ProCancellationAlerts'
import { Toaster } from 'sonner'

export default function ProLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const { signOut, user } = useAuth()
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [profileName, setProfileName] = useState<string | null>(null)
  const [profileAvatar, setProfileAvatar] = useState<string | null>(null)

  // Fetch the pro's display name + avatar for the sidebar.
  useEffect(() => {
    if (!user) return
    let cancelled = false
    supabase
      .from('provider_profiles')
      .select('display_name, profile_image_url')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        if (data) {
          setProfileName(data.display_name || null)
          setProfileAvatar((data as any).profile_image_url ?? null)
        }
      })
    return () => { cancelled = true }
  }, [user])

  const handleSignOut = async () => {
    await signOut()
    setIsMobileMenuOpen(false)
    navigate('/', { replace: true })
  }

  // Main tabs (also the phone's bottom bar), then account pages.
  const mainTabs = [
    { path: '/pro', label: 'Today', icon: Home },
    { path: '/pro/available', label: 'Find Jobs', icon: Search },
    { path: '/pro/jobs', label: 'My Jobs', icon: Briefcase },
    { path: '/pro/earnings', label: 'Earnings', icon: DollarSign },
  ]
  const navItems = [
    ...mainTabs,
    { path: '/pro/profile', label: 'Profile & payouts', icon: User },
    { path: '/pro/area', label: 'Service Area', icon: MapPin },
  ]

  const sidebarContent = (
    <>
      <div className="p-6 border-b border-blue-800">
        <div className="flex items-start justify-between gap-2">
          <Link to="/" className="flex items-center gap-2 text-xl font-bold" onClick={() => setIsMobileMenuOpen(false)}>
            <span className="w-8 h-8 bg-[#22C55E] rounded-lg flex items-center justify-center flex-shrink-0">
              <Scissors className="text-white" size={16} />
            </span>
            <span>
              <span className="text-white">MowList</span>
              <span className="text-[#22C55E]"> Pro</span>
            </span>
          </Link>
          <button
            onClick={handleSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-1.5 text-blue-200 hover:text-white hover:bg-white/10 rounded-md transition-colors flex-shrink-0"
          >
            <LogOut size={16} />
          </button>
        </div>
        {(profileName || profileAvatar) && (
          <div className="flex items-center gap-2 mt-3">
            <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center overflow-hidden flex-shrink-0">
              {profileAvatar ? (
                <img
                  src={profileAvatar}
                  alt={profileName || ''}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-white font-semibold text-sm">
                  {(profileName || '?').split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            {profileName && (
              <p className="text-sm text-white font-medium truncate">{profileName}</p>
            )}
          </div>
        )}
      </div>
      <nav className="px-4 py-4 flex-1 overflow-y-auto">
        {navItems.map((item) => (
          <Link
            key={item.path}
            to={item.path}
            onClick={() => setIsMobileMenuOpen(false)}
            className={`flex items-center gap-3 px-4 py-3 rounded-lg mb-1 transition-colors ${
              location.pathname === item.path
                ? 'bg-white/10 text-white font-medium'
                : 'text-blue-200 hover:bg-white/5'
            }`}
          >
            <item.icon size={20} />
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="p-4 border-t border-blue-800">
        <button
          onClick={handleSignOut}
          className="w-full flex items-center gap-3 px-4 py-3 text-blue-200 hover:bg-white/5 rounded-lg transition-colors text-left"
        >
          <LogOut size={20} />
          Log Out
        </button>
      </div>
    </>
  )

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Mobile top bar: logo + menu button. A bar (not a floating button) so
          the button never covers banners, prices or job buttons. */}
      <div className="md:hidden sticky top-0 z-40 bg-white border-b border-slate-200 h-14 px-4 flex items-center justify-between">
        <Link to="/pro" className="flex items-center gap-2 font-bold" onClick={() => setIsMobileMenuOpen(false)}>
          <span className="w-7 h-7 bg-[#22C55E] rounded-lg flex items-center justify-center flex-shrink-0">
            <Scissors className="text-white" size={14} />
          </span>
          <span className="text-slate-900">MowList<span className="text-[#22C55E]"> Pro</span></span>
        </Link>
        <button
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="-mr-2 p-2.5 rounded-lg text-slate-700"
          aria-label={isMobileMenuOpen ? 'Close menu' : 'Open menu (profile, payouts, service area)'}
        >
          {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
      </div>

      {/* Mobile sidebar overlay */}
      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-x-0 top-14 bottom-0 bg-black/50 z-30"
          onClick={() => setIsMobileMenuOpen(false)}
        >
          <aside
            className="w-64 max-w-[85vw] bg-[#1E40AF] text-white h-full relative flex flex-col overflow-y-auto pb-20"
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Desktop Sidebar - always visible */}
      <aside className="hidden md:flex w-64 bg-[#1E40AF] text-white fixed h-full flex-col">
        {sidebarContent}
      </aside>

      {/* Main Content */}
      <main className="md:ml-64 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <Outlet />
      </main>

      {/* Live 60-second job offers for pros on standby — shows on any pro page */}
      <ProOfferModal />
      {/* "Jane cancelled the Dec 21 mow" — pops up live, on any pro page */}
      <ProCancellationAlerts />
      {/* Pop-up notices used by the standby toggle + job offers */}
      <Toaster position="top-center" richColors />

      {/* Phone bottom bar: the same four main tabs */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 z-50 pb-[env(safe-area-inset-bottom)]">
        <div className="flex justify-around items-center py-2">
          {mainTabs.map((t) => (
            <Link
              key={t.path}
              to={t.path}
              className={`flex flex-col items-center gap-1 px-3 py-2 rounded-lg transition-colors ${
                location.pathname === t.path && !location.search.includes('booking=') ? 'text-[#22C55E]' : 'text-slate-500'
              }`}
            >
              <t.icon size={22} />
              <span className="text-xs font-medium">{t.label}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  )
}
