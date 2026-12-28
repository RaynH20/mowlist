import { Link } from 'react-router-dom'
import { MapPin, Calendar, Clock, Shield, CreditCard, CheckCircle, ArrowRight, Star } from 'lucide-react'

export default function HowItWorksPage() {
  const steps = [
    {
      number: 1,
      title: 'Enter Your Address',
      description: 'Simply enter your address or zip code to find lawn care professionals in your area.',
      icon: MapPin,
    },
    {
      number: 2,
      title: 'Choose Your Service',
      description: 'Select one-time mowing or set up recurring weekly or biweekly service.',
      icon: Calendar,
    },
    {
      number: 3,
      title: 'Pick a Time',
      description: 'Choose a convenient date and time that works for your schedule.',
      icon: Clock,
    },
    {
      number: 4,
      title: 'Pay Securely',
      description: "Add your card. It's held, not charged, until you approve the work.",
      icon: CreditCard,
    },
    {
      number: 5,
      title: 'Track in Real-Time',
      description: 'See when your pro is on the way, has arrived, and is mowing.',
      icon: Shield,
    },
    {
      number: 6,
      title: 'Relax & Enjoy',
      description: 'Check the before and after photos, approve to pay, and rate your pro.',
      icon: CheckCircle,
    },
  ]

  const benefits = [
    {
      icon: Shield,
      title: 'Photo Proof',
      description: 'Before and after photos of every part of your yard you booked.',
    },
    {
      icon: CreditCard,
      title: 'Secure Payments',
      description: 'Your payment is held securely until the job is done.',
    },
    {
      icon: Star,
      title: "Not Right? You Don't Pay",
      description: 'Report a problem within 24 hours. Your pro fixes it free, or the charge is cancelled.',
    },
    {
      icon: Clock,
      title: 'Real-Time Updates',
      description: 'Track your service from start to finish.',
    },
  ]

  const faqs = [
    {
      question: 'How does MowList work?',
      answer: 'MowList connects homeowners with local lawn care professionals. Enter your address, choose your service, pick a time, and book. A local pro claims the job, mows, and sends before and after photos. You pay after you approve.',
    },
    {
      question: 'Are the providers verified?',
      answer: 'Pros verify their identity through Stripe before they can be paid, and customers rate them after every job. MowList is a booking platform: pros are independent businesses, and we don\'t verify their insurance or licensing.',
    },
    {
      question: 'How does payment work?',
      answer: 'Your card is held when you book, not charged. You\'re charged when you approve the finished mow, or automatically 24 hours after your pro finishes if you don\'t report a problem.',
    },
    {
      question: 'Can I cancel or skip a visit?',
      answer: 'Yes. Cancel any visit free with one tap before your pro is on the way (after that, a $15 trip fee goes to your pro). Weekly and every-2-weeks plans can be stopped anytime.',
    },
    {
      question: 'What if it rains?',
      answer: 'If it\'s too wet to mow, your pro may come a day or two later. If your pro misses your date, your job goes to other local pros. You\'re never charged for a mow that didn\'t happen',
    },
  ]

  return (
    <div className="pt-24 pb-16 bg-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Hero */}
        <div className="text-center py-16">
          <h1 className="text-4xl md:text-5xl font-bold text-slate-900 mb-6">
            How <span className="text-[#2E7D46]">MowList</span> Works
          </h1>
          <p className="text-xl text-slate-600 max-w-2xl mx-auto">
            Getting your lawn professionally maintained has never been easier. Follow these simple steps.
          </p>
        </div>

        {/* Steps */}
        <div className="py-16">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {steps.map((step, index) => (
              <div key={index} className={`${index % 2 === 0 ? 'bg-[#EAF5EC] border border-[#CFE6D4]' : 'bg-blue-50 border border-blue-100'} rounded-xl p-8 hover:shadow-md transition-shadow`}>
                <div className="flex items-center gap-4 mb-4">
                  <div className="w-12 h-12 bg-[#2E7D46] text-white rounded-full flex items-center justify-center font-bold text-lg">
                    {step.number}
                  </div>
                  <step.icon className="text-[#2E7D46]" size={24} />
                </div>
                <h3 className="text-xl font-semibold text-slate-900 mb-2">{step.title}</h3>
                <p className="text-slate-600">{step.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Benefits */}
        <div className="py-16 bg-slate-50 rounded-2xl">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">Why Choose MowList?</h2>
            <p className="text-xl text-slate-600">We make lawn care simple, safe, and satisfying</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 px-8">
            {benefits.map((benefit, index) => (
              <div key={index} className="text-center">
                <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
                  <benefit.icon className="text-[#2E7D46]" size={32} />
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{benefit.title}</h3>
                <p className="text-slate-600 text-sm">{benefit.description}</p>
              </div>
            ))}
          </div>
        </div>

        {/* FAQs */}
        <div className="py-16">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-slate-900 mb-4">Frequently Asked Questions</h2>
            <p className="text-xl text-slate-600">Got questions? We've got answers</p>
          </div>
          <div className="max-w-3xl mx-auto space-y-4">
            {faqs.map((faq, index) => (
              <div key={index} className={`${index % 2 === 0 ? 'bg-[#EAF5EC] border border-[#CFE6D4]' : 'bg-blue-50 border border-blue-100'} rounded-xl p-6`}>
                <h3 className="text-lg font-semibold text-slate-900 mb-2">{faq.question}</h3>
                <p className="text-slate-600">{faq.answer}</p>
              </div>
            ))}
          </div>
        </div>

        {/* CTA */}
        <div className="py-16 text-center">
          <h2 className="text-3xl font-bold text-slate-900 mb-6">Ready to Get Started?</h2>
          <p className="text-xl text-slate-600 mb-8">Book your first mow in about a minute</p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link
              to="/book"
              className="bg-[#2E7D46] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#1F5135] transition-colors inline-flex items-center gap-2"
            >
              Book Now <ArrowRight size={20} />
            </Link>
            <Link
              to="/signup"
              className="bg-[#1E40AF] text-white px-8 py-4 rounded-lg font-semibold text-lg hover:bg-[#1E3A8A] transition-colors"
            >
              Sign Up Free
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
