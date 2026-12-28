import { Link } from 'react-router-dom'
import PolicyPage from '../components/PolicyPage'

// Trust & Safety. Keep it honest: MowList is a booking platform and does not
// vet, insure or license pros. The protections are the payment hold, photo
// proof, ratings and the review window.
export default function SafetyPage() {
  return (
    <PolicyPage
      title="Trust & Safety"
      intro="How MowList keeps every booking fair, and what we don't do."
      sections={[
        { heading: 'What MowList is', body: <p>MowList is a booking platform. Pros are independent contractors, from full-time lawn care businesses to neighbors with a good mower who want extra money. We don't employ, supervise or insure them, and we don't verify their insurance or licensing. If insurance matters to you, ask your pro.</p> },
        { heading: 'Who can be a pro', body: <p>Pros must be 18 or older and verify their identity through Stripe before they can be paid. Customers rate their pro after every job, and those ratings show on the pro's profile.</p> },
        { heading: "You pay only after you've seen the work", body: <p>Your card is held when you book, not charged. Your pro takes before and after photos of each part of the yard you booked. You have 24 hours to approve or report a problem. If you report one, you aren't charged while it's open, and your pro comes back to fix it free. If it still isn't right, the charge is cancelled. See the <Link to="/guarantee" className="font-semibold text-[#1F5135] underline">Done Right Policy</Link>.</p> },
        { heading: 'No surprise charges', body: <p>You see the full price, including 6% PA sales tax, before you book. The only possible extra is the overgrown-lawn fee you agree to when booking, and your pro must photograph the grass before adding it. You can dispute it before you're charged.</p> },
        { heading: 'Choosing who comes back', body: <p>After any mow you can keep your pro, try someone new next time, or block a pro so they never get your jobs again.</p> },
        { heading: 'Your privacy', body: <p>Pros see your street address only after they claim your job; before that, the job board shows an approximate spot. Gate codes are shown to your pro only on the day of the job. Your card details are handled by Stripe and never seen by MowList or your pro.</p> },
        { heading: 'If something goes wrong', body: <p>Don't approve the mow, and tell us right away with the Help button or the <Link to="/contact" className="font-semibold text-[#1F5135] underline">Contact page</Link>. Because pros are independent businesses, damage to property is between you and the pro (and your homeowners insurance). We'll help you reach your pro, and a mow you haven't approved isn't charged. In an emergency, call 911.</p> },
        { heading: 'For pros', body: <p>You choose your jobs and see the details before you claim one. Customers pay through a card hold, so the money is there when they approve. If a customer cancels after you're on your way, the $15 trip fee is all yours. You're responsible for your own taxes, insurance and licenses.</p> },
      ]}
    />
  )
}
