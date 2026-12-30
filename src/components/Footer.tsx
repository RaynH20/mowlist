import { Link } from 'react-router-dom'
import { Facebook, Youtube } from 'lucide-react'
import Logo from './Logo'

export default function Footer() {
  return (
    <footer className="bg-[#1E40AF] text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-5 gap-8">
          {/* Brand */}
          <div>
            <Link to="/" className="inline-flex items-center">
              <Logo variant="white" className="text-[28px]" />
            </Link>
            <p className="mt-4 text-white font-semibold">Book in a minute. Pay after you see it.</p>
            <p className="mt-2 text-blue-200">
              Local lawn pros, upfront prices, and photos of every finished mow.
            </p>
            {/* MowList's social accounts (add Instagram once it exists) */}
            <div className="flex items-center gap-4 mt-6">
              <a href="https://www.facebook.com/mowlist" target="_blank" rel="noopener noreferrer" aria-label="MowList on Facebook" className="text-blue-200 hover:text-white transition-colors">
                <Facebook size={20} />
              </a>
              <a href="https://x.com/GetMowList" target="_blank" rel="noopener noreferrer" aria-label="MowList on X" className="text-blue-200 hover:text-white transition-colors">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
              </a>
              <a href="https://www.youtube.com/@GetMowList" target="_blank" rel="noopener noreferrer" aria-label="MowList on YouTube" className="text-blue-200 hover:text-white transition-colors">
                <Youtube size={22} />
              </a>
            </div>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Services</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/book?plan=one-time" className="text-blue-200 hover:text-white transition-colors">
                  One-Time Mowing
                </Link>
              </li>
              <li>
                <Link to="/book?plan=weekly" className="text-blue-200 hover:text-white transition-colors">
                  Weekly Service
                </Link>
              </li>
              <li>
                <Link to="/book?plan=biweekly" className="text-blue-200 hover:text-white transition-colors">
                  Every-2-Weeks Service
                </Link>
              </li>
              <li>
                <Link to="/pricing" className="text-blue-200 hover:text-white transition-colors">
                  Pricing
                </Link>
              </li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Company</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/how-it-works" className="text-blue-200 hover:text-white transition-colors">
                  How It Works
                </Link>
              </li>
              <li>
                <Link to="/for-pros" className="text-blue-200 hover:text-white transition-colors">
                  Become a Pro
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-blue-200 hover:text-white transition-colors">
                  Contact Us
                </Link>
              </li>
              <li>
                <Link to="/service-areas" className="text-blue-200 hover:text-white transition-colors">
                  Service Areas
                </Link>
              </li>
            </ul>
          </div>

          {/* Support */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Support</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/faq" className="text-blue-200 hover:text-white transition-colors">
                  FAQ
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-blue-200 hover:text-white transition-colors">
                  Contact Support
                </Link>
              </li>
              <li>
                <Link to="/guarantee" className="text-blue-200 hover:text-white transition-colors">
                  Done Right Policy
                </Link>
              </li>
              <li>
                <Link to="/cancellation" className="text-blue-200 hover:text-white transition-colors">
                  Cancellation Policy
                </Link>
              </li>
              <li>
                <Link to="/refund" className="text-blue-200 hover:text-white transition-colors">
                  Refund Policy
                </Link>
              </li>
              <li>
                <Link to="/weather" className="text-blue-200 hover:text-white transition-colors">
                  Weather Policy
                </Link>
              </li>
              <li>
                <Link to="/dispute" className="text-blue-200 hover:text-white transition-colors">
                  Dispute Resolution
                </Link>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Legal</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/privacy" className="text-blue-200 hover:text-white transition-colors">
                  Privacy Policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-blue-200 hover:text-white transition-colors">
                  Terms of Service
                </Link>
              </li>
              <li>
                <Link to="/safety" className="text-blue-200 hover:text-white transition-colors">
                  Trust & Safety
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-blue-800 mt-8 pt-8 text-center text-blue-200">
          <p className="text-xs text-blue-200/80 max-w-3xl mx-auto mb-3">
            MowList is a booking platform. Pros are independent contractors: MowList doesn't employ, supervise or insure them, and doesn't verify their insurance or licensing.
          </p>
          <p>&copy; {new Date().getFullYear()} MowList. All rights reserved.</p>
        </div>
      </div>
    </footer>
  )
}
