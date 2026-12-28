import PolicyPage from '../components/PolicyPage'

export default function WeatherPage() {
  return (
    <PolicyPage
      title="Rain and weather"
      intro="Wet grass mows badly and can damage your lawn, so pros wait for a dry day."
      sections={[
        { heading: 'Light rain', body: <p>Most mows go ahead as scheduled. Your pro decides if the lawn is dry enough to cut cleanly.</p> },
        { heading: 'Heavy rain or storms', body: <p>Your pro may come a day or two later. If your pro misses your date, your job goes to other local pros for the earliest opening.</p> },
        { heading: 'You only pay for a finished mow', body: <p>Your card is only charged after you approve the work. You're never charged for a mow that didn't happen.</p> },
        { heading: 'Want a different day?', body: <p>Cancel free from the mow's page any time before your pro is on the way, then book the day you want.</p> },
      ]}
    />
  )
}
