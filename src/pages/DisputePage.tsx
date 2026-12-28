import { Link } from 'react-router-dom'
import PolicyPage from '../components/PolicyPage'

export default function DisputePage() {
  return (
    <PolicyPage
      title="Problems and disputes"
      intro="You're charged only after you approve, so most problems are fixed before any money moves."
      sections={[
        { heading: 'Something missed or not right', body: <><p>After your pro finishes, you have 24 hours to look at the before and after photos. Tap Dispute on the job and say what was missed. Add photos if you can.</p><p>While it's open you aren't charged. Your pro comes back to fix it at no extra cost and sends new After photos for you to approve. If the redo doesn't fix it, or your pro can't come back, MowList cancels the charge.</p></> },
        { heading: 'The overgrown-lawn fee', body: <p>Your pro must photograph the grass before adding it. If you don't think it applies, dispute it from the job before you approve.</p> },
        { heading: "Your pro didn't show up", body: <p>If your pro misses the scheduled date, your job goes to other local pros for the earliest opening. You're never charged for a mow that didn't happen.</p> },
        { heading: 'Damage, safety or how a pro behaved', body: <p>Don't approve the mow, and tell us right away with the Help button or the <Link to="/contact" className="font-semibold text-[#1F5135] underline">Contact page</Link>. Pros are independent contractors, so damage to property is between you and the pro (and your homeowners insurance). We'll help you reach your pro, and we can remove a pro from MowList. In an emergency, call 911.</p> },
        { heading: 'After you were charged', body: <p>If you already approved, or the 24 hours passed, and something was wrong, send us a message with the job. A real person reads every one and replies within 24 hours.</p> },
        { heading: 'For pros', body: <p>If a customer disputes a job, you'll see what they reported. Fix it and send new After photos. You're paid once the customer approves the fix, or 24 hours after you send it if they don't respond. Repeated complaints or no-shows can get a pro removed from MowList.</p> },
      ]}
    />
  )
}
