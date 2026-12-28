import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { findLandingCity, LANDING_PAGE_CITIES, citySlug } from './serviceAreas'
import { BASE_PRICES } from './pricing'

// One place for every public page's search title and description.
// Used in the browser (RouteMeta) and at build time (scripts/prerender.mjs),
// so what search engines and AI tools read matches what people see.

export const SITE_URL = 'https://mowlist.com'
export const SHARE_IMAGE = `${SITE_URL}/mowlist-share.jpg`

export interface PageMeta {
  title: string
  description: string
  /** false for pages search engines should skip */
  index?: boolean
}

const FROM = BASE_PRICES.small.weekly

const PAGES: Record<string, PageMeta> = {
  '/': {
    title: 'MowList | Book Lawn Mowing in Wilkes-Barre, PA Online',
    description: `Book a local lawn mowing pro in Wilkes-Barre, PA in about 60 seconds. Upfront prices from $${FROM} a visit, before-and-after photos, and your card isn't charged until you approve the work.`,
  },
  '/how-it-works': {
    title: 'How MowList Works | Book, Watch, Approve, Then Pay',
    description: 'Pick your yard size and date, a local pro claims the job, you get before-and-after photos, and you only pay after you approve the mow. Free cancellation until your pro is on the way.',
  },
  '/pricing': {
    title: 'Lawn Mowing Prices | Flat, Upfront Pricing | MowList',
    description: `Flat lawn mowing prices by yard size: weekly from $${FROM}, every 2 weeks from $${BASE_PRICES.small.biweekly}, one-time from $${BASE_PRICES.small['one-time']}. Driveway blow-off included. Add edging, bagging, hedge trimming or leaf cleanup.`,
  },
  '/service-areas': {
    title: 'Service Areas | Lawn Mowing in Northeast Pennsylvania | MowList',
    description: `MowList is launching in Wilkes-Barre, Scranton, Kingston, Mountain Top, Pittston and Hazleton, PA. Enter your ZIP to see your price and book a local lawn pro.`,
  },
  '/for-pros': {
    title: 'Become a MowList Lawn Pro | Get Mowing Jobs Near You',
    description: 'Independent lawn care pros keep 85% of every job (90% for founding pros), pick the jobs they want, and get paid through Stripe after each mow. No lead fees or sign-up costs.',
  },
  '/guarantee': {
    title: "Done Right Policy | Not Right? You Don't Pay | MowList",
    description: "You get 24 hours to review photos before you're charged. Report a problem and your pro fixes it free, or the charge is cancelled.",
  },
  '/faq': {
    title: 'Lawn Mowing FAQ | Prices, Payment, Cancellations | MowList',
    description: 'Answers about MowList prices, when your card is charged, cancelling or skipping a visit, whether you need to be home, and who the pros are.',
  },
  '/contact': {
    title: 'Contact MowList | Lawn Mowing Help',
    description: 'Questions about a mow, a payment or becoming a pro? Contact the MowList team at contact@mowlist.com.',
  },
  '/safety': {
    title: 'Trust and Safety | MowList',
    description: 'MowList is a booking platform for independent lawn pros. How your payment is held, how photo proof works, and what to do if something goes wrong.',
  },
  '/terms': { title: 'Terms of Service | MowList', description: 'The terms for using MowList as a customer or a lawn care pro.' },
  '/privacy': { title: 'Privacy Policy | MowList', description: 'How MowList collects, uses and protects your information.' },
  '/cancellation': {
    title: 'Cancellation Policy | MowList',
    description: 'Cancel any mow free until your pro is on the way. After that, a $15 trip fee goes to the pro.',
  },
  '/refund': { title: 'Refund Policy | MowList', description: 'When and how MowList refunds a lawn mowing job.' },
  '/weather': { title: 'Weather Policy | MowList', description: 'What happens to your mow when it rains or the lawn is too wet to cut.' },
  '/dispute': { title: 'Dispute Resolution | MowList', description: 'How to report a problem with a mow and how MowList resolves it.' },
}

const NOINDEX_PREFIXES = ['/dashboard', '/pro', '/admin', '/checkout', '/job', '/login', '/signup', '/forgot-password', '/reset-password', '/auth', '/booking']

export function metaFor(path: string): PageMeta {
  const p = path.replace(/\/+$/, '') || '/'
  if (PAGES[p]) return { index: true, ...PAGES[p] }
  const m = p.match(/^\/lawn-mowing\/([^/]+)$/)
  if (m) {
    const city = findLandingCity(m[1])
    if (city) {
      return {
        index: true,
        title: `Lawn Mowing in ${city.city}, ${city.stateCode} | Book Online | MowList`,
        description: `Book lawn mowing in ${city.city}, ${city.stateCode} in under a minute. Upfront prices from $${FROM}, local pros, before-and-after photos, and you only pay after you approve the work.`,
      }
    }
  }
  if (p === '/book') {
    return { index: true, title: 'Book Lawn Mowing | See Your Price | MowList', description: `Enter your ZIP and yard size to see your exact price, then book a local lawn pro. Weekly mowing from $${FROM}.` }
  }
  const index = !NOINDEX_PREFIXES.some((x) => p === x || p.startsWith(x + '/'))
  return { index, title: 'MowList', description: PAGES['/'].description }
}

/** Every public page that gets a ready-made HTML copy at build time. */
export function prerenderPaths(): string[] {
  return [...Object.keys(PAGES), '/book', ...LANDING_PAGE_CITIES.map((c) => `/lawn-mowing/${citySlug(c)}`)]
}

function setTag(selector: string, create: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector(selector) as HTMLElement | null
  if (!el) {
    el = create()
    document.head.appendChild(el)
  }
  el.setAttribute(attr, value)
}

function meta(key: 'name' | 'property', id: string, content: string) {
  setTag(`meta[${key}="${id}"]`, () => {
    const m = document.createElement('meta')
    m.setAttribute(key, id)
    return m
  }, 'content', content)
}

/** Keeps the page title, description, canonical link and share tags in step with the route. */
export function RouteMeta() {
  const { pathname, hash } = useLocation()
  // Start each new page at the top (links in the footer used to open the
  // next page scrolled to the bottom, so it looked like nothing happened).
  useEffect(() => {
    if (hash) return
    window.scrollTo(0, 0)
  }, [pathname, hash])
  useEffect(() => {
    const m = metaFor(pathname)
    const url = SITE_URL + (pathname === '/' ? '/' : pathname.replace(/\/+$/, ''))
    document.title = m.title
    meta('name', 'description', m.description)
    meta('name', 'robots', m.index ? 'index, follow' : 'noindex, nofollow')
    meta('property', 'og:title', m.title)
    meta('property', 'og:description', m.description)
    meta('property', 'og:url', url)
    meta('name', 'twitter:title', m.title)
    meta('name', 'twitter:description', m.description)
    setTag('link[rel="canonical"]', () => {
      const l = document.createElement('link')
      l.setAttribute('rel', 'canonical')
      return l
    }, 'href', url)
  }, [pathname])
  return null
}
