import { PageHeader } from '@/components/PageHeader'
import { Link } from 'react-router-dom'
import { Panel } from '@/components/Panel'

const PRINCIPLES = [
  'Shows only public data from official sources, with the source and age of every item.',
  'Never substitutes invented data when a feed fails. It says the feed is unavailable.',
  'Keeps observations, forecasts and recorded samples visibly separate.',
  'Assesses exposure only with documented, deterministic rules and shows the evidence. Does not estimate the probability of real-world events.',
  'Uses no personal data and models no individuals.',
]

export function AboutPage() {
  return (
    <div className="space-y-5">
      <PageHeader title="About TITAN" />

      <Panel title="Operational awareness for Tampa Bay">
        <p className="text-sm leading-relaxed text-slate-300">
          TITAN is a decision support prototype. It brings together National Weather Service observations, forecasts and
          alerts, National Hurricane Center tropical information, airport weather, coastal water levels and radar for
          Hillsborough, Pinellas, Pasco and Manatee counties, and shows how current each feed is. It is not an emergency management system. For decisions, use the official NWS and NHC
          products and local emergency management guidance.
        </p>
      </Panel>

      <Panel title="Principles">
        <ul className="space-y-2 text-sm text-slate-300">
          {PRINCIPLES.map((g) => (
            <li key={g} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-confidence-high" aria-hidden="true" />
              {g}
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="More detail">
        <ul className="space-y-1.5 text-sm">
          <li>
            <Link to="/data-sources" className="text-signal underline underline-offset-2">Data sources</Link>
            <span className="text-slate-400"> for every provider, its update cadence and its current state</span>
          </li>
          <li>
            <Link to="/impact" className="text-signal underline underline-offset-2">Impact</Link>
            <span className="text-slate-400"> for the exposure rules, their evidence and hypothetical scenarios</span>
          </li>
          <li>
            <Link to="/settings" className="text-signal underline underline-offset-2">Settings</Link>
            <span className="text-slate-400"> for the map renderer and demonstration mode</span>
          </li>
        </ul>
      </Panel>
    </div>
  )
}
