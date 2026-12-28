import { Link } from 'react-router-dom'
import PolicyPage from '../components/PolicyPage'

// Plain-language privacy policy. Keep it true to what the site actually does.
// To be reviewed by MowList's lawyer.
export default function PrivacyPage() {
  return (
    <PolicyPage
      title="Privacy Policy"
      intro="Last updated December 27, 2026. What MowList collects, why, and who sees it."
      sections={[
        { heading: 'What we collect', body: <ul className="list-disc ml-5 space-y-1">
          <li>Your account: name, email, phone, password (stored securely by our login provider) and profile picture.</li>
          <li>Your property: address, yard size and areas, gate and pet notes, gate codes, and any photos you add.</li>
          <li>Your mows: bookings, before and after photos, ratings, reviews, disputes and messages to MowList.</li>
          <li>Payments: handled by Stripe. MowList never sees or stores your full card number.</li>
          <li>Pros: identity and payout details go to Stripe. While a pro is on standby or on a job, their phone's location is shared with MowList and shown to the customer for that job.</li>
          <li>Site use: we use Google Analytics to count visits and see which pages are used.</li>
        </ul> },
        { heading: 'How we use it', body: <p>To run your bookings and payments, match jobs to nearby pros, send emails about your mows, answer your questions, keep the site safe and fix problems, and work out and pay sales tax.</p> },
        { heading: 'Who sees what', body: <ul className="list-disc ml-5 space-y-1">
          <li>Before a pro claims your job, they see an approximate spot, your yard details and the price, not your street address or name.</li>
          <li>After they claim it, your pro sees your name, address, notes and photos. Your gate code is shown only on the day of the job. Your phone number is shared so they can reach you about the job.</li>
          <li>Customers see their pro's name, picture, rating and, during the job, location.</li>
          <li>Companies that run parts of the site for us: Stripe (payments), Supabase (database and storage), Resend (email), Vercel (website hosting) and Google Analytics. If the AI helper in the Help button is turned on, your questions there are processed by our AI provider to answer them.</li>
          <li>We share information if the law requires it, for example with tax authorities.</li>
        </ul> },
        { heading: 'What we don’t do', body: <p>We don't sell your personal information, and we don't show third-party ads.</p> },
        { heading: 'Your choices', body: <p>You can update your profile in Account settings. To get a copy of your information, or to delete your account, send us a message. We keep some records, like payments and tax records, as long as the law requires.</p> },
        { heading: 'Age', body: <p>MowList is for people 18 and older.</p> },
        { heading: 'Changes', body: <p>If we change this policy, we'll update the date at the top. Questions? <Link to="/contact" className="font-semibold text-[#1F5135] underline">Contact us</Link> or email contact@mowlist.com.</p> },
      ]}
    />
  )
}
