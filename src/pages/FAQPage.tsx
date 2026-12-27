export default function FAQPage() {
  const faqs = [
    {
      question: 'How does MowList work?',
      answer: 'Pick your yard size, the parts you want mowed and a date, and see your price right away. A vetted local pro claims the job, mows, and sends before and after photos of each part of your yard. Your card is only charged after you approve the work.',
    },
    {
      question: 'Are the providers verified?',
      answer: 'Pros verify their identity through Stripe before they can be paid, and customers rate them after every job. Background and insurance checks are coming soon.',
    },
    {
      question: 'How does payment work?',
      answer: 'Your payment is authorized when you book but only charged after the service is completed. We hold the funds to ensure your satisfaction.',
    },
    {
      question: 'Can I cancel or skip a visit?',
      answer: 'Yes. Cancel any visit free with one tap before your pro is on the way (after that, a $15 trip fee goes to your pro). Weekly and every-2-weeks plans can be stopped anytime.',
    },
    {
      question: 'What if it rains?',
      answer: 'If weather prevents service, your pro will move your visit to the next good day. Your card is still only charged after you approve the work.',
    },
    {
      question: 'Do I need to be home?',
      answer: 'No. Most customers aren\'t home during the mow. You\'ll get updates and before and after photos when it\'s done.',
    },
    {
      question: 'How does recurring service work?',
      answer: 'Choose weekly or every-2-weeks service and we\'ll schedule each visit for you. Cancel any visit free before your pro is on the way, or stop your plan anytime.',
    },
    {
      question: 'Can I tip my pro?',
      answer: 'Yes. After you approve a mow you can add a tip of $1 to $100 on the job page. 100% goes to your pro, charged to the card you used for the mow.',
    },
    {
      question: 'My lawn is really big. Can I book it?',
      answer: 'You can book lawns up to 20,000 sq ft (about half an acre) online. For bigger lawns, tell us about your property on the Contact page and we\'ll let you know as soon as a pro can take it.',
    },
    {
      question: 'What if I\'m not satisfied?',
      answer: 'We\'re committed to your satisfaction. Contact us within 24 hours of service and we\'ll make it right or refund your service.',
    },
  ]

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center py-16">
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-6">
            Frequently Asked <span className="text-[#2E7D46]">Questions</span>
          </h1>
          <p className="text-xl text-slate-600">
            Got questions? We've got answers.
          </p>
        </div>

        <div className="space-y-4">
          {faqs.map((faq, index) => (
            <div key={index} className={`${index % 2 === 0 ? 'bg-[#EAF5EC] border border-[#CFE6D4]' : 'bg-blue-50 border border-blue-100'} rounded-xl p-6`}>
              <h3 className="text-lg font-semibold text-slate-900 mb-2">{faq.question}</h3>
              <p className="text-slate-600">{faq.answer}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
