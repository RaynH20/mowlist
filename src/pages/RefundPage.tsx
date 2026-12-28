import { Link } from 'react-router-dom'
import PolicyPage from '../components/PolicyPage'

export default function RefundPage() {
  return (
    <PolicyPage
      title="Refunds"
      intro="You're charged only after you approve the work, so most problems are fixed before any money moves."
      sections={[
        { heading: 'Before your mow', body: <p>Your card is held, not charged. Cancel free from the mow's page until your pro is on the way, and the hold is released right away. After your pro is on the way, cancelling costs a $15 trip fee that goes to the pro for their time and gas. The rest of the hold is released.</p> },
        { heading: "If you're not happy with the mow", body: <p>Tap Dispute on the job within the 24-hour review window and tell us what was missed. You aren't charged while it's open, and your pro comes back to fix it at no extra cost. If the redo doesn't fix it, or your pro can't come back, MowList cancels the charge. See the <Link to="/guarantee" className="font-semibold text-[#1F5135] underline">Done Right Policy</Link>.</p> },
        { heading: 'If your pro misses your date', body: <p>Your job goes to other local pros for the earliest opening. You're never charged for a mow that didn't happen.</p> },
        { heading: 'After you were charged', body: <p>If you were charged and something went wrong, send us a message with the job. Refunds go back to the card you used. Once issued, they usually show up in 5 to 10 business days, depending on your bank.</p> },
        { heading: 'Tips and sales tax', body: <p>Tips go 100% to your pro. If a mow is refunded, the PA sales tax on it is refunded too.</p> },
      ]}
    />
  )
}
